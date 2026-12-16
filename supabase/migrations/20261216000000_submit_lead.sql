-- Public lead capture. A visitor holding a form's public key may add one lead to that form's
-- business and nothing else: no table access, no reading back. Anonymous clients still have no
-- grants on `public.leads`; this function is the only door and it always writes source = 'form'.
-- Unknown, rotated and switched-off keys insert nothing and return false, so the API can answer
-- all three the same way. Validation here repeats the table checks as a last line of defence;
-- the API validates first and gives readable errors.

create function public.submit_lead(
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
begin
  select f.business_id into target
    from public.capture_forms f
    where f.public_key = form_key and f.enabled;
  if target is null then
    return false;
  end if;
  insert into public.leads (business_id, name, email, phone, company, message, source)
    values (target, lead_name, lead_email, lead_phone, lead_company, lead_message, 'form');
  return true;
end;
$$;

revoke execute on function public.submit_lead(text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_lead(text, text, text, text, text, text)
  to anon, service_role;
