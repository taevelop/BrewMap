// 첫 화면에 미리 넣는 목록, /api/cafes, 예비 목록이 함께 쓰는 순서. 저마다 정렬하면 목록이 바뀔 때 카페 자리도 바뀐다.
const { compare } = new Intl.Collator('en');

export function sortCafes(cafes) {
  return [...cafes].sort(
    (a, b) =>
      compare(a.city, b.city) || compare(a.area, b.area) || compare(a.name, b.name) || compare(a.id, b.id),
  );
}
