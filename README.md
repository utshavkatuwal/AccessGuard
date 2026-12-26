# AccessGuard

Discover endpoints. Test permissions. Secure applications.

AccessGuard is a web application security testing platform designed to discover
API endpoints and identify Broken Access Control vulnerabilities (IDOR/BOLA,
horizontal and vertical privilege escalation).

## Current status — Phase 5 (reporting & intelligence)

This build ships a real FastAPI + PostgreSQL backend and a React frontend wired
to it:

- **Accounts and sessions** — registration, sign-in, sign-out, server-managed
  sessions in an HttpOnly cookie, Argon2id password hashing, rate-limited auth
  endpoints.
- **Persisted workspace** — projects, authorized targets (configuration only),
  test identities, and per-project roles live in PostgreSQL and survive reloads
  and sign-outs.
- **Endpoint discovery** — import an OpenAPI 3.0/3.1 or Swagger 2.0
  specification (JSON or YAML, upload or paste) and get a project-scoped,
  server-paginated endpoint inventory: validate → preview → confirm →
  new/updated/unchanged summary, then search, filter, sort, and inspect every
  operation. Discovery is **parse-only**: no request is ever sent to a
  described target, no external `$ref` is fetched, and uploaded content is
  never executed.
- **Authorization assessment (BOLA/IDOR, escalation, missing auth)** — declare
  resource ownership and expected authorization rules, store target-app
  credentials encrypted (Fernet, write-only), and run an assessment from Test
  Configuration. A separate **worker** process executes the cases with
  mandatory scope enforcement on every outbound request; findings are recorded
  only with evidence beyond a status code (resource-identity match, sensitive
  fields, verified state change, ≥90% similarity to the owner control).
  Severity is set only on confirmed findings — write-impacting violations are
  `critical`, read-impacting are `high` — and every triage change is audited.
- **Honest UI** — no mock auth, no seeded demo records, distinct loading /
  empty / error / unauthorized states, and a meaningful error when the backend
  is unreachable. Test Runs and Findings show real backend data.
- **Reports (Phase 5)** — generate a full assessment, vulnerability,
  executive-summary, remediation, or test-run report as **PDF, HTML, and
  JSON** from an immutable, redacted snapshot of persisted records. Downloads
  go through an authenticated, owner-scoped endpoint (never a public
  directory); passwords, tokens, cookies, and secrets are redacted before
  anything is written to disk.
- **Remediation workflow (Phase 5)** — audited status lifecycle
  (open → confirmed → in remediation → resolved, plus accepted risk / false
  positive), assignment to the project owner, workflow notes, history with
  previous/new status, and justified severity overrides that never rewrite
  the engine's original rating.
- **Correlation & retesting (Phase 5)** — duplicate candidates are *suggested*
  for human review (never auto-merged), and retests reuse the Phase 4 engine
  as a scoped run, computing `fixed / still_present / inconclusive / regressed`
  from persisted facts.
- **Analytics & comparison (Phase 5)** — dashboard metrics and an assessment
  comparison (new / resolved / persistent / reappearing / severity changes /
  coverage) computed from real rows, with honest empty states and explicit
  limitations when run configurations differ.

**Not in this build (later phases):** crawling, internet scanning, brute
force/spraying, exploit chaining, destructive or DoS methods, automated
exploitation, AI-generated conclusions, and public report sharing. See
`ARCHITECTURE.md` for the system design, the Phase 3 import pipeline, the
Phase 4 assessment engine, and the Phase 5 reporting architecture.

## Technology stack

- **Frontend:** React + TypeScript + Vite + Tailwind (no other framework)
- **Backend:** Python 3.12+, FastAPI, Uvicorn, SQLAlchemy 2.x, Alembic,
  Pydantic v2, psycopg 3, argon2-cffi, Pytest, HTTPX
- **Database:** PostgreSQL (user-space cluster via the `pgserver` wheel — no
  system packages, no sudo, no Docker)
- **Testing:** Vitest (unit), Playwright (e2e + accessibility)

## Prerequisites

