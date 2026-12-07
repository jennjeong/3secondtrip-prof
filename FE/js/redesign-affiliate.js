/* 3초 여행 — 제휴 상품 실험 (기본 꺼짐)
 *
 * 처음에는 도쿄 교통권 또는 입장권 한 종류만 검증한다.
 * 승인된 제휴 계정과 실제 상품 주소가 index-redesign.html 의 window.__AFFILIATE.offers 에 들어오기 전에는
 * 아무것도 보여 주지 않는다(가짜 상품·가격·링크를 만들지 않는다).
 *
 * offers 항목 예시 — 값은 제휴 승인 뒤 운영자가 채운다:
 *   { id: 'tokyo-subway-72h', enabled: true, city: '도쿄', kind: 'transport',
 *     title: '도쿄 서브웨이 티켓 72시간', partner: '제휴사 이름', url: 'https://… (제휴 추적 주소)',
 *     keywords: [] }                      // kind: 'ticket' 이면 코스 장소 이름에 들어 있어야 할 낱말
 *
 * 가격은 판매처에서 확인하게 하고, 이 화면에서는 적지 않는다.
 */

const KINDS = new Set(['transport', 'ticket']);

/** 설정이 실제로 쓸 수 있는 상태인지 — 켜져 있고, https 주소가 있고, 이름이 있다. */
export function offerReady(o) {
  return !!(o && o.enabled === true && KINDS.has(o.kind) && typeof o.title === 'string' && o.title.trim()
    && typeof o.partner === 'string' && o.partner.trim() && /^https:\/\/[^\s]+$/.test(o.url || ''));
}

/** 이 일정에 실제로 관련된 제휴 상품만 고른다.
 *  교통권: 같은 도시이고, 하루에 두 곳 이상 옮겨 다니는 날이 있을 때.
 *  입장권: 같은 도시이고, 코스 장소 이름에 지정한 낱말이 들어 있을 때. */
export function affiliateOffersFor(g, cfg = (typeof window !== 'undefined' ? window.__AFFILIATE : null)) {
  const offers = Array.isArray(cfg?.offers) ? cfg.offers : [];
  if (!g?.days?.length || !offers.length) return [];
  const stops = (d) => (d.activities || []).filter(a => a.category !== '숙박' && a.category !== '이동');
  const names = g.days.flatMap(stops).map(a => String(a.name || ''));
  return offers.filter(offerReady).filter(o => {
    if (o.city !== g.city) return false;
    if (o.kind === 'transport') return g.days.some(d => stops(d).length >= 2);
    const kw = (o.keywords || []).filter(Boolean);
    return kw.length > 0 && names.some(n => kw.some(k => n.includes(k)));
  }).slice(0, 1);                                   // 실험은 한 종류만
}
