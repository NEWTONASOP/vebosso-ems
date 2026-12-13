-- Groups retain their IDs for access rules. Their home tab shows even empty
-- groups. A linked venue also exposes its groups on its own tab.
begin;
alter table public.venues add column company text not null default 'vebosso' check (company in ('vebosso','navgrah'));
alter table public.venue_cities add column company text not null default 'vebosso' check (company in ('vebosso','navgrah'));
alter table public.venue_brands add column company text not null default 'vebosso' check (company in ('vebosso','navgrah'));

create function public.guard_venue_company() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.company is distinct from old.company and public.is_owner() is not true then
    raise exception 'Only owners can move venues';
  end if;
  return new;
end $$;
create trigger guard_venue_company before update of company on public.venues
for each row execute function public.guard_venue_company();

create function public.move_venue_group(p_kind text, p_id uuid, p_from text)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  dest text;
  moved integer;
begin
  if public.is_owner() is not true then raise exception 'Only owners can move groups'; end if;
  dest := case p_from when 'vebosso' then 'navgrah' when 'navgrah' then 'vebosso' end;
  if dest is null then raise exception 'Invalid company'; end if;
  if p_kind = 'city' then
    update public.venue_cities set company = dest where id = p_id;
  elsif p_kind = 'brand' then
    update public.venue_brands set company = dest where id = p_id;
  else
    raise exception 'Invalid group';
  end if;
  if not found then raise exception 'Group no longer available'; end if;
  update public.venues set company = dest where company = p_from and
    ((p_kind = 'city' and city_id = p_id) or (p_kind = 'brand' and brand_id = p_id));
  get diagnostics moved = row_count;
  return moved;
end $$;
revoke all on function public.move_venue_group(text,uuid,text) from public, anon;
grant execute on function public.move_venue_group(text,uuid,text) to authenticated;
commit;
