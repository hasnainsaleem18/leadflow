-- Core tenant schema: businesses, memberships and leads.
-- Row-level security is the tenant boundary. Anonymous clients get no table access;
-- public lead capture goes through the API.

-- Helpers live outside `public` so they are not exposed as RPC endpoints.
create schema private;
grant usage on schema private to authenticated, service_role;

create type public.member_role as enum ('owner', 'member');

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index memberships_user_id_idx on public.memberships (user_id);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 200),
  email text check (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  phone text check (phone = btrim(phone) and char_length(phone) between 3 and 40),
  company text check (char_length(company) <= 200),
  message text check (char_length(message) <= 5000),
  source text not null default 'manual' check (source in ('manual', 'form', 'import', 'api')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leads_contact_required check (email is not null or phone is not null)
);
create index leads_business_created_idx on public.leads (business_id, created_at desc);

-- Membership checks run as the function owner, which avoids policies on
-- memberships recursing into themselves.
create function private.is_member(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships
    where business_id = target and user_id = auth.uid()
  );
$$;

create function private.is_owner(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships
    where business_id = target and user_id = auth.uid() and role = 'owner'
  );
$$;

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger businesses_touch before update on public.businesses
  for each row execute function private.touch_updated_at();
create trigger leads_touch before update on public.leads
  for each row execute function private.touch_updated_at();

-- A business must always keep at least one owner.
create function private.keep_an_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    -- Locking the business serialises concurrent owner changes. No row means the
    -- business itself is being deleted, which is allowed to remove everyone.
    perform 1 from public.businesses where id = old.business_id for no key update;
    if found and not exists (
      select 1 from public.memberships
      where business_id = old.business_id and role = 'owner' and user_id <> old.user_id
    ) then
      raise exception 'a business must keep at least one owner'
        using errcode = 'check_violation';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger memberships_keep_an_owner before update or delete on public.memberships
  for each row execute function private.keep_an_owner();

-- The only way a signed-in user can create a business: the business and its first
-- owner are written together, and the owner is always the caller.
create function public.create_business(business_name text) returns public.businesses
language plpgsql security definer set search_path = '' as $$
declare
  created public.businesses;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  insert into public.businesses (name) values (btrim(business_name)) returning * into created;
  insert into public.memberships (business_id, user_id, role)
    values (created.id, auth.uid(), 'owner');
  return created;
end;
$$;

-- Supabase grants broad default privileges on `public`; remove them and grant
-- back only what each role needs. Column grants keep ids and tenant keys immutable.
revoke all on public.businesses, public.memberships, public.leads from anon, authenticated;
revoke execute on function public.create_business(text) from public, anon;
revoke execute on all functions in schema private from public;

grant execute on function private.is_member(uuid), private.is_owner(uuid)
  to authenticated, service_role;
grant execute on function public.create_business(text) to authenticated;

grant select, update (name) on public.businesses to authenticated;
grant select, delete, update (role) on public.memberships to authenticated;
grant select, delete on public.leads to authenticated;
grant insert (business_id, name, email, phone, company, message, source)
  on public.leads to authenticated;
grant update (name, email, phone, company, message) on public.leads to authenticated;
grant all on public.businesses, public.memberships, public.leads to service_role;

alter table public.businesses enable row level security;
alter table public.memberships enable row level security;
alter table public.leads enable row level security;

create policy businesses_select on public.businesses for select to authenticated
  using (private.is_member(id));
create policy businesses_update on public.businesses for update to authenticated
  using (private.is_owner(id)) with check (private.is_owner(id));

create policy memberships_select on public.memberships for select to authenticated
  using (private.is_member(business_id));
create policy memberships_update on public.memberships for update to authenticated
  using (private.is_owner(business_id)) with check (private.is_owner(business_id));
-- Owners can remove anyone; anyone can leave.
create policy memberships_delete on public.memberships for delete to authenticated
  using (private.is_owner(business_id) or user_id = (select auth.uid()));

create policy leads_select on public.leads for select to authenticated
  using (private.is_member(business_id));
create policy leads_insert on public.leads for insert to authenticated
  with check (private.is_member(business_id));
create policy leads_update on public.leads for update to authenticated
  using (private.is_member(business_id)) with check (private.is_member(business_id));
create policy leads_delete on public.leads for delete to authenticated
  using (private.is_member(business_id));
