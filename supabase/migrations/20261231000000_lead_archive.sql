-- Archiving leads, and keeping archived leads read-only.
--
-- Archiving hides a lead from the default list and the board without deleting anything: its notes,
-- stage history and duplicate links stay, and it can be restored. Any member may archive or
-- restore. The time and the person are stamped by the database, never taken from the request,
-- and an archived lead cannot have its contact details edited until it is restored.
--
-- This only adds columns (nothing is renamed or removed), so the previous API version keeps
-- working against the new schema.

alter table public.leads
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users (id) on delete set null;

-- Members set `archived_at` to any non-null value to archive and to null to restore; the trigger
-- replaces the value with the real time, keeps the original time on a repeat, and stamps who did it.
create function private.stamp_archive() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.archived_at is null then
    new.archived_by := null;
  elsif old.archived_at is null then
    new.archived_at := now();
    new.archived_by := auth.uid();
  else
    new.archived_at := old.archived_at;
    new.archived_by := old.archived_by;
  end if;
  return new;
end;
$$;
revoke execute on function private.stamp_archive() from public;

create trigger leads_stamp_archive
  before update of archived_at on public.leads
  for each row execute function private.stamp_archive();

-- Even a caller that skips the API cannot change an archived lead's details.
create function private.refuse_archived_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.archived_at is not null then
    raise exception 'an archived lead cannot be edited' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function private.refuse_archived_edit() from public;

create trigger leads_refuse_archived_edit
  before update of name, email, phone, company, message on public.leads
  for each row execute function private.refuse_archived_edit();

-- The existing update grant covers the contact details and `stage`; add only the archive switch.
-- `archived_by` is written by the trigger alone.
grant update (archived_at) on public.leads to authenticated;

-- The list hides archived leads by default, so keep the common (not archived) read fast.
create index leads_business_active_idx on public.leads (business_id, created_at desc)
  where archived_at is null;