- Node.js 24+
- [`uv`](https://docs.astral.sh/uv/) (manages the Python venv)
- Nothing else — PostgreSQL binaries ship with the Python dependency

## Setup

```bash
# 1. Frontend dependencies + API path
npm install
cp .env.example .env            # VITE_API_BASE_URL=/api/v1 (relative — see below)

# 2. Backend dependencies + user-space database (one-time)
cd backend
uv sync
uv run scripts/dev_db.py init   # creates the cluster, accessguard DB, backend/.env
uv run alembic upgrade head     # applies the initial schema
cd ..
```

`backend/.env` holds the generated database password and is gitignored. Never
commit real secrets.

## Running (two terminals)

```bash
# Terminal 1 — API on http://127.0.0.1:8000 (health at /health, docs at /docs)
cd backend
uv run scripts/dev_db.py ensure  # starts the database if it is not running
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — frontend on http://localhost:5173
npm run dev
```

Open <http://localhost:5173>, create an account, and sign in.

### Why the frontend proxies `/api`

`VITE_API_BASE_URL` is a **relative** path (`/api/v1`). The Vite dev server
forwards `/api` and `/health` to FastAPI (`VITE_PROXY_TARGET`, default
`http://127.0.0.1:8000`), so the browser only ever talks to its own origin.

This is what keeps you signed in. The session cookie is `SameSite=Lax`, and a
browser will not store or send that cookie across **sites** — so if the page
is opened as `http://localhost:5173` while the API is configured as
`http://127.0.0.1:8000`, the two are cross-site, the cookie is silently
dropped, and every workspace request comes back `401 session_expired`. Login
still *looks* successful (the response body is fine), which is why the symptom
was a confusing, recurring "Session expired" plate rather than a clean sign-out.

With the proxy, `localhost` vs `127.0.0.1` no longer matters: requests are
same-origin by construction. To point the proxy somewhere else (for example the
e2e backend on `:8001`):

```bash
VITE_PROXY_TARGET=http://127.0.0.1:8001 npm run dev
```

Do **not** replace the relative path with an absolute `http://<host>:<port>`
URL — that re-creates the cross-site boundary above.

### Database lifecycle

```bash
cd backend
uv run scripts/dev_db.py status   # is the server running?
uv run scripts/dev_db.py start    # start it
uv run scripts/dev_db.py stop     # stop it
uv run scripts/dev_db.py ensure   # idempotent start (for scripts/tests)
```

The cluster lives in `~/.local/share/accessguard-pg` and listens on
`127.0.0.1:5432` with SCRAM authentication.

### Migrations

```bash
cd backend
uv run alembic upgrade head       # apply
uv run alembic downgrade base     # roll back
```

## Docker Compose (full stack)

One command builds and runs everything — React, FastAPI, PostgreSQL, the
assessment **worker**, and the deliberately vulnerable `vulnapi` fixture —
with no dependency on anything installed on the host except Docker:

```bash
cp .env.example .env        # once: sets POSTGRES_PASSWORD, Fernet key, ports
docker compose up --build
```

> Phase 4 requires `CREDENTIALS_ENCRYPTION_KEY` (a Fernet key) in `.env` —
> compose refuses to start the backend/worker without it. Generate one with
> `python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`.
> `LOCAL_TARGET_ALLOWLIST=vulnapi:9000` exempts only the bundled fixture from
> private-IP rejection; it is not a general private-network switch.

Open <http://localhost:3000>. The API is also reachable on
<http://127.0.0.1:8000> (loopback only), with docs at `/docs`.

```
Browser ──► nginx (frontend:3000) ──/api──► FastAPI (backend) ──► PostgreSQL (db)
                 │                              │
                 └── serves the built SPA       └── enqueues runs
                         │                             │
Worker (python -m app.bac.worker) ◄── test_runs ───────┘
        └── scope-checked probes ──► vulnapi (fixture, http://vulnapi:9000)
```

**The frontend proxies `/api` here too.** The built app calls `/api/v1/…`
relative to its own origin, and `nginx.conf` forwards those to
`http://backend:8000`. The browser therefore never crosses a site boundary and
the `SameSite=Lax` session cookie always travels — the same reason the Vite
dev proxy exists (see above). The backend hostname is the compose service name
`db` / `backend`, never `localhost`, so containers reach each other by name.

PostgreSQL publishes **no host port**; it is reachable only on the internal
`accessguard_internal` network. All secrets come from `.env` (gitignored) —
`.env.example` is the only tracked copy.

### Day-to-day commands

```bash
docker compose up --build            # build + start everything (detached: add -d)
docker compose up -d                 # start the existing images
docker compose down                  # stop and remove containers (KEEPS data)
docker compose ps                    # status + health of all services
docker compose logs -f               # follow all logs
docker compose logs -f backend       # follow one service
docker compose restart backend       # restart a single service
docker compose restart               # restart everything
docker compose build --no-cache      # rebuild images from scratch
docker compose up -d --build         # rebuild what changed, then start
```

> **Never use `docker compose down -v` as routine cleanup.** The `-v` flag
> deletes the `accessguard_pgdata` volume and with it every account, project,
> and session. Use plain `docker compose down`; use `-v` only when you
> deliberately intend to destroy the database.

Generated report artifacts (Phase 5 PDF/HTML/JSON) are written by the backend
into the `reportdata` volume mounted at `/app/data` — a named volume, never a
public directory, and never committed. Downloads always go through the
authenticated `GET …/reports/{id}/download` endpoint.

### Database, migrations, and shell

```bash
# Migrations run automatically on backend startup (alembic upgrade head).
# They are additive-only: never a drop, reset, or recreate.

docker compose exec backend alembic upgrade head    # apply migrations manually
docker compose exec backend alembic current         # which revision is applied?
docker compose exec backend alembic history         # list available revisions

docker compose exec db psql -U accessguard -d accessguard   # psql prompt
docker compose exec db psql -U accessguard -d accessguard \
  -c "select username from users;"                          # one-off query

docker compose exec backend sh        # shell in the backend container
docker compose exec frontend sh       # shell in the frontend container
```

### Health checks

```bash
docker compose ps                                   # STATUS column shows healthy
curl http://localhost:3000/health                   # through the nginx proxy
curl http://127.0.0.1:8000/health                   # direct to FastAPI
curl -s http://localhost:3000/api/v1/auth/me        # 401 when signed out (expected)
```

### Tests

Tests run on the host (they need no containers) and use their own databases,
never the Docker volume:

```bash
npm test                                             # frontend — 48 tests
cd backend && uv run pytest                          # backend  — 249 tests
npm run test:e2e                                     # e2e      —  3 tests
npm run lint && npm run typecheck                    # lint + types

# Full-stack acceptance against the running Docker compose stack
# (register → import → identities → credentials → ownership/rules → run →
#  findings → audited lifecycle → retest → report generate/download/preview →
#  dashboard metrics → assessment comparison; uses the bundled vulnapi
#  fixture — 35 checks):
node scripts/browser-acceptance.mjs
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_DB` | `accessguard` | Database role and name |
| `POSTGRES_PASSWORD` | — (required) | Database password; compose refuses to start without it |
| `FRONTEND_PORT` | `3000` | Host port for the UI |
| `ALLOWED_ORIGINS` | `http://localhost:3000,…` | CORS + CSRF Origin allowlist (must include the UI origin) |
| `COOKIE_SECURE` | `false` | Force `Secure` cookies (auto-on under HTTPS) |
| `SESSION_TTL_DAYS` | `7` | Session lifetime |
| `VITE_API_BASE_URL` | `/api/v1` | Build-time API path — must stay **relative** |
| `CREDENTIALS_ENCRYPTION_KEY` | — (required) | Fernet key for target-app credentials; gitignored `.env`, no plaintext fallback |
| `LOCAL_TARGET_ALLOWLIST` | `vulnapi:9000` | Exact `host:port` exempted from private-IP rejection — only for the bundled fixture |
| `REPORT_STORAGE_DIR` | `data/reports` | Where report artifacts are written (compose: the `reportdata` volume) |
| `REPORT_MAX_FINDINGS` / `REPORT_MAX_RUNS` | `500` / `25` | Size caps enforced while building a report snapshot |

---

## Tests

```bash
# Backend — 249 tests on an isolated accessguard_test database
cd backend && uv run pytest

# Frontend — 48 unit tests (service layer mocked, no fabricated fixtures)
npm test

# End-to-end — 3 tests; starts Vite (:4173) + API (:8001) against accessguard_e2e
npm run test:e2e

# Lint / typecheck / production build
npm run lint
npm run typecheck
npm run build

# Accessibility + focus + reduced-motion sweep (needs `npm run dev` running)
BASE=http://localhost:5173 node .axe-check.mjs
```

The e2e suite registers its own fresh account per run, creates its records, and
asserts they survive a reload — it never depends on pre-seeded data.

## API

Base path `/api/v1`. Errors use a single shape:

```json
{ "error": { "code": "validation_error", "message": "…", "details": [] } }
```

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Projects | `GET/POST /projects`, `GET/PATCH/DELETE /projects/{id}` |
| Targets | `GET/POST /projects/{id}/targets`, `PUT /projects/{id}/target`, `PATCH/DELETE /targets/{id}` |
| Identities | `GET/POST /projects/{id}/test-identities`, `PATCH/DELETE /test-identities/{id}` |
| Roles | `GET /roles`, `POST /projects/{id}/roles`, `PATCH/DELETE /roles/{id}` |
| Endpoints | `GET/POST /projects/{id}/endpoints`, `GET/PATCH/DELETE /endpoints/{id}`, `GET /endpoints/summary` |
| Specifications | `POST /projects/{id}/specifications/validate`, `POST /projects/{id}/specifications` (upload), `POST /projects/{id}/specifications/text`, `GET /projects/{id}/specifications`, `GET/DELETE /specifications/{id}` |
| Credentials | `GET/PUT/DELETE /test-identities/{id}/credential` (write-only — the value is never returned) |
| Ownership | `GET/POST /projects/{id}/resource-ownership`, `PATCH/DELETE /resource-ownership/{id}` |
| Policies | `GET/POST /projects/{id}/authorization-policies`, `PATCH/DELETE /authorization-policies/{id}`, `POST /authorization-policies/{id}/rules`, `DELETE /authorization-policy-rules/{id}` |
| Test runs | `POST /projects/{id}/test-runs` (enqueue), `GET /test-runs`, `GET /test-runs/{id}`, `POST /test-runs/{id}/cancel` |
| Findings | `GET /findings` (paged), `GET/PATCH /findings/{id}`, `POST /findings/{id}/status`, `/assignment`, `/severity-override`, `/notes`, `GET /findings/{id}/history`, `POST /findings/{id}/retest`, `GET /findings/{id}/retests`, `GET /findings/correlations`, `POST /findings/correlations/decision` |
| Reports | `GET/POST /projects/{id}/reports`, `GET /projects/{id}/reports/{rid}` (snapshot preview), `GET /projects/{id}/reports/{rid}/download?format=pdf\|html\|json` |
| Analytics | `GET /projects/{id}/analytics/summary`, `/trends`, `/comparison?runA=&runB=` |

Sessions are HttpOnly cookies (`accessguard_session`), CSRF uses a double-submit
token plus Origin checks (`accessguard_csrf`), and every request is
ownership-checked — records you do not own return `404`, never `403`.

The endpoint inventory is paginated and filtered server-side
(`q`, `method`, `category`, `tag`, `auth`, `source`, `sort`, `order`, `page`,
`pageSize`) — the browser never receives the full list. Importing a
specification is a two-step flow: `validate` returns a persist-free preview
(title, version, path/operation counts, methods, tags, auth schemes, warnings),
and only a confirmed import writes the specification and its endpoints in one
transaction, reporting exact `new / updated / unchanged / skipped` counts.
Endpoints absent from a newer specification are never deleted.

## Project layout

```
backend/            FastAPI app (app/core, app/api/v1, app/bac, app/reporting,
                    app/models, app/schemas, app/repositories, app/services,
                    app/middleware), alembic, tests
src/                React app (pages, components, contexts, services, config)
e2e/                Playwright specs
scripts/            browser-acceptance.mjs — Docker-stack acceptance run
vulnapi/            deliberately vulnerable fixture API for local assessments
ARCHITECTURE.md     System design, data model, auth flow, Phase 4 engine,
                    Phase 5 reporting architecture
```

## Planned features

- Additional test-case coverage as new declared policies are added
- Role and permission analysis views
- HTTP request and response inspection surfaces beyond finding evidence
- Automated and manual security testing workflows
### Verify your environment

Check that the required tools are installed before setting up AccessGuard:

```bash
node --version
npm --version
python3 --version
uv --version
