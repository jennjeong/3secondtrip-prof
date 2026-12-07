/* 3초 여행 — 피드백
 *  - 서버 형식(feedback_type · title · content)으로 보낸다.
 *  - 스크린샷: 미리보기와 삭제, 보내기 전에 줄여서(JPEG, 700KB 이하) 함께 보낸다.
 *  - 쓰는 중인 내용은 초안으로 이 기기에 남기고, 전송에 실패해도 지우지 않는다.
 */

import { api, trackEvent } from './redesign-api-adapter.js';
import { $, el, showToast, setActiveByData } from './redesign-ui.js';

const LOCAL_KEY = 'tst_feedback_log_v1';
const DRAFT_KEY = 'tst_feedback_draft_v1';
const MAX_BYTES = 700 * 1024;
const MAX_SIDE = 1600;

let fbType = 'bug';
let shot = null;          // { b64, mime, size, url }
let draftTimer = null;
let sending = false;

let appState = null;
export function initFeedback(state) {
  appState = state || null;
  document.addEventListener('redesign:schedule-changed', _paintUseful);
  $('#feedbackTypes')?.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-fb-type]');
    if (!b) return;
    fbType = b.dataset.fbType;
    setActiveByData($('#feedbackTypes'), 'data-fb-type', fbType);
    _queueDraft();
  });
  $('#fbTitle')?.addEventListener('input', _queueDraft);
  $('#fbBody')?.addEventListener('input', _queueDraft);
  $('#fbScreenshot')?.addEventListener('change', _onFile);
  $('#fbRemoveShot')?.addEventListener('click', () => { _clearShot(); $('#fbScreenshot')?.focus(); });
  $('#feedbackForm')?.addEventListener('submit', (e) => { e.preventDefault(); _submit(); });
  _restoreDraft();
}

/* ============ 초안 ============ */
function _queueDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(_saveDraft, 400);
}
function _saveDraft() {
  const d = { type: fbType, title: $('#fbTitle')?.value || '', body: $('#fbBody')?.value || '' };
  try {
    if (!d.title && !d.body) localStorage.removeItem(DRAFT_KEY);
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch (_) {}
  const note = $('#fbDraftNote');
  if (note) note.textContent = (d.title || d.body) ? '쓰던 내용은 이 기기에 초안으로 남겨 둘게요' : '';
}
function _restoreDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d) return;
    if (d.type) { fbType = d.type; setActiveByData($('#feedbackTypes'), 'data-fb-type', fbType); }
    if (d.title) $('#fbTitle').value = d.title;
    if (d.body) $('#fbBody').value = d.body;
    const note = $('#fbDraftNote');
    if (note && (d.title || d.body)) note.textContent = '이전에 쓰던 내용을 불러왔어요';
  } catch (_) {}
}

/* ============ 스크린샷 ============ */
async function _onFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
    showToast('JPEG·PNG·WebP 이미지만 첨부할 수 있어요');
    e.target.value = '';
    return;
  }
  try {
    shot = await _shrink(file);
  } catch (_) {
    showToast('이미지를 읽지 못했어요. 다른 파일로 시도해 주세요');
    e.target.value = '';
    return;
  }
  if (shot.size > MAX_BYTES) {
    showToast('이미지가 너무 커요. 더 작은 스크린샷을 골라 주세요');
    _clearShot();
    return;
  }
  $('#fbPreviewImg').src = shot.url;
  $('#fbPreviewInfo').textContent = `${file.name} · ${Math.round(shot.size / 1024)}KB로 줄여서 보내요`;
  $('#fbPreview').hidden = false;
}

function _clearShot() {
  if (shot?.url) URL.revokeObjectURL(shot.url);
  shot = null;
  const inp = $('#fbScreenshot'); if (inp) inp.value = '';
  const pv = $('#fbPreview'); if (pv) pv.hidden = true;
  const img = $('#fbPreviewImg'); if (img) img.removeAttribute('src');
}

/** 긴 변 1600px, JPEG 품질을 낮춰 가며 700KB 이하로 만든다. */
async function _shrink(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  let blob = null;
  for (const q of [0.85, 0.7, 0.55, 0.4]) {
    blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= MAX_BYTES) break;
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return { b64: btoa(bin), mime: 'image/jpeg', size: blob.size, url: URL.createObjectURL(blob) };
}

