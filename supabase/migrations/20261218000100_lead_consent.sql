-- Consent recording. An owner may give their form a consent statement. A visitor then has to
-- agree to the current version of it, and the lead keeps the exact wording and the time.

alter table public.capture_forms
  add column consent_text text
    check (consent_text = btrim(consent_text) and char_length(consent_text) between 1 and 1000),
  -- Bumped by the trigger below whenever the wording changes. Not writable by users.
  add column consent_version integer not null default 1;

create function private.bump_consent_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.consent_text is distinct from old.consent_text then
    new.consent_version := old.consent_version + 1;
  end if;
  return new;
end;
$$;
revoke execute on function private.bump_consent_version() from public;

create trigger capture_forms_consent_version before update on public.capture_forms
  for each row execute function private.bump_consent_version();

grant update (consent_text) on public.capture_forms to authenticated;

-- Members can edit a lead's contact details but have no insert or update grant on these columns,
-- so they cannot write or rewrite a record of consent.
alter table public.leads
  add column consent_text text check (char_length(consent_text) <= 1000),
  add column consented_at timestamptz,
  add constraint leads_consent_complete check ((consent_text is null) = (consented_at is null));

-- The return type changes, so the function is replaced and its grants repeated.
drop function public.public_form(text);
create function public.public_form(form_key text)
returns table (business_name text, heading text, consent_text text, consent_version integer)
language sql stable security definer set search_path = '' as $$
  select b.name, f.heading, f.consent_text, f.consent_version
  from public.capture_forms f
  join public.businesses b on b.id = f.business_id
  where f.public_key = form_key and f.enabled;
$$;
revoke execute on function public.public_form(text) from public;
grant execute on function public.public_form(text) to anon, authenticated;

-- The old signature is dropped rather than kept: it would be a way to store a lead without
-- the consent check. Returns 'stored', 'unavailable', 'consent_required' or 'consent_changed'.
drop function public.submit_lead(text, text, text, text, text, text);
create function public.submit_lead(
  form_key text,
  lead_name text,
  lead_email text,
  lead_phone text,
  lead_company text,
  lead_message text,
  agreed_version integer default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  form public.capture_forms;
  digits text := nullif(regexp_replace(lead_phone, '[^0-9]', '', 'g'), '');
  original uuid;
begin
  -- The share lock holds the wording still until this lead is committed.
  select * into form
    from public.capture_forms f
    where f.public_key = form_key and f.enabled
    for share;
  if not found then
    return 'unavailable';
  end if;
  if agreed_version is null then
    if form.consent_text is not null then
      return 'consent_required';
    end if;
  elsif form.consent_text is null or agreed_version <> form.consent_version then
    return 'consent_changed';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('leadflow:intake:' || form.business_id::text, 0));

  if exists (
    select 1 from public.leads l
    where l.business_id = form.business_id
      and l.source = 'form'
      and l.created_at > now() - interval '10 minutes'
      and l.name = lead_name
      and l.email is not distinct from lead_email
      and l.phone is not distinct from lead_phone
      and l.company is not distinct from lead_company
      and l.message is not distinct from lead_message
      and l.consent_text is not distinct from form.consent_text
  ) then
    return 'stored';
  end if;

  select coalesce(l.duplicate_of, l.id) into original
    from public.leads l
    where l.business_id = form.business_id
      and (lower(l.email) = lower(lead_email) or l.phone_digits = digits)
    order by l.created_at, l.id
    limit 1;

  insert into public.leads
    (business_id, name, email, phone, company, message, source, duplicate_of,
     consent_text, consented_at)
    values (form.business_id, lead_name, lead_email, lead_phone, lead_company, lead_message,
            'form', original, form.consent_text,
            case when form.consent_text is not null then now() end);
  return 'stored';
end;
$$;

revoke execute on function public.submit_lead(text, text, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.submit_lead(text, text, text, text, text, text, integer)
  to leadflow_intake;
