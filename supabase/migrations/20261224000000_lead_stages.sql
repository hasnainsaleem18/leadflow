-- Pipeline stages for leads, and an append-only history of every stage change.
--
-- A lead starts in 'new' and moves freely between stages (a small business needs to be able to
-- undo a mistake). Every change is recorded by a trigger, so no code path can move a lead
-- without leaving a trace, and nobody signed in can edit or delete the history.

alter table public.leads
  add column stage text not null default 'new'
    check (stage in ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  add column stage_changed_at timestamptz not null default now();

-- Board and filter queries read a business's leads by stage.
create index leads_business_stage_idx on public.leads (business_id, stage);

create table public.lead_stage_changes (
  id uuid primary key default gen_random_uuid(),
  -- Only used to order changes that share a timestamp, so history reads the same every time.
  seq bigint generated always as identity,
  business_id uuid not null,
  lead_id uuid not null,
  from_stage text not null
    check (from_stage in ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  to_stage text not null
    check (to_stage in ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  -- Null when the system moved the lead, or the person's account has since been deleted.
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default now(),
  constraint lead_stage_changes_moved check (from_stage <> to_stage),
  -- The pair, not just the lead id: history can never point at another business's lead.
  constraint lead_stage_changes_lead_fkey foreign key (business_id, lead_id)
    references public.leads (business_id, id) on delete cascade
);
create index lead_stage_changes_lead_idx
  on public.lead_stage_changes (business_id, lead_id, changed_at desc, seq desc);

-- Runs as the function owner so it can write history that signed-in users cannot write
-- themselves. `auth.uid()` is still the person who made the change.
create function private.record_stage_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.stage_changed_at := now();
  insert into public.lead_stage_changes (business_id, lead_id, from_stage, to_stage, changed_by)
    values (old.business_id, old.id, old.stage, new.stage, auth.uid());
  return new;
end;
$$;
revoke execute on function private.record_stage_change() from public;

create trigger leads_record_stage_change
  before update of stage on public.leads
  for each row when (old.stage is distinct from new.stage)
  execute function private.record_stage_change();

-- Signed-in members may change `stage` and nothing else new. `stage_changed_at` is set by the
-- trigger only, and the insert grant is unchanged, so new leads always start in 'new'.
grant update (stage) on public.leads to authenticated;

revoke all on public.lead_stage_changes from anon, authenticated;
grant select on public.lead_stage_changes to authenticated;
grant all on public.lead_stage_changes to service_role;
alter table public.lead_stage_changes enable row level security;

create policy lead_stage_changes_select on public.lead_stage_changes for select to authenticated
  using (private.is_member(business_id));
