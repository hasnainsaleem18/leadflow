# Roadmap

One item per day, in order. Dates are targets; the next unchecked item is always next.

## Week 1: foundations and accounts

- [x] Day 1 (08 Dec 2026): Project skeleton: FastAPI app (config, errors, health), Next.js app with shadcn/ui, tests, docs
- [ ] Day 2 (09 Dec 2026): Database schema: businesses, memberships, leads; row-level security policies; isolation tests against local Postgres
- [ ] Day 3 (10 Dec 2026): Backend auth: verify Supabase access tokens; current-user dependency
- [ ] Day 4 (11 Dec 2026): Business accounts API: create a business, list my businesses, owner/member roles
- [ ] Day 5 (12 Dec 2026): Frontend sign-up, sign-in and sign-out with Supabase auth
- [ ] Day 6 (13 Dec 2026): Onboarding screen: create your business
- [ ] Day 7 (14 Dec 2026): Team members: invite records and role checks (no email is sent)

## Week 2: lead capture

- [ ] Day 8 (15 Dec 2026): Capture forms: per-business public form with a rotatable public key
- [ ] Day 9 (16 Dec 2026): Public lead capture API with strict validation
- [ ] Day 10 (17 Dec 2026): Spam protection: rate limit, honeypot field, body size limit
- [ ] Day 11 (18 Dec 2026): Duplicate detection and consent recording
- [ ] Day 12 (19 Dec 2026): Hosted capture form page
- [ ] Day 13 (20 Dec 2026): Embeddable form snippet and API docs
- [ ] Day 14 (21 Dec 2026): Weeks 1-2 hardening: end-to-end tests and design notes

## Week 3: pipeline dashboard

- [ ] Day 15 (22 Dec 2026): Lead list API with pagination and sorting
- [ ] Day 16 (23 Dec 2026): Dashboard layout and lead table
- [ ] Day 17 (24 Dec 2026): Pipeline stages and stage change history
- [ ] Day 18 (25 Dec 2026): Board view by stage
- [ ] Day 19 (26 Dec 2026): Lead detail page
- [ ] Day 20 (27 Dec 2026): Search across name, email, company and message
- [ ] Day 21 (28 Dec 2026): Filters by stage, source and date

## Week 4: notes and CSV

- [ ] Day 22 (29 Dec 2026): Notes API with author and timestamps
- [ ] Day 23 (30 Dec 2026): Notes and activity timeline on lead detail
- [ ] Day 24 (31 Dec 2026): Edit and archive leads
- [ ] Day 25 (01 Jan 2027): CSV import: parsing, validation and per-row error report
- [ ] Day 26 (02 Jan 2027): CSV import: column mapping and preview screen
- [ ] Day 27 (03 Jan 2027): CSV export safe against spreadsheet formula injection
- [ ] Day 28 (04 Jan 2027): Weeks 3-4 hardening: end-to-end tests and design notes

## Week 5: AI lead scoring

- [ ] Day 29 (05 Jan 2027): Scoring provider interface, fake provider and Groq client with timeouts and retries
- [ ] Day 30 (06 Jan 2027): Business scoring profile (what a good lead looks like)
- [ ] Day 31 (07 Jan 2027): Score a lead with reasons; validate structured model output
- [ ] Day 32 (08 Jan 2027): Prompt-injection defences and tests for untrusted lead text
- [ ] Day 33 (09 Jan 2027): Score and reasons in the dashboard
- [ ] Day 34 (10 Jan 2027): Background scoring for new leads with failure states
- [ ] Day 35 (11 Jan 2027): Scoring evaluation set (synthetic data) and report

## Week 6: follow-up drafts

- [ ] Day 36 (12 Jan 2027): Draft model and state machine: draft, approved, sent, discarded
- [ ] Day 37 (13 Jan 2027): Generate a follow-up draft from lead context
- [ ] Day 38 (14 Jan 2027): Review, edit and approve screen
- [ ] Day 39 (15 Jan 2027): Sender interface with a fake sender; only approved drafts can be sent
- [ ] Day 40 (16 Jan 2027): Audit log for approvals and sends
- [ ] Day 41 (17 Jan 2027): Per-business usage limits for AI calls
- [ ] Day 42 (18 Jan 2027): Weeks 5-6 hardening: end-to-end tests and design notes

## Week 7: reminders and analytics

- [ ] Day 43 (19 Jan 2027): Follow-up reminders: model and API
- [ ] Day 44 (20 Jan 2027): Reminders in the dashboard (due and overdue)
- [ ] Day 45 (21 Jan 2027): Scheduled job that flags stale leads
- [ ] Day 46 (22 Jan 2027): Analytics queries: volume, sources, stage conversion
- [ ] Day 47 (23 Jan 2027): Analytics dashboard
- [ ] Day 48 (24 Jan 2027): Response-time metric
- [ ] Day 49 (25 Jan 2027): Data deletion and export for a single lead

## Week 8: ship readiness

- [ ] Day 50 (26 Jan 2027): Dockerfiles for backend and frontend
- [ ] Day 51 (27 Jan 2027): Docker Compose for local development
- [ ] Day 52 (28 Jan 2027): CI: backend, database and frontend checks
- [ ] Day 53 (29 Jan 2027): Observability: structured logs and readiness checks
- [ ] Day 54 (30 Jan 2027): Security review: headers, CORS, dependency audit
- [ ] Day 55 (31 Jan 2027): Accessibility and mobile pass
- [ ] Day 56 (01 Feb 2027): Deployment guide (nothing is deployed automatically)

## Final days: buffer

- [ ] Day 57 (02 Feb 2027): Fix issues found in a full walkthrough
- [ ] Day 58 (03 Feb 2027): Seed script with synthetic demo data
- [ ] Day 59 (04 Feb 2027): README, screenshots and architecture overview
- [ ] Day 60 (05 Feb 2027): Release notes and next-steps list