/* ============ 전송 ============ */
async function _submit() {
  if (sending) return;
  const title = $('#fbTitle').value.trim();
  const content = $('#fbBody').value.trim();
  if (!content) { showToast('내용을 입력해 주세요'); $('#fbBody').focus(); return; }

  const payload = { feedback_type: fbType, title: title || null, content };
  if (shot) { payload.attachment_b64 = shot.b64; payload.attachment_mime = shot.mime; }

  const status = $('#feedbackStatus');
  const btn = $('#fbSend');
  sending = true;
  if (btn) { btn.disabled = true; btn.textContent = '보내는 중…'; }
  status.textContent = '보내는 중…';
  _saveDraft();   // 실패해도 남도록 먼저 초안을 저장한다
  try {
    const res = await api.saveFeedback(payload);
    if (!res) throw Object.assign(new Error('unavailable'), { status: 503 });
    // 성공 — 기기 사본(첨부 제외)을 남기고 초안을 지운다
    try {
      const arr = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
      arr.push({ type: fbType, title, content, hadScreenshot: !!shot, sentAt: new Date().toISOString(), id: res.id });
      localStorage.setItem(LOCAL_KEY, JSON.stringify(arr.slice(-30)));
      localStorage.removeItem(DRAFT_KEY);
    } catch (_) {}
    status.textContent = '보냈어요. 소중한 의견 고마워요!';
    showToast('피드백을 보냈어요');
    $('#fbTitle').value = ''; $('#fbBody').value = '';
    _clearShot();
    const note = $('#fbDraftNote'); if (note) note.textContent = '';
  } catch (e) {
    status.textContent = e?.status === 429 ? '잠시 뒤 다시 보내 주세요(짧은 시간에 너무 많이 보냈어요). 쓴 내용과 첨부는 그대로 있어요.'
      : e?.status === 413 || e?.status === 422 ? (e.message && !/^HTTP/.test(e.message) ? e.message : '보낼 수 없는 내용이 있어요.') + ' 쓴 내용은 그대로 있어요.'
      : '보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 쓴 내용과 첨부는 그대로 있어요.';
    showToast('보내지 못했어요 · 내용은 그대로 있어요');
  } finally {
    sending = false;
    if (btn) { btn.disabled = false; btn.textContent = '전송'; }
  }
}


/* ============ 짧은 사용 의향 질문 ============
 * 결과 화면: ‘이 일정, 실제로 쓸 것 같나요?’ — 고르기(필수) + 한 줄 의견(선택).
 * 일정 생성 실패 화면: 무엇을 하려 했는지 한 줄(선택)과 함께 보낸다.
 * 기존 피드백 창구(/feedback, 종류 ‘일정 추천 개선’)를 그대로 쓴다.
 * 분석 이벤트에는 고른 값의 종류만 남기고, 의견 원문이나 일정 내용은 넣지 않는다. */
export const USEFUL_CHOICES = [
  { key: 'yes', label: '쓸 것 같아요' },
  { key: 'maybe', label: '조금 고치면 쓸 것 같아요' },
  { key: 'no', label: '안 쓸 것 같아요' },
];
const USEFUL_KEY = 'tst_useful_sent_v1';

function _tripKey(g) { return g ? String(g.savedScheduleId || g.createdAt || `${g.city}|${g.days?.[0]?.date || ''}`) : ''; }
function _sentFor(key) { try { return JSON.parse(localStorage.getItem(USEFUL_KEY) || '{}')[key] || null; } catch (_) { return null; } }
function _markSent(key, choice) {
  try {
    const m = JSON.parse(localStorage.getItem(USEFUL_KEY) || '{}');
    m[key] = choice;
    const keys = Object.keys(m); if (keys.length > 40) delete m[keys[0]];
    localStorage.setItem(USEFUL_KEY, JSON.stringify(m));
  } catch (_) {}
}

/** 실제로 보내는 내용 — 서버의 피드백 형식. 제목에는 도시·기간만 붙여 운영자가 구분할 수 있게 한다. */
export function usefulPayload({ choice, note = '', where = '', context = 'result' }) {
  const c = USEFUL_CHOICES.find(x => x.key === choice);
  const line = String(note || '').trim().slice(0, 200);
  if (context === 'fail') {
    return { feedback_type: 'schedule', title: `일정 생성 실패 의견${where ? ` · ${where}` : ''}`.slice(0, 255), content: line || '(의견 없이 실패만 알림)' };
  }
  return { feedback_type: 'schedule', title: `일정 사용 의향: ${c?.label || '-'}${where ? ` · ${where}` : ''}`.slice(0, 255), content: [c?.label || '-', line].filter(Boolean).join('\n') };
}

function _where(g) {
  if (!g?.days?.length) return '';
  return `${g.city || ''} ${g.days.length <= 1 ? '당일치기' : `${g.days.length - 1}박 ${g.days.length}일`}`.trim();
}

