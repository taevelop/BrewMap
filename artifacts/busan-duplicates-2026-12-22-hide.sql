-- 부산 중복 카페 18쌍 정리 (2026-12-22)
-- 메뉴가 없는 인허가 자료 항목을 숨기고, 저장 기록은 메뉴가 확인된 항목으로 옮긴다. 카페 행은 삭제하지 않는다.
-- 되돌리려면 숨긴 ID의 status를 'active'로 바꾼다. 옮긴 저장 기록은 자동으로 되돌아가지 않는다.
begin;
create temp table duplicate_cafes (hide_id text primary key, keep_id text not null) on commit drop;
insert into duplicate_cafes (hide_id, keep_id) values
  ('busan-dong-permit-3270000-104-2016-00006', 'dong-brown-hands'), -- 브라운핸즈 백제 (Brown Hands Baekje)
  ('busan-dongnae-permit-3300000-104-2018-00027', 'dongnae-suan-coffee-company'), -- 수안커피컴퍼니 커피하우스
  ('busan-geumjeong-permit-3350000-104-2015-00008', 'geumjeong-northcoffee-pnu-north-gate-2'), -- 노스커피 장전점 (구 노스커피 부산대북문2호점)
  ('busan-geumjeong-permit-3350000-104-2013-00040', 'geumjeong-momos-main'), -- 모모스커피 본점 (온천장 본점)
  ('busan-geumjeong-permit-3350000-104-2021-00077', 'geumjeong-kakao-1640572395'), -- 카페남산목 (남산목)
  ('busan-gijang-permit-3400000-101-2018-00108', 'gijang-visitbusan-1464'), -- 브레이크인커피 정관점
  ('busan-gwangan-permit-3380000-104-2016-00055', 'gwangan-kakao-752977632'), -- 테라로사 수영점 (F1963)
  ('busan-gwangan-permit-3380000-104-2016-00065', 'gwangan-present-cafe'), -- 프리젠트 카페 (PRESENT coffee & book store)
  ('busan-haeundae-permit-3330000-104-2021-00099', 'haeundae-tide-coffee-roasters'), -- 타이드 (Tide Coffee Roasters)
  ('busan-jeonpo-permit-3290000-104-2011-00022', 'jeonpo-blackup-seomyeon'), -- 블랙업커피 서면본점
  ('busan-jeonpo-permit-3290000-104-2010-00051', 'jeonpo-kakao-13318273'), -- 에프엠커피
  ('busan-jung-permit-3250000-104-2023-00025', 'jung-blackup-lotte-gwangbok'), -- 블랙업커피 롯데백화점광복점
  ('busan-jung-permit-3250000-101-2017-00123', 'jung-caffeinated'), -- 카페이네이티드
  ('busan-saha-permit-3340000-104-2020-00118', 'saha-duf-coffee'), -- 더프커피 (DUF Coffee)
  ('busan-saha-permit-3340000-104-2021-00056', 'saha-blackup-eulsukdo'), -- 블랙업커피 을숙도점
  ('busan-yeongdo-permit-3280000-101-2016-00068', 'yeongdo-kakao-1905406624'), -- 미피카페 부산
  ('busan-yeonje-permit-3370000-104-2017-00085', 'yeonje-monoscope'), -- 모노스코프 (Monoscope)
  ('busan-yeonje-permit-3370000-104-2011-00037', 'yeonje-coffee-geeks'); -- 커피긱스 (COFFEE GEEKS)

do $$
begin
  if (select count(*) from duplicate_cafes d
      join public.cafes h on h.id = d.hide_id
      join public.cafes k on k.id = d.keep_id and k.status = 'active') <> 18 then
    raise exception '대상 카페가 예상과 달라 중단했습니다.';
  end if;
  if exists (select 1 from public.cafe_capabilities join duplicate_cafes on cafe_id = hide_id) then
    raise exception '숨길 카페에 메뉴 정보가 있어 중단했습니다.';
  end if;
end $$;

insert into public.saved_cafes (list_id, cafe_id, memo, created_at)
select s.list_id, d.keep_id, s.memo, s.created_at
from public.saved_cafes s join duplicate_cafes d on d.hide_id = s.cafe_id
on conflict (list_id, cafe_id) do update set memo = coalesce(public.saved_cafes.memo, excluded.memo);

delete from public.saved_cafes using duplicate_cafes where cafe_id = hide_id;

update public.cafes set status = 'hidden', updated_at = now()
from duplicate_cafes where id = hide_id and status = 'active';
commit;

select city, count(*)::int as cafes from public.cafes where status = 'active' group by city order by city;
