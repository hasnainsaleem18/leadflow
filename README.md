# LeadFlow

Lead capture, scoring and follow-up for small businesses, so enquiries don't go cold.

**Status:** early development; accounts and lead capture (weeks 1-2) and the pipeline dashboard (week 3) are complete, and notes, editing and import (week 4) are under way (the import API is done; its screen is next). You can sign up, create your business, invite people to it, set up its
capture form, share a hosted or embedded page for it, receive leads, see them in a sortable table or on a board grouped by pipeline stage, and move them between stages. You can open any lead to see its full details and stage history. You can search leads by name, email, company or message, and filter them by stage, source and date received. Team members can add, edit and delete notes on a lead, and see them with its stage moves on one activity timeline.

## What works
- FastAPI service with `GET /health`, a consistent JSON error shape, request IDs and strict CORS
- API verifies Supabase sign-in tokens (`GET /me` returns the signed-in user); expired, forged,
  unsigned or wrong-audience tokens are rejected with 401
- Next.js home page (shadcn/ui) that shows whether the API is reachable
- Web sign-up, sign-in and sign-out with Supabase email and password
- Onboarding: a new user is asked to create their business, then the dashboard shows it with their
  role (needs the Supabase and database settings below to try it)
- Business accounts API: create a business, list yours, rename it (owners), list members, change
  roles, remove members or leave; the last owner is protected and other people's businesses are
  invisible (needs `LEADFLOW_DATABASE_URL`, see Database)
- Team invites: an owner creates a one-time code for an email address (API and web). Nothing is
  emailed; you pass the code on. Accepting needs the code and a sign-in with that address. Codes
  expire after 7 days and can be revoked
- Capture form per business (API and web): owners set the heading, switch it on or off and rotate its
  public key; members can see it. `GET /public/forms/{key}` returns only the business name and
  heading. `POST /public/forms/{key}/leads` accepts a lead from a visitor (see below)
- Hosted form page at `/f/<key>`: visitors fill in name, email or phone, company and message, tick
  the consent box if the business set one, and send. No sign-in. Mistakes are explained beside the
  field, a switched-off or rotated form shows a "not available" page, and the hidden honeypot field is
  in place. The Form screen shows the link to share
- Duplicate detection: an enquiry with the same email or phone as an earlier lead in that business is
  kept and linked to the first one; an identical resubmission within 10 minutes is stored once
- Consent recording: an owner can set a consent statement on the form. Visitors must agree to the
  current wording, and the lead keeps the exact text they agreed to and when
- Embeddable form: the Form screen shows a one-line script snippet (and a plain iframe) that puts
  the hosted form on your own website, sized to fit. Only that page can be framed; all others refuse.
  The public lead API also accepts calls from any website's browser. See [docs/api.md](docs/api.md)
  for the full public API guide (fields, errors, limits, examples)
- Spam protection on the public API: per-address rate limits (429 with `Retry-After`), a honeypot
  field and a 64 KiB cap on request bodies (413)
- Database schema for businesses, memberships, invites and leads, with row-level security keeping each
  business's data separate
- End-to-end journey tests covering the whole flow, tenant isolation on every business route,
  authentication on every private route and flood limits (`backend/tests/test_journey.py`), run
  against both the in-memory fake and real Postgres. See the Day 14 review in
  [docs/design.md](docs/design.md) for the trust boundaries and known limits
- Lead list API: `GET /businesses/{id}/leads` for any member, with `page`, `page_size` (max 100),
  `sort` (`created_at`, `name`, `company`, `email`) and `order`. Returns the leads plus the total.
  Business isolation and ordering are tested on the fake and on real Postgres
- Lead table at `/leads/<business>` (from the Leads link on the dashboard): name, company, email,
  received date and source, sortable by clicking a column, paged 10/25/50/100 at a time, with
  repeat enquiries marked. The view is kept in the address bar so it can be bookmarked or shared.
  Any member can open it; lead text is shown as plain text only
- Pipeline stages: every lead is in one of `new`, `contacted`, `qualified`, `proposal`, `won` or
  `lost` (new leads start in `new`; a visitor cannot choose). Any member can move a lead to any stage
  with `PATCH /businesses/{id}/leads/{lead_id}/stage`, and `GET .../stage-history` lists who moved it
  and when, newest first. The history is written by the database itself and cannot be edited or
  deleted by signed-in users. The lead table shows the stage as a badge