async function _sendUseful(payload) {
  const res = await api.saveFeedback(payload);
  if (!res) throw Object.assign(new Error('unavailable'), { status: 503 });
  return res;
}

/** 고르기 + 한 줄 의견 + 보내기.  onSent(choice) 는 보낸 뒤 화면을 바꿀 때 쓴다. */
function _usefulForm({ context, where, onSent }) {
  let choice = null;
  const uid = `uf${context}`;
  const status = el('p', { class: 'form-hint useful-status', role: 'status', 'aria-live': 'polite' });
  const opts = context === 'fail' ? null : el('div', { class: 'useful-opts', role: 'radiogroup', 'aria-labelledby': 'usefulH' },
    USEFUL_CHOICES.map(c => el('button', {
      type: 'button', role: 'radio', 'aria-checked': 'false', class: 'chip useful-opt', dataset: { useful: c.key },
      onclick: (e) => {
        choice = c.key;
        opts.querySelectorAll('.useful-opt').forEach(b => { const on = b === e.currentTarget; b.classList.toggle('is-active', on); b.setAttribute('aria-checked', String(on)); });
        status.textContent = '';
      },
    }, c.label)));
  const input = el('input', { class: 'form-input', id: `${uid}Note`, type: 'text', maxLength: 200, autocomplete: 'off',
    placeholder: context === 'fail' ? '예: 오사카 3박 4일, 아이와 함께' : '예: 이동이 너무 많아요' });
  const send = el('button', { type: 'button', class: 'btn btn-primary btn-sm useful-send' }, '보내기');
  send.addEventListener('click', async () => {
    if (context !== 'fail' && !choice) { status.textContent = '먼저 하나를 골라 주세요.'; opts.querySelector('.useful-opt')?.focus(); return; }
    send.disabled = true; send.textContent = '보내는 중…';
    try {
      await _sendUseful(usefulPayload({ choice, note: input.value, where, context }));
      trackEvent(context === 'fail' ? 'fail_feedback_submitted' : `useful_${choice}`);
      trackEvent('feedback_submitted');
      onSent?.(choice);
    } catch (e) {
      status.textContent = e?.status === 429 ? '잠시 뒤 다시 보내 주세요. 쓴 내용은 그대로 있어요.' : '보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 쓴 내용은 그대로 있어요.';
      send.disabled = false; send.textContent = '보내기';
    }
  });
  return el('div', { class: 'useful-form' }, [
    opts,
    el('label', { class: 'form-label', htmlFor: `${uid}Note` }, [context === 'fail' ? '어떤 일정을 만들려고 했나요? ' : '한 줄 의견 ', el('span', { class: 'form-label-meta' }, '선택')]),
    el('div', { class: 'useful-row' }, [input, send]),
    status,
  ].filter(Boolean));
}

function _paintUseful() {
  const sec = $('#usefulSection'), body = $('#usefulBody');
  if (!sec || !body) return;
  const g = appState?.generated;
  const show = !!g?.days?.length && !g.sharedView;
  sec.hidden = !show;
  if (!show) return;
  const key = _tripKey(g);
  if (body.dataset.key === key) return;          // 같은 일정이면 다시 그리지 않는다(쓰던 내용 유지)
  body.dataset.key = key;
  const done = (choice) => body.replaceChildren(el('p', { class: 'useful-done', role: 'status' },
    `보냈어요 — ‘${USEFUL_CHOICES.find(x => x.key === choice)?.label || ''}’. 의견 고마워요!`));
  const sent = _sentFor(key);
  if (sent) { done(sent); return; }
  body.replaceChildren(_usefulForm({ context: 'result', where: _where(g), onSent: (c) => { _markSent(key, c); done(c); } }));
}

/** 일정 생성 실패 화면에 붙이는 의견 남기기(접혀 있다가 누르면 열림). */
export function failFeedbackBlock(where = '') {
  const box = el('div', { class: 'fail-feedback' });
  const open = el('button', { type: 'button', class: 'fail-fb-open', 'aria-expanded': 'false' }, '의견 남기기');
  open.addEventListener('click', () => {
    open.setAttribute('aria-expanded', 'true'); open.hidden = true;
    box.append(_usefulForm({ context: 'fail', where, onSent: () => box.replaceChildren(el('p', { class: 'useful-done', role: 'status' }, '보냈어요. 알려 주셔서 고마워요!')) }));
    box.querySelector('input')?.focus();
  });
  box.append(open);
  return box;
}
