// 예전 부산 지역 코드와 그 구·군을 나눈 상권 이름. 새 상권이 생기면 여기에 추가한다.
// 빈 목록은 아직 카페가 없어 상권을 정하지 않은 곳이다.
export const BUSAN_AREA_CODES = {
  jeonpo: ['서면·전포'],
  gangseo: ['강서'],
  geumjeong: ['부산대·금정'],
  haeundae: ['해운대·달맞이', '센텀시티', '송정·오시리아'],
  gwangan: ['광안리·남천', '망미·수영'],
  jung: ['남포·광복', '중앙동'],
  yeongdo: ['영도'],
  gijang: ['기장·일광', '정관', '송정·오시리아'],
  yeonje: ['교대', '연산·시청'],
  dong: ['동구'],
  dongnae: ['동래'],
  saha: ['사하'],
  nam: ['남구'],
  buk: ['북구'],
  sasang: ['사상'],
  seo: [],
};
export const BUSAN_AREAS = [...new Set(Object.values(BUSAN_AREA_CODES).flat())];
export const isBusanAreaCode = (area) => Object.hasOwn(BUSAN_AREA_CODES, area);

// 상권 이름은 그대로, 상권이 하나뿐인 코드는 그 이름으로 바꾼다. 정할 수 없으면 null이다.
export function busanAreaName(area) {
  if (BUSAN_AREAS.includes(area)) return area;
  const names = isBusanAreaCode(area) ? BUSAN_AREA_CODES[area] : [];
  return names.length === 1 ? names[0] : null;
}