- Board at `/board/<business>` (the Board link in the navigation): one column per stage, each with
  its true lead count and its 20 most recent arrivals (a note says when a column is capped). Every
  card has a stage menu and a Move button, so a lead moves with the keyboard and without drag and
  drop; the board and the table both update. Any member can use it. `GET
  /businesses/{id}/leads/board?per_stage=20` (1-50) is the API behind it
- Lead detail at `/leads/<business>/<lead>` (click a name in the table or on the board): every
  field, the message as plain text (line breaks kept, nothing clickable), when and how the lead
  arrived, the consent record, a stage menu and the stage history, newest first. People in the history
  are shown as "You" or "A teammate", never by account id. `GET /businesses/{id}/leads/{lead_id}` is
  the API behind it; a lead of another business is a 404
- Search: a box above the lead table (and `q` on the list API, up to 100 characters) keeps only
  leads whose name, email, company or message contains the text, ignoring case. The text is matched
  literally (`%`, `_` and quotes are ordinary characters), the count, paging and sorting follow the
  matches, and the search is kept in the address bar. It works with the keyboard and without
  scripts, and says so when nothing matches
- Filters: a Filters panel beside the search box keeps only leads in the chosen stages and from the
  chosen sources, and received between two dates (UTC days, both included). They combine with each
  other, the search, sorting and paging, are kept in the address bar and work with the keyboard and
  without scripts. The list API takes `stage` and `source` (repeat them for "either"),
  `created_from` and `created_to` (`YYYY-MM-DD`); unknown values and a backwards range are a 422
- Notes API: `GET/POST /businesses/{id}/leads/{lead_id}/notes` and `PATCH/DELETE .../notes/{note_id}`.
  Any member can read and add notes (1-5000 characters of plain text, line breaks kept); the author is
  the signed-in user and cannot be chosen. Only the author can edit a note; the author or an owner can
  delete it. Notes are listed newest first with `limit`/`offset` paging. A note cannot reach another
  business's lead, and the database enforces all of this too (needs the new migration)
- Notes and activity timeline on the lead page: a box to add a note, then one list, newest first,
  of notes, stage moves and the lead's arrival. Notes show who wrote them ("You", "A teammate" or
  "A former team member", never an account id) and when, and whether they were edited. Authors get
  Edit; authors and owners get Delete (with a confirmation step). Note text is plain text with its
  line breaks, up to 5000 characters, and stays in the box if saving fails. If the notes cannot be
  loaded the rest of the page still works and says so; only the 100 most recent notes are listed
  (a line says when there are more)
- Edit and archive: on the lead page, **Edit details** changes the name, email, phone, company and
  message (each checked beside its field; an email or phone must remain), and **Archive lead** hides
  the lead from the list and the board without deleting anything (its notes and history are kept).
  The lead table has **Active** and **Archived** views, and an archived lead can be **restored**. An
  archived lead's details are read-only until it is restored. API: `PATCH /businesses/{id}/leads/{lead_id}`,
  `POST .../archive`, `POST .../restore`, and `archived=exclude|only|include` on the list. The database
  stamps who archived a lead and when (needs the new migration)
- CSV import API: `POST /businesses/{id}/leads/import` takes a CSV file as the request body
  (`Content-Type: text/csv`, UTF-8, up to 1 MiB and 1000 leads; comma, semicolon or tab separated).
  Columns are found by header name (`name`, `email`, `phone`, `company`, `message` and common
  spellings such as "Full name" or "E-mail"); others are ignored and listed. Each row is checked
  with the public form's rules, and the answer lists every bad row by spreadsheet row number and
  field, without repeating what was in the file. By default nothing is saved if any row is bad
  (`on_error=skip` saves the good rows); `dry_run=true` only checks. People already in the
  business (same email or phone) are saved and linked as repeats. Any member can import; the
  database function that saves the rows checks membership itself (needs the new migration). There is
  no import screen yet
- Tests for all of the above; no keys or accounts needed

