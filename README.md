# LeadFlow

Lead capture, scoring and follow-up for small businesses, so enquiries don't go cold.

**Status:** early development. The project skeleton, database schema and API sign-in checks exist; the API and
web app do not use the database yet, so there are no lead features to use.

## What works
- FastAPI service with `GET /health`, a consistent JSON error shape, request IDs and strict CORS
- API verifies Supabase sign-in tokens (`GET /me` returns the signed-in user); expired, forged,
  unsigned or wrong-audience tokens are rejected with 401
- Next.js page (shadcn/ui) that shows whether the API is reachable
- Database schema for businesses, memberships and leads, with row-level security keeping each
  business's data separate
- Tests for all of the above; no keys or accounts needed

## Planned features
- Business accounts and a lead capture form and API
- Pipeline dashboard with search, notes and CSV import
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

The defaults work without configuration, except sign-in checks: set `LEADFLOW_SUPABASE_JWT_SECRET`
(or `LEADFLOW_SUPABASE_JWKS_URL`) in `backend/.env` from your own Supabase project, otherwise
protected routes answer 503. To change settings, copy `backend/.env.example` to
`backend/.env` and `frontend/.env.example` to `frontend/.env.local`.

## Database
The schema is in `supabase/migrations/`. Nothing needs it to run yet. To use it in your own Supabase
project, run `supabase link` then `supabase db push`, or paste the files into the SQL editor in order.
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
