/* 날짜별 색 — 지도의 핀·경로선과 일정 목록의 점·선이 같은 색을 쓴다.
 * 흰 바탕·지도 위에서 모두 읽히는 진한 색만 고르고(흰 글자 4.5:1 이상), 7일이 넘으면 처음 색부터 다시 쓴다. */
export const DAY_COLORS = ['#285CAA', '#C2410C', '#0F766E', '#7C3AED', '#BE123C', '#A16207', '#0369A1'];
export function dayColor(di) {
  const i = Number(di) || 0;
  return DAY_COLORS[((i % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length];
}