## Planned features
- Member management screens (roles and removal are API only today)
- CSV import screen with column mapping and preview, and CSV export; phone-number search; paging through older notes; permanent deletion of a lead
- Faster search for very large businesses (today it scans one business's rows)
- Dragging cards between columns, and paging through a capped column (today the table shows every lead)
- AI lead scoring with plain-language reasons
- Drafted follow-ups that a person approves before sending
- Reminders and analytics

## Setup
Needs Python 3.11+ and Node 22.12+.

API (http://localhost:8000, interactive docs at `/docs`):

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e '.[dev]'
uvicorn app.main:app --reload
```

Web app (http://localhost:3000), in a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

The web app needs `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in
`frontend/.env.local` (Supabase project settings, API page) for sign-in; without them the sign-in pages
say so. The defaults otherwise work without configuration, except API sign-in checks: set `LEADFLOW_SUPABASE_JWT_SECRET`
(or `LEADFLOW_SUPABASE_JWKS_URL`) and `LEADFLOW_DATABASE_URL` in `backend/.env` from your own
Supabase project, otherwise protected routes answer 503. To change settings, copy `backend/.env.example` to
`backend/.env` and `frontend/.env.example` to `frontend/.env.local`.

To try sign-up through to your dashboard, apply the database schema (below), set both the API and web
settings above, and run both servers. Then open http://localhost:3000/sign-up.

To try an invite, press **Invite** next to your business on the dashboard and enter a second email
address. Sign up with that address in another browser, open http://localhost:3000/invite and paste
the code. Leave email confirmation switched on in Supabase, so people can only use addresses they own.

To try the capture form, press **Form** next to your business, switch the form on and save. Then,
with your own key in place of `<key>`:

```bash
curl http://localhost:8000/public/forms/<key>
```

It answers with the business name and heading. After you create a new key, the old one answers 404.

To try the hosted page, open the link shown on the Form screen (or
`http://localhost:3000/f/<key>`) in a private window. The page talks to the API from the visitor's
browser, so `NEXT_PUBLIC_LEADFLOW_API_URL` in `frontend/.env.local` must be an address the visitor can
reach. Public capture routes accept any website, so `LEADFLOW_CORS_ORIGINS` is not needed for the form.

To try the embed, open the Form screen, copy the script snippet into a plain `.html` file and serve it
from any other address (`python3 -m http.server 8080`). The form appears and resizes itself. The API
address in `frontend/.env.local` must be reachable from the browser.

To submit a lead as a visitor (no sign-in):

```bash
curl -X POST http://localhost:8000/public/forms/<key>/leads \
  -H 'Content-Type: application/json' \
  -d '{"name": "Sam Rivera", "email": "sam@example.com", "message": "Need a quote"}'
```

It answers `201 {"received": true}`. Fields: `name` (required), `email`, `phone`, `company`, `message`;
at least one of email or phone is needed. Unknown fields are refused. You can read them with the lead list API below
or `select * from leads` in your database.

To try consent, type a statement into **Consent statement** on the Form screen and save.
`GET /public/forms/<key>` then includes `"consent": {"text": "...", "version": 2}`, and a submission
needs that number as `"consent_version": 2`. Without it the answer is 422 `consent_required`; with the
number of older wording it is 409 `consent_changed`.

To list the leads you have captured (use a sign-in token from your Supabase session):

```bash
curl -H "Authorization: Bearer $TOKEN" \
  'http://localhost:8000/businesses/<business-id>/leads?sort=name&order=asc&page_size=10'
```

It answers `{"items": [...], "page": 1, "page_size": 10, "total": 42, "has_more": true}`. Someone who
is not a member of that business gets a 404.

To move a lead and read its history (the lead id comes from the list above):

```bash
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"stage": "contacted"}' \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>/stage
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>/stage-history
```

The first answers with the updated lead; the second with a list such as
`[{"from_stage": "new", "to_stage": "contacted", "changed_by": "<user id>", ...}]`. An unknown stage
is a 422, and a lead that is not in that business is a 404. Apply the new migration first.

To check a CSV file without saving it, then import it (`leads.csv` needs a `name` column and an
`email` or `phone` column):

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: text/csv' \
  --data-binary @leads.csv \
  'http://localhost:8000/businesses/<business-id>/leads/import?dry_run=true'
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: text/csv' \
  --data-binary @leads.csv 'http://localhost:8000/businesses/<business-id>/leads/import'
```

The answer is a report such as `{"saved": true, "total_rows": 40, "valid_rows": 40, "imported": 40,
"duplicates": 2, "errors": [], ...}`. With a bad row it is `"saved": false` and `errors` holds items like
`{"row": 7, "field": "email", "message": "Not a valid email address."}` (row 1 is the header). Add
`on_error=skip` to save the good rows anyway. A file that cannot be read at all (not UTF-8, no `name`
column, unclosed quote, over 1000 rows) is a 422 with a code. Apply the new migration first.

To filter the list (any combination; repeat `stage` or `source` for "either"):

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8000/businesses/<business-id>/leads?stage=new&stage=contacted&source=form&created_from=2026-12-01&created_to=2026-12-31"
```

`total` counts the leads that pass every filter. Dates are UTC days and both ends are included. No
migration is needed.

To read one lead:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>
```

It answers with the lead (the same shape as a list item) or a 404. No migration is needed.

To see the board, open **Board** in the navigation for your business, or call the API:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  'http://localhost:8000/businesses/<business-id>/leads/board?per_stage=5'
```

It answers `{"columns": [{"stage": "new", "total": 12, "items": [...], "has_more": true}, ...]}` with
all six stages in pipeline order, even empty ones. Choose a stage on a card and press **Move**; the
card jumps to its new column. No migration is needed for the board.

To try notes (the lead id comes from the lead list):

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"body": "Asked for a quote by Friday"}' \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>/notes
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>/notes
```

The first answers 201 with the note (`id`, `author_id`, `body`, `created_at`, `updated_at`); the second
answers `{"items": [...], "total": 1, "has_more": false}`. Editing someone else's note is a 403. Apply
`supabase/migrations/20261229000000_lead_notes.sql` first (`scripts/test-db.sh` does this itself).

To edit, archive and restore a lead (apply `supabase/migrations/20261231000000_lead_archive.sql` first):

```bash
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"company": "Rivera Ltd", "phone": null}' \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>
curl -X POST -H "Authorization: Bearer $TOKEN" \
  http://localhost:8000/businesses/<business-id>/leads/<lead-id>/archive
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8000/businesses/<business-id>/leads?archived=only"
```

Each answers with the lead (which now has `updated_at` and `archived_at`). Send only the fields to
change; `null` clears an optional one. Editing an archived lead is a 409 `lead_archived`; removing both
email and phone is a 422.

To try duplicate detection, submit a lead, then another with the same email and a different message.
`select name, message, duplicate_of from leads` shows the second pointing at the first.

`website` is a honeypot: send `"website": "anything"` and you still get a 201, but no lead is stored.
One address can submit 10 times in 10 minutes and make 120 public requests a minute, after which it
gets a 429; the limits are settings in `backend/.env.example`. If you run the API behind a proxy,
start uvicorn with `--proxy-headers --forwarded-allow-ips <proxy address>`, or every visitor will
share the proxy's limit.

## Database
The schema is in `supabase/migrations/`. The business routes use it through `LEADFLOW_DATABASE_URL`. To use it in your own Supabase
project, run `supabase link` then `supabase db push`, or paste the files into the SQL editor in order.
When you pull new code, apply any new migrations before running the API against that database.
It has been tested on plain Postgres 16 with a stand-in for Supabase auth, not on a hosted project.

## Tests
```bash
cd backend && pytest && ruff check . && mypy app tests
cd frontend && npm test && npm run typecheck && npm run build
```

`pytest` skips the database tests unless a database is configured. To run them too, install the
Postgres server (not just the client), activate the backend virtualenv and run:

```bash
scripts/test-db.sh
```

It starts a temporary Postgres, runs every backend test and removes it. Linux and macOS only.

Design notes are in [docs/design.md](docs/design.md); the day-by-day plan is in [ROADMAP.md](ROADMAP.md).

## Stack
FastAPI, Next.js, shadcn/ui, Supabase, Groq

## Roadmap
1. Weeks 1-2: accounts and lead capture
2. Weeks 3-4: pipeline dashboard
3. Weeks 5-6: scoring and follow-ups
4. Weeks 7-8: reminders, analytics, deployment

Built with AI assistance (Claude).
