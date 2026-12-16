-- Lead submission must go through the API, where the rate limit and honeypot live. Supabase
-- exposes functions that `anon` may execute at /rest/v1/rpc/, and the anon key is public, so
-- leaving submit_lead() granted to `anon` would let a bot skip both. It moves to a role that
-- only the API's database connection can assume and that PostgREST is never given.
do $$
begin
  if not exists (select from pg_roles where rolname = 'leadflow_intake') then
    create role leadflow_intake nologin;
  end if;
end $$;

-- The API connects as the user that applies these migrations and switches with SET ROLE.
grant leadflow_intake to current_user;
grant usage on schema public to leadflow_intake;

revoke execute on function public.submit_lead(text, text, text, text, text, text) from anon;
grant execute on function public.submit_lead(text, text, text, text, text, text)
  to leadflow_intake;
