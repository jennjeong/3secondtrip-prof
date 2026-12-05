// 실행: node --test tests/fe/slot-mix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotFit, placeKind } from '../../FE/js/redesign-local.js';

const P = (types, name = 'x') => ({ place_id: name, name, types });
const restaurant = P(['restaurant', 'food']);
const cafe = P(['cafe', 'food']);
const dessert = P(['dessert_shop']);
const museum = P(['museum', 'tourist_attraction']);
const market = P(['market', 'food']);
const park = P(['park']);
const hotel = P(['hotel', 'lodging']);

test('장소 종류를 식사·카페·관광으로 나눈다', () => {
  assert.equal(placeKind(restaurant), '식사');
  assert.equal(placeKind(cafe), '카페');
  assert.equal(placeKind(dessert), '카페');
  assert.equal(placeKind(museum), '관광');
  assert.equal(placeKind(market), '관광');
});

test('관광·저녁 자리에는 식당·카페를 넣지 않는다', () => {
  for (const slot of ['forenoon', 'evening', 'activity', 'shopping']) {
    assert.equal(slotFit(restaurant, slot), false, slot);
    assert.equal(slotFit(cafe, slot), false, slot);
    assert.equal(slotFit(museum, slot), true, slot);
    assert.equal(slotFit(park, slot), true, slot);
  }
});

test('카페·디저트는 오후 자리에 하루 한 번만', () => {
  assert.equal(slotFit(dessert, 'afternoon', ['식사', '관광', '식사']), true);
  assert.equal(slotFit(cafe, 'afternoon', ['식사', '카페']), false);
  assert.equal(slotFit(restaurant, 'afternoon'), false);
});

test('식사 자리는 먹을 곳만 — 박물관·공원은 빼고, 시장은 받는다', () => {
  for (const slot of ['morning', 'lunch', 'dinner', 'premium']) {
    assert.equal(slotFit(restaurant, slot), true, slot);
    assert.equal(slotFit(market, slot), true, slot);
    assert.equal(slotFit(museum, slot), false, slot);
    assert.equal(slotFit(park, slot), false, slot);
  }
  assert.equal(slotFit(P([]), 'lunch'), true);   // 종류를 모르면 받아 준다
});

test('숙소는 어느 자리에도 넣지 않는다', () => {
  for (const slot of ['morning', 'forenoon', 'afternoon', 'dinner']) assert.equal(slotFit(hotel, slot), false, slot);
});
