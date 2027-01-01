-- Bulk lead import. A member of a business adds many leads in one step; each is stored with
-- source 'import' and linked to an earlier lead with the same email or phone, exactly as the
-- public form does (see submit_lead). Signed-in users have no grant on `duplicate_of`, so the
-- link can only be made here, by a function that first checks the caller belongs to the business.
--
-- The API validates every row before calling this; the table's own checks are the last line of
-- defence, and any failure rolls the whole import back (one function call is one transaction).

create function public.import_leads(target uuid, entries jsonb)
returns table (imported_count integer, duplicate_count integer)
language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  digits text;
  original uuid;
  added integer := 0;
  linked integer := 0;
begin
  if not private.is_member(target) then
    raise exception 'not a member of this business' using errcode = '42501';
  end if;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) > 1000 then
    raise exception 'entries must be an array of at most 1000 leads' using errcode = '22023';
  end if;

  -- Same lock as the public form, so a form submission and an import cannot miss each other.
  perform pg_advisory_xact_lock(hashtextextended('leadflow:intake:' || target::text, 0));

  for item in select value from jsonb_array_elements(entries) loop
    digits := nullif(regexp_replace(item ->> 'phone', '[^0-9]', '', 'g'), '');
    select coalesce(l.duplicate_of, l.id) into original
      from public.leads l
      where l.business_id = target
        and ((item ->> 'email' is not null and lower(l.email) = lower(item ->> 'email'))
             or (digits is not null and l.phone_digits = digits))
      order by l.created_at, l.id
      limit 1;

    -- clock_timestamp(), not now(): rows of one import get increasing times, so "the first
    -- lead from this person" is the one earliest in the file.
    insert into public.leads
      (business_id, name, email, phone, company, message, source, duplicate_of, created_at)
      values (target, item ->> 'name', item ->> 'email', item ->> 'phone', item ->> 'company',
              item ->> 'message', 'import', original, clock_timestamp());
    added := added + 1;
    if original is not null then
      linked := linked + 1;
    end if;
  end loop;

  return query select added, linked;
end;
$$;

revoke execute on function public.import_leads(uuid, jsonb) from public, anon;
grant execute on function public.import_leads(uuid, jsonb) to authenticated, service_role;
