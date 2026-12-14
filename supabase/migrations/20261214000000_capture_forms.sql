-- One public capture form per business, addressed by a rotatable public key.
-- The key is not a secret (it will sit in web pages), so it is stored as is. It only ever
-- identifies a form: it grants no access to leads or to anything else about the business.

create table public.capture_forms (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  public_key text not null unique
    default 'lf_' || replace(gen_random_uuid()::text, '-', '')
    check (public_key ~ '^lf_[0-9a-f]{32}$'),
  heading text not null default 'Contact us'
    check (heading = btrim(heading) and char_length(heading) between 1 and 120),
  -- Public intake is opt-in: nothing is reachable until an owner turns the form on.
  enabled boolean not null default false,
  key_created_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger capture_forms_touch before update on public.capture_forms
  for each row execute function private.touch_updated_at();

-- Every business gets its form when it is created, so there is no "not set up yet" state.
create function private.add_capture_form() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.capture_forms (business_id) values (new.id);
  return null;
end;
$$;
revoke execute on function private.add_capture_form() from public;

create trigger businesses_add_capture_form after insert on public.businesses
  for each row execute function private.add_capture_form();

insert into public.capture_forms (business_id) select id from public.businesses;

-- Signed-in users cannot write the key column, so nobody can choose a weak or copied key.
-- Rotating goes through this function, which takes a fresh one from the column default.
create function public.rotate_form_key(target uuid) returns public.capture_forms
language plpgsql security definer set search_path = '' as $$
declare
  rotated public.capture_forms;
begin
  if not private.is_owner(target) then
    raise exception 'owners only' using errcode = 'insufficient_privilege';
  end if;
  update public.capture_forms set public_key = default, key_created_at = now()
    where business_id = target returning * into rotated;
  return rotated;
end;
$$;

-- What a visitor holding the key may learn: the business name and the form heading.
-- Unknown, rotated and switched-off keys all return no row.
create function public.public_form(form_key text)
returns table (business_name text, heading text)
language sql stable security definer set search_path = '' as $$
  select b.name, f.heading
  from public.capture_forms f
  join public.businesses b on b.id = f.business_id
  where f.public_key = form_key and f.enabled;
$$;

revoke all on public.capture_forms from anon, authenticated;
revoke execute on function public.rotate_form_key(uuid) from public, anon;
revoke execute on function public.public_form(text) from public;
grant execute on function public.rotate_form_key(uuid) to authenticated;
grant execute on function public.public_form(text) to anon, authenticated;

grant select, update (heading, enabled) on public.capture_forms to authenticated;
grant all on public.capture_forms to service_role;

alter table public.capture_forms enable row level security;

create policy capture_forms_select on public.capture_forms for select to authenticated
  using (private.is_member(business_id));
create policy capture_forms_update on public.capture_forms for update to authenticated
  using (private.is_owner(business_id)) with check (private.is_owner(business_id));
