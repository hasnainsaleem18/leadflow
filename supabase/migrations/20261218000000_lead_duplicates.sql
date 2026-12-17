-- Duplicate detection for leads from the public form.
--
-- A second enquiry from the same person is still an enquiry, so it is kept and linked to the
-- first one through `duplicate_of`. Only an identical resubmission shortly afterwards (a double
-- click, or a retry after a dropped connection) is not stored again.

alter table public.leads
  add column phone_digits text
    generated always as (nullif(regexp_replace(phone, '[^0-9]', '', 'g'), '')) stored,
  add column duplicate_of uuid,
  add constraint leads_business_id_id_key unique (business_id, id),
  -- The pair, not just the id: a lead can never point at another business's lead.
  add constraint leads_duplicate_of_fkey foreign key (business_id, duplicate_of)
    references public.leads (business_id, id) on delete set null (duplicate_of),
  add constraint leads_not_own_duplicate check (duplicate_of <> id);

create index leads_business_email_idx on public.leads (business_id, lower(email))
  where email is not null;
create index leads_business_phone_idx on public.leads (business_id, phone_digits)
  where phone_digits is not null;
create index leads_duplicate_of_idx on public.leads (business_id, duplicate_of)
  where duplicate_of is not null;

-- Same signature as before, so existing grants (leadflow_intake only) are kept. Signed-in users
-- have no insert or update grant on the new columns: only this function sets `duplicate_of`.
create or replace function public.submit_lead(
  form_key text,
  lead_name text,
  lead_email text,
  lead_phone text,
  lead_company text,
  lead_message text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  digits text := nullif(regexp_replace(lead_phone, '[^0-9]', '', 'g'), '');
  original uuid;
begin
  select f.business_id into target
    from public.capture_forms f
    where f.public_key = form_key and f.enabled;
  if target is null then
    return false;
  end if;

  -- One submission at a time per business, otherwise two simultaneous ones would each look
  -- for the other before either had been written.
  perform pg_advisory_xact_lock(hashtextextended('leadflow:intake:' || target::text, 0));

  if exists (
    select 1 from public.leads l
    where l.business_id = target
      and l.source = 'form'
      and l.created_at > now() - interval '10 minutes'
      and l.name = lead_name
      and l.email is not distinct from lead_email
      and l.phone is not distinct from lead_phone
      and l.company is not distinct from lead_company
      and l.message is not distinct from lead_message
  ) then
    return true;
  end if;

  select coalesce(l.duplicate_of, l.id) into original
    from public.leads l
    where l.business_id = target
      and (lower(l.email) = lower(lead_email) or l.phone_digits = digits)
    order by l.created_at, l.id
    limit 1;

  insert into public.leads (business_id, name, email, phone, company, message, source, duplicate_of)
    values (target, lead_name, lead_email, lead_phone, lead_company, lead_message, 'form', original);
  return true;
end;
$$;
