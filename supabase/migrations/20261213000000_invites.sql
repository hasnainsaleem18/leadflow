-- Team invites. No email is sent: an owner passes the one-time code on themselves.
-- Only a hash of the code is stored, and accepting also needs a matching email address.

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  email text not null check (
    email = lower(email) and char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
  ),
  role public.member_role not null default 'member',
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  invited_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz
);
-- One open invite per address, so an old code cannot linger beside a new one.
create unique index invites_one_open_idx on public.invites (business_id, email)
  where accepted_at is null and revoked_at is null;

-- Someone who stops being an owner cannot leave a way back in behind them.
create function private.revoke_invites_of_former_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    update public.invites set revoked_at = now()
    where business_id = old.business_id and invited_by = old.user_id
      and accepted_at is null and revoked_at is null;
  end if;
  return null;
end;
$$;
revoke execute on function private.revoke_invites_of_former_owner() from public;

create trigger memberships_revoke_invites after update or delete on public.memberships
  for each row execute function private.revoke_invites_of_former_owner();

-- The only way an invited person can join. The caller is not a member yet, so this runs as the
-- function owner. Every refusal looks the same, so a code reveals nothing to the wrong person.
create function public.accept_invite(invite_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  invite public.invites;
  caller_email text :=
    lower(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email');
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into invite from public.invites
    where token_hash = sha256(convert_to(invite_code, 'UTF8'))
    for update;
  if not found
     or invite.accepted_at is not null
     or invite.revoked_at is not null
     or invite.expires_at <= now()
     or caller_email is distinct from invite.email
     or not exists (
       select 1 from public.memberships
       where business_id = invite.business_id and user_id = invite.invited_by and role = 'owner'
     )
  then
    raise exception 'invite not valid' using errcode = 'no_data_found';
  end if;
  -- An existing member keeps their role; only an owner can change it.
  insert into public.memberships (business_id, user_id, role)
    values (invite.business_id, auth.uid(), invite.role)
    on conflict (business_id, user_id) do nothing;
  update public.invites set accepted_at = now(), accepted_by = auth.uid() where id = invite.id;
  return invite.business_id;
end;
$$;

revoke all on public.invites from anon, authenticated;
revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;

-- token_hash is write-only for signed-in users.
grant select (id, business_id, email, role, invited_by, created_at, expires_at,
              accepted_at, accepted_by, revoked_at) on public.invites to authenticated;
grant insert (business_id, email, role, token_hash) on public.invites to authenticated;
grant update (revoked_at) on public.invites to authenticated;
grant all on public.invites to service_role;

alter table public.invites enable row level security;

create policy invites_select on public.invites for select to authenticated
  using (private.is_owner(business_id));
create policy invites_insert on public.invites for insert to authenticated
  with check (private.is_owner(business_id) and invited_by = (select auth.uid()));
-- Open invites can only be revoked: no reviving, no editing accepted ones.
create policy invites_update on public.invites for update to authenticated
  using (private.is_owner(business_id) and accepted_at is null and revoked_at is null)
  with check (private.is_owner(business_id) and revoked_at is not null);
