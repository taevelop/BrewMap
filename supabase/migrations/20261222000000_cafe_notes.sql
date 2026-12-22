begin;
create table if not exists public.cafe_notes (
  user_id uuid not null default auth.uid() references public.users(id) on delete cascade,
  cafe_id text not null references public.cafes(id) on delete cascade,
  visited_on date,
  memo text check (char_length(memo) <= 2000),
  primary key (user_id, cafe_id)
);
alter table public.cafe_notes enable row level security;
revoke all on public.cafe_notes from public, anon;
grant select, insert, update, delete on public.cafe_notes to authenticated;
drop policy if exists "Own cafe notes" on public.cafe_notes;
create policy "Own cafe notes" on public.cafe_notes for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Only mutate the requested field. Import fills blanks without replacing account entries.
create or replace function public.write_cafe_note(
  cafe text, field text, val text, importing boolean default false
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if field is null or field not in ('memo','visit') then
    raise exception 'Invalid field';
  end if;
  insert into public.cafe_notes as n (cafe_id, visited_on, memo)
  values (cafe, case when field='visit' then val::date end, case when field='memo' then nullif(val,'') end)
  on conflict (user_id,cafe_id) do update set
    visited_on = case when field='visit' and (not importing or n.visited_on is null)
      then excluded.visited_on else n.visited_on end,
    memo = case when field='memo' and (not importing or n.memo is null)
      then excluded.memo else n.memo end;
  delete from public.cafe_notes where user_id=auth.uid() and cafe_id=cafe
    and memo is null and visited_on is null;
end;
$$;
revoke all on function public.write_cafe_note(text,text,text,boolean) from public, anon;
grant execute on function public.write_cafe_note(text,text,text,boolean) to authenticated;
commit;
