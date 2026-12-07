// 실행: node --test tests/fe/budget-booking.test.mjs
// 예산 요약·예약 후보 묶기·제휴 상품 노출 조건·이름 길찾기 — 금액은 고정값이 아니라 입력에서 계산해 비교한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costBreakdown, budgetGap } from '../../FE/js/redesign-plan-cost.js';
import { mergeSameLinks, linkLabel } from '../../FE/js/redesign-booking.js';
import { offerReady, affiliateOffersFor } from '../../FE/js/redesign-affiliate.js';
import { dayRouteUrlByName } from '../../FE/js/redesign-map.js';

const act = (name, category, cost, o = {}) => ({ time: '10:00', name, category, cost, ...o });
const trip = (budget, people, extra = []) => ({
  city: '도쿄', budget, people,
  days: [
    { date: '2027-01-15', activities: [act('공항 (가는 편)', '이동', 300000, { flightMeta: {} }), act('호텔', '숙박', 120000), act('라멘', '식사', 20000)] },
    { date: '2027-01-16', activities: [act('센소지', '관광', 0), act('스카이트리', '관광', 30000), ...extra] },
  ],
});

test('예산 초과: 차이 = 예상 총액 − 입력 예산, 1인당은 인원으로 나눈 값', () => {
  const g = trip(400000, 2);
  const bd = costBreakdown(g);
  const r = budgetGap(g, bd);
  assert.equal(r.total, bd.total);
  assert.equal(r.diff, bd.total - 400000);
  assert.equal(r.over, true);
  assert.equal(r.perPerson, Math.round(bd.total / 2));
});

test('예산 이내: over 가 아니고 diff 는 음수(남는 금액)', () => {
  const g = trip(10_000_000, 1);
  const r = budgetGap(g);
  assert.equal(r.over, false);
  assert.ok(r.diff < 0);
  assert.equal(r.perPerson, r.total);
});

test('직접 입력한 금액은 추정과 따로 센다', () => {
  const g = trip(1_000_000, 2, [act('직접 넣은 저녁', '식사', 50000, { costEdited: true })]);
  const r = budgetGap(g);
  assert.equal(r.confirmed, 50000);
  assert.equal(r.estimated, r.total - 50000);
  assert.equal(r.edited, 1);
});

test('예산을 넣지 않으면 초과로 보지 않는다', () => {
  const r = budgetGap(trip(0, 2));
  assert.equal(r.hasBudget, false);
  assert.equal(r.over, false);
});

test('같은 검색 주소로 가는 항공 후보는 하나로 묶고, 필수 후보를 대표로 남긴다', () => {
  const url = 'https://www.google.com/travel/flights?q=ICN-NRT';
  const list = [
    { id: 'f1', cat: 'flight', url, link: 'flightSearch', name: '저가 항공 예시', price: 200000, tier: '저가' },
    { id: 'f0', cat: 'flight', url, link: 'flightSearch', name: '일정 항공편', price: 300000, required: true },
    { id: 'f2', cat: 'flight', url, link: 'flightSearch', name: '대형 항공사 예시', price: 500000, tier: '대형' },
    { id: 'h1', cat: 'hotel', url: 'https://hotel.example/a', link: 'hotelSearch', name: '숙소', price: 100000 },
  ];
  const out = mergeSameLinks(list);
  const flights = out.filter(x => x.cat === 'flight');
  assert.equal(flights.length, 1);
  assert.equal(flights[0].id, 'f0');
  assert.equal(flights[0].mergedCount, 3);
  assert.match(flights[0].desc, /3개가 같은 검색 페이지/);
  assert.equal(out.filter(x => x.cat === 'hotel').length, 1);
});

test('주소가 다르거나 특정 상품이면 묶지 않는다', () => {
  const list = [
    { id: 'a', cat: 'flight', url: 'https://x/1', link: 'flightSearch', price: 1 },
    { id: 'b', cat: 'flight', url: 'https://x/2', link: 'flightSearch', price: 1 },
    { id: 'p1', cat: 'transport', url: 'https://x/p', link: 'product', price: 0 },
    { id: 'p2', cat: 'transport', url: 'https://x/p', link: 'product', price: 0 },
  ];
  assert.equal(mergeSameLinks(list).length, 4);
});

test('버튼 이름: 검색 페이지는 검색, 특정 상품만 ‘예약처에서 확인’', () => {
  assert.equal(linkLabel({ link: 'flightSearch' }), '항공권 검색');
  assert.equal(linkLabel({ link: 'hotelSearch' }), '숙소 검색');
  assert.equal(linkLabel({ link: 'product' }), '예약처에서 확인');
  assert.notEqual(linkLabel({}), '예약처에서 확인');
});

const offer = (o = {}) => ({ id: 't', enabled: true, city: '도쿄', kind: 'transport', title: '교통권', partner: '제휴사', url: 'https://partner.example/t', ...o });

test('제휴 설정이 없거나 비어 있으면 아무것도 보여 주지 않는다', () => {
  const g = trip(0, 2);
  assert.deepEqual(affiliateOffersFor(g, undefined), []);
  assert.deepEqual(affiliateOffersFor(g, {}), []);
  assert.deepEqual(affiliateOffersFor(g, { bookingAid: '', offers: [] }), []);
});

test('켜지지 않았거나 https 주소·이름이 없으면 쓰지 않는다', () => {
  assert.equal(offerReady(offer({ enabled: false })), false);
  assert.equal(offerReady(offer({ url: 'http://partner.example' })), false);
  assert.equal(offerReady(offer({ url: '' })), false);
  assert.equal(offerReady(offer({ partner: '' })), false);
  assert.equal(offerReady(offer({ kind: 'hotel' })), false);
  assert.equal(offerReady(offer()), true);
});

test('교통권은 같은 도시이고 하루 두 곳 이상 옮겨 다닐 때만, 한 종류만', () => {
  const g = trip(0, 2);
  assert.equal(affiliateOffersFor(g, { offers: [offer(), offer({ id: 't2' })] }).length, 1);
  assert.deepEqual(affiliateOffersFor(g, { offers: [offer({ city: '오사카' })] }), []);
  const oneStop = { city: '도쿄', days: [{ activities: [act('센소지', '관광', 0)] }] };
  assert.deepEqual(affiliateOffersFor(oneStop, { offers: [offer()] }), []);
});

test('입장권은 코스 장소 이름에 지정한 낱말이 있을 때만', () => {
  const g = trip(0, 2);
  assert.equal(affiliateOffersFor(g, { offers: [offer({ kind: 'ticket', keywords: ['스카이트리'] })] }).length, 1);
  assert.deepEqual(affiliateOffersFor(g, { offers: [offer({ kind: 'ticket', keywords: ['디즈니'] })] }), []);
  assert.deepEqual(affiliateOffersFor(g, { offers: [offer({ kind: 'ticket', keywords: [] })] }), []);
});

test('지도 없이도 장소 이름으로 길찾기 주소를 만든다(같은 곳 연속은 한 번)', () => {
  const url = dayRouteUrlByName([{ name: '호텔' }, { name: '호텔' }, { name: '센소지' }, { name: '스카이트리' }], '도쿄');
  const u = new URL(url);
  assert.equal(u.searchParams.get('origin'), '호텔 도쿄');
  assert.equal(u.searchParams.get('destination'), '스카이트리 도쿄');
  assert.equal(u.searchParams.get('waypoints'), '센소지 도쿄');
  assert.equal(dayRouteUrlByName([], '도쿄'), '');
  assert.match(dayRouteUrlByName([{ name: '센소지' }], '도쿄'), /maps\/search/);
});
