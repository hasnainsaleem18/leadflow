-- Notes on leads: free text a team member writes about a lead.
--
-- Any member of the business may read and add notes. Only the author may edit a note, and only
-- its text; the author or an owner may delete it. The author is stamped by the database from the
-- signed-in user, never taken from the request, so a note cannot be written in someone else's
-- name. If an author's account is later deleted the note stays and shows no author.

create table public.lead_notes (
  id uuid primary key default gen_random_uuid(),
  -- Only used to order notes that share a timestamp, so a page reads the same every time.
  seq bigint generated always as identity,
  business_id uuid not null,
  lead_id uuid not null,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 5000 and body = btrim(body)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The pair, not just the lead id: a note can never point at another business's lead.
  constraint lead_notes_lead_fkey foreign key (business_id, lead_id)
    references public.leads (business_id, id) on delete cascade
);
create index lead_notes_lead_idx
  on public.lead_notes (business_id, lead_id, created_at desc, seq desc);

create trigger lead_notes_touch before update on public.lead_notes
  for each row execute function private.touch_updated_at();

revoke all on public.lead_notes from anon, authenticated;
grant select, delete on public.lead_notes to authenticated;
-- Insert: the key columns and the text. Update: the text only (ids, author and times are fixed).
grant insert (business_id, lead_id, body) on public.lead_notes to authenticated;
grant update (body) on public.lead_notes to authenticated;
grant all on public.lead_notes to service_role;
alter table public.lead_notes enable row level security;

create policy lead_notes_select on public.lead_notes for select to authenticated
  using (private.is_member(business_id));
create policy lead_notes_insert on public.lead_notes for insert to authenticated
  with check (private.is_member(business_id) and author_id = auth.uid());
create policy lead_notes_update on public.lead_notes for update to authenticated
  using (private.is_member(business_id) and author_id = auth.uid())
  with check (private.is_member(business_id) and author_id = auth.uid());
create policy lead_notes_delete on public.lead_notes for delete to authenticated
  using (private.is_member(business_id) and (author_id = auth.uid() or private.is_owner(business_id)));
