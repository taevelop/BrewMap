import { siteUrl } from './site.js';

// 누구나 열 수 있는 Google 설문. 카페의 공개 정보만 미리 채우고 저장, 방문, 메모는 넣지 않는다.
export const reportFormUrl =
  'https://docs.google.com/forms/d/e/1FAIpQLSc3xNpCwO70QV5BnW1KHpSPc2887jVRpQsELJUZuDVh4xwRxA/viewform';
const prefilled = (answers) => reportFormUrl + '?' + new URLSearchParams({ usp: 'pp_url', ...answers });

export const newCafeReportUrl = prefilled({ 'entry.626320222': '새 카페 추가' });

export function cafeReportUrl({ id, name, address }) {
  const page = siteUrl + '/?' + new URLSearchParams({ cafe: id });
  return prefilled({ 'entry.727372910': name, 'entry.1299031188': address + ' · ' + page });
}
