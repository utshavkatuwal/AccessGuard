# AccessGuard — System Architecture

This document describes the AccessGuard system as built through Phase 3: a React
frontend, a FastAPI backend, and a local PostgreSQL database. It explains how
components interact, where responsibilities belong, and how data moves through
the system.

Phases 2 and 3 deliver the application foundation: real accounts, server-managed
sessions, persisted projects, targets, test identities, and roles, plus the
**endpoint discovery engine** — API specification import (OpenAPI 3.0/3.1,
Swagger 2.0), parse-only validation, and a server-paginated, project-scoped
endpoint inventory. Scanning and authorization testing arrive in later phases —
the extension points are documented in
[Future Scanner Architecture](#8-future-scanner-architecture).

---

## 1. System Overview

```mermaid
flowchart LR
    subgraph Browser["Browser — React + TypeScript + Vite"]
        P["Pages / Layouts / Components<br/>(presentation only)"]
        C["Contexts<br/>AuthContext · WorkspaceContext"]
        S["Typed service layer<br/>auth · projects · targets · identities · roles<br/>endpoints · specifications"]
        A["config/api.ts<br/>base URL · credentials · CSRF · ApiError"]
        P --> C --> S --> A
    end

    subgraph API["FastAPI — backend/app"]
        R["api/v1 routers<br/>(thin: validate → service)"]
        D["Dependencies<br/>session auth · rate limit"]
        V["Pydantic schemas<br/>(request/response contracts)"]
        SVC["Service layer<br/>(business rules · audit)"]
        REP["Repository layer<br/>(all SQL lives here)"]
        MW["Middleware<br/>CSRF · security headers · CORS"]
        R --> D --> V --> SVC --> REP
        MW --> R
    end

    subgraph DB["PostgreSQL (local, user-space)"]
        T[("users · sessions · projects<br/>targets · test_identities · roles<br/>api_specifications · endpoints<br/>audit_events")]
    end

    A -->|"fetch, credentials:include<br/>X-CSRF-Token"| MW
    R --> SVC --> REP --> ORM["SQLAlchemy 2.x"] --> T
    T --> V --> JSON["JSON response"]
    JSON --> A
```

### Component responsibilities

| Component | Owns | Must not contain |
|---|---|---|
| Presentation components | Rendering, local UI state, form wiring (react-hook-form + zod) | URLs, `fetch`, auth logic |
| Contexts | Session bootstrap, workspace data façade, loading/error state | SQL, business rules |
| Frontend `services/*` | Typed request/response calls, payload shaping | DOM access, JSX |
| `config/api.ts` | Base URL, `credentials: 'include'`, CSRF header injection, `ApiError` parsing | Endpoint-specific logic |
| API routers | HTTP concerns: status codes, validation wiring, dependency injection | Business logic, SQL |
| Backend `services/` | Business rules, ownership enforcement, audit emission, transactions | FastAPI request/response objects |
| `repositories/` | All SQLAlchemy queries, always scoped by owner ids | HTTP, Pydantic |
| `middleware/` | CSRF, security headers, CORS | Business rules |
| Models + Alembic | Schema, constraints, migrations | Business logic |

### Directory structure

```
AccessGuard/
├── ARCHITECTURE.md            ← this document
├── README.md                  ← local development quickstart
├── index.html · vite.config.ts · playwright.config.ts · package.json
├── src/                       ← frontend (React + TS)
│   ├── App.tsx                ← route table (auth routes, legal routes, app shell)
│   ├── config/
│   │   ├── api.ts             ← centralized API configuration + apiFetch + ApiError
│   │   └── navigation.ts      ← sidebar navigation model
│   ├── services/              ← typed API services (auth, projects, targets,
│   │                            identities, roles, endpoints, specifications)
│   │                            — the only fetch call sites
│   ├── contexts/              ← AuthContext (session), WorkspaceContext (data façade)
│   ├── pages/ · components/   ← presentation (titanium design system),
│   │                            incl. SpecImportDialog (import wizard)
│   ├── types.ts               ← shared entity contracts
│   └── test/                  ← vitest component/integration tests
├── e2e/                       ← Playwright end-to-end tests (real backend + DB)
└── backend/
    ├── pyproject.toml · alembic.ini · .env.example
    ├── scripts/dev_db.py      ← user-space PostgreSQL lifecycle (init/start/stop/ensure)
    ├── alembic/versions/      ← schema migrations (never create_all in prod paths)
    ├── tests/                 ← pytest (separate accessguard_test database)
    └── app/
        ├── main.py            ← app factory: middleware, CORS, routers, error handlers
        ├── core/              ← config (pydantic-settings) · database · security ·
        │                        dependencies · errors · openapi_parser (parse-only)
        ├── api/v1/            ← router.py + endpoints/ (auth, projects, targets,
        │                        test_identities, roles, audit, inventory,
        │                        specifications)
        ├── models/            ← SQLAlchemy 2.x mapped classes
        ├── schemas/           ← Pydantic v2 request/response contracts
        ├── services/          ← business logic per domain (incl. spec import
        │                        pipeline + endpoint service)
        ├── repositories/      ← data access per domain (endpoint_repo, spec_repo)
        └── middleware/        ← csrf.py, security_headers.py
```

---

## 2. Backend Request Lifecycle

Every API request follows the same path:

```
Client request
 → CORS / security-header / CSRF middleware
 → FastAPI router (api/v1)
 → Auth dependency (cookie → hashed token → session + user)      [401 if invalid]
 → Route-specific dependency (rate limit on auth routes)         [429 if exceeded]
 → Pydantic request validation                                   [400/422 structured]
 → Service layer (business rules + ownership enforcement + audit write)
 → Repository (SQL, always scoped by owner ids)
 → PostgreSQL
 → Pydantic response schema (never raw ORM objects)
 → JSON response
```

Rules:

- **Route handlers stay thin.** A handler validates through its schema, calls one
  service function, and returns a response schema. No business logic, no SQL.
- **Repositories own all SQL.** Every query for projects, targets, identities, and
  roles is filtered by the session user's id (directly or through
  `project.owner_id`), so authorization is enforced at the data-access layer.
- **Uniform error contract:**

  ```json
  { "error": { "code": "validation_error", "message": "…", "details": [ … ] } }
  ```

  | Status | Meaning |
  |---|---|
  | 400 | Validation failure (`details` carries field errors) |
  | 401 | Missing/expired/revoked session |
  | 403 | CSRF failure or forbidden action |
  | 404 | Not found **or not owned** (existence is never leaked — built-in IDOR protection) |
  | 409 | Conflict (duplicate username/email, role still referenced) |
  | 429 | Rate limit exceeded |
  | 500 | Generic message only; details logged server-side |

---

## 3. Database Design and Relationships

```mermaid
erDiagram
    users ||--o{ sessions : "owns (multiple sessions)"
    users ||--o{ projects : "owns"
    users ||--o{ audit_events : "actor (SET NULL on delete)"
    projects ||--o{ targets : "contains"
    projects ||--o{ test_identities : "contains"
    projects ||--o{ roles : "defines target-app roles"
    projects ||--o{ api_specifications : "imports specs"
    projects ||--o{ endpoints : "contains inventory"
    api_specifications ||--o{ endpoints : "discovered from (SET NULL)"
    roles ||--o{ test_identities : "assigned (RESTRICT on delete)"

    users {
        uuid id PK
        varchar username UK
        varchar email UK "normalized lowercase"
        varchar password_hash "argon2id"
        varchar account_status "active | disabled"
        timestamptz created_at
        timestamptz updated_at
        timestamptz last_login_at
    }
    sessions {
        uuid id PK
        uuid user_id FK
        varchar token_hash UK "sha256 of raw token — never the raw token"
        timestamptz created_at
        timestamptz expires_at
        timestamptz revoked_at "null = live"
        timestamptz last_used_at
    }
    projects {
        uuid id PK
        uuid owner_id FK
        varchar name
        varchar description
        varchar target_url "nullable headline URL"
        varchar environment "Development | Staging | Sandbox"
        varchar scope_summary
        timestamptz created_at
        timestamptz updated_at
    }
    targets {
        uuid id PK
        uuid project_id FK "CASCADE"
        varchar target_name
        varchar base_url
        varchar description
        varchar target_scope "Strict Host | Path Prefix | Explicit Allowlist"
        text allowed_paths
        text excluded_paths
        timestamptz created_at
        timestamptz updated_at
    }
    test_identities {
        uuid id PK
        uuid project_id FK "CASCADE"
        varchar display_name
        varchar email "identifier only"
        varchar external_id "subject identifier"
        uuid role_id FK "RESTRICT"
        varchar auth_header_type "type only — never a secret"
        text notes
        jsonb ownership_metadata "nullable, future use"
        timestamptz created_at
        timestamptz updated_at
    }
    roles {
        uuid id PK
        uuid project_id FK "CASCADE"
        varchar name "unique per project"
        varchar privilege_level "Low | Standard | Elevated | Admin"
        varchar description
        varchar permissions_summary
        timestamptz created_at
        timestamptz updated_at
    }
    api_specifications {
        uuid id PK
        uuid project_id FK "CASCADE"
        varchar original_filename "sanitized — never written to disk"
        varchar spec_version "3.1.0 | 2.0 | …"
        varchar spec_format "openapi | swagger"
        varchar spec_title
        varchar import_status "imported"
        varchar content_hash "sha256 of normalized text — repeat-import marker, not unique"
        text raw_content "original spec text, ≤ 2 MiB, audit only"
        integer operation_count
        timestamptz imported_at
        uuid created_by FK "SET NULL"
    }
    endpoints {
        uuid id PK
        uuid project_id FK "CASCADE"
        uuid specification_id FK "SET NULL — spec deletion keeps endpoints"
        varchar method "GET · POST · … (unique with project_id + path)"
        varchar path
        varchar operation_id "nullable"
        varchar summary
        text description
        varchar category "transparent label, never a vuln claim"
        jsonb tags
        jsonb security "{required[], optional[], inherited}"
        jsonb parameters
        jsonb request_body "nullable"
        jsonb responses
        boolean deprecated
        varchar discovery_source "openapi_import | manual"
        timestamptz created_at
        timestamptz updated_at
    }
    audit_events {
        bigint id PK
        uuid user_id FK "SET NULL"
        varchar action "register · login · logout · project.create · …"
        varchar entity_type
        uuid entity_id
        jsonb metadata "no secrets, tokens, or passwords"
        timestamptz created_at
    }
```

### Ownership rules

- One platform user owns many **projects**; one project contains many **targets**,
  **test identities**, **target-application roles**, **API specifications**, and
  **endpoints**.
- One user owns many **sessions** (concurrent devices).
- Important actions append **audit events** (registration, login, logout, project
  create/update/delete, target configuration changes, identity/role changes,
  specification imports).
- Every query is owner-scoped in the repository layer. Another user's resource
  returns **404**, never 403, so the API never confirms that an id exists.
- Deleting a project cascades its targets, identities, roles, specifications, and
  endpoints. Deleting a role still referenced by an identity returns **409**
  (RESTRICT). Deleting a *specification* keeps its endpoints
  (`specification_id → SET NULL`): the inventory is never silently reduced by
  cleaning up import history.
- `endpoints` is unique on `(project_id, method, path)` — GET and DELETE on the
  same path are distinct operations; a duplicate manual create returns **409**.

### Platform roles vs. target-application roles

These are deliberately separate concepts:

- **Platform authorization** (AccessGuard's own): `users.account_status` plus a valid
  session. Phase 2 has a single permission level — authenticated owner — so no RBAC
  tables exist yet; they are added only when AccessGuard itself gains finer roles.
- **Target-application roles** (`roles` table): the authorization vocabulary of the
  application *under assessment* (e.g. "Read-Only Auditor"). They are scoped per
  project and seeded from three standard templates when a project is created.
  They are reference data the user edits — not fabricated accounts. Test identities
  reference them; AccessGuard never uses them for its own authorization.

### Audit events

`audit_events` records who did what and when, with a JSON `metadata` payload.
Passwords, session tokens, CSRF tokens, and auth headers are never written.
Audit events are kept separate from future vulnerability findings.

---

## 4. Authentication Architecture

Server-managed sessions. The browser never stores a credential decision — the
HttpOnly cookie is the only session truth.

```mermaid
sequenceDiagram
    participant B as Browser (React)
    participant API as FastAPI
    participant DB as PostgreSQL

    Note over B,API: Registration
    B->>API: POST /api/v1/auth/register {username,email,password}
    API->>API: validate · Argon2id hash
    API->>DB: INSERT users
    API-->>B: 201 {user} (no session issued)

    Note over B,API: Login
    B->>API: POST /api/v1/auth/login {username,password} (+ rate limit 5/min)
    API->>DB: SELECT user
    API->>API: verify Argon2id · generic failure if no match
    API->>API: raw token = token_urlsafe(32)
    API->>DB: INSERT sessions (sha256(raw token) only)
    API-->>B: 200 {user} + Set-Cookie accessguard_session (HttpOnly, SameSite=Lax)
                + Set-Cookie accessguard_csrf (readable by JS)

    Note over B,API: Session restoration (app boot)
    B->>API: GET /api/v1/auth/me (cookie attached automatically)
    API->>DB: hash cookie → SELECT session JOIN user (not revoked, not expired)
    API-->>B: 200 {user}  |  401 → redirect to /login

    Note over B,API: Authenticated request
    B->>API: POST /api/v1/projects (cookie + X-CSRF-Token header)
    API->>API: CSRF double-submit + Origin check
    API->>DB: owner-scoped write
    API-->>B: 201 {project}

    Note over B,API: Logout
    B->>API: POST /api/v1/auth/logout
    API->>DB: UPDATE sessions SET revoked_at = now()
    API-->>B: 204 + clear cookies
```

Mechanisms:

- **Password hashing** — Argon2id via `argon2-cffi` (m=64 MB, t=3, p=2). Hashes are
  never returned by any API.
- **Session tokens** — 32 random bytes (`secrets.token_urlsafe`). Only the SHA-256
  hash is stored, with a unique index. Raw tokens exist solely in the cookie.
- **Cookies** — `accessguard_session` (HttpOnly, SameSite=Lax, Path=/, Secure under
  HTTPS, 7-day expiry); `accessguard_csrf` (not HttpOnly — the frontend must read it,
  same flags). Local HTTP development runs without `Secure`; production defaults keep
  it on when TLS is detected.
- **CSRF** — double-submit: every state-changing request must carry an
  `X-CSRF-Token` header equal to the `accessguard_csrf` cookie (constant-time
  compare), and any `Origin`/`Referer` present must match an allowed origin.
  `SameSite=Lax` provides the second layer.
- **Expiration & revocation** — fixed 7-day `expires_at` at login (no silent
  sliding; no refresh endpoint needed). Logout sets `revoked_at`, which kills every
  copy of the token immediately. Expired/revoked sessions return 401 and the
  frontend redirects to `/login`.
- **Rate limiting** — in-memory sliding window: 5/min per IP+username for login,
  3/min per IP for registration. Generic messages; no user enumeration (unknown
  user and wrong password produce the identical response).
- **CORS** — explicit origin list (dev frontend origins only), credentials allowed,
  never `*`.
- **Security headers** — `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`, HSTS under HTTPS.

These are development-grade controls. Their presence does not by itself make the
deployment production-ready.

---

## 5. Frontend / Backend Communication

```
Component → Context (state) → Service (typed call) → config/api.ts (fetch) → FastAPI
```

- **`config/api.ts`** is the single place that knows the API path
  (`VITE_API_BASE_URL`, a **relative** `/api/v1`), attaches `credentials: 'include'`, injects the
  `X-CSRF-Token` header from the cookie, and converts responses into either typed
  data or an `ApiError { status, code, message }`. Network failures are distinguished
  from HTTP errors so the UI can say "backend unreachable" vs "request rejected".
  Because the path is relative, the dev server (and nginx in Docker) proxies
  `/api` to FastAPI and the browser stays same-origin — the `SameSite=Lax`
  session cookie is therefore always stored and sent.
- **Services** (`authService`, `projectsService`, `targetsService`,
  `identitiesService`, `rolesService`, `endpointsService`,
  `specificationsService`) define request and response types and map
  JSON to entity contracts. Presentation components never construct URLs or read
  cookies.
- **AuthContext** owns the session lifecycle: `status: checking | authenticated |
  anonymous`, bootstrapped once from `GET /auth/me`. The app shell waits in
  `checking` (no redirect flash), then either renders or redirects to `/login`.
- **WorkspaceContext** is the single data façade for the workspace: it loads
  projects, identities, and roles through the services and exposes explicit
  `loading | ready | error` states plus a retry action. Pages render skeletons,
  connection-error plates, or the Phase 1 empty states accordingly — never a
  silent fallback to local data. A rejected session (`401`) is not an error
  state: it clears the auth session so the route guard returns the user to
  sign-in. Only connectivity and server failures render a plate, and neither is
  ever labelled "session expired".
- **State distinction**: loading (in-flight), empty (zero records), validation
  (400 field errors, inline), server/network (error plate with retry), and
  unauthorized (401 → session-expired redirect) are all handled separately.

---

## 6. Endpoint Discovery Engine (Phase 3)

Endpoint discovery turns an API specification document into a persisted,
project-scoped inventory — **parse-only, never active**. No request is ever
sent to a described target, nothing is crawled or probed, and uploaded content
is never executed.

### Import flow

```mermaid
flowchart TD
    U["User: upload file or paste text<br/>(.json · .yaml · .yml, ≤ 2 MiB)"] --> G{"Guards<br/>extension · MIME · size ·<br/>sanitized filename · no path traversal"}
    G -->|"rejected"| R1["415 / 413 / 400<br/>nothing persisted"]
    G --> P["Parser (in memory only)<br/>OpenAPI 3.0/3.1 or Swagger 2.0<br/>yaml.safe_load · local $ref only ·<br/>anchor/depth/count limits"]
    P --> V{"Valid?"}
    V -->|"no"| R2["Preview with errors[]<br/>nothing persisted"]
    V -->|"yes"| PRE["PREVIEW (persist-free)<br/>title · version · paths · operations ·<br/>methods · tags · auth schemes ·<br/>warnings · skipped · duplicate hash"]
    PRE -->|"Back / Cancel"| X["Discard"]
    PRE -->|"Confirm"| TX["ONE TRANSACTION<br/>upsert api_specifications + diff<br/>against existing endpoints"]
    TX --> SUM["SUMMARY<br/>total · new · updated · unchanged ·<br/>skipped · warnings"]
    SUM --> INV["Inventory (server-paginated)<br/>search · filter · sort · detail drawer"]
```

### Semantics

- **Validate ≠ import.** `POST …/specifications/validate` parses and returns a
  `SpecPreview` without writing anything. Only `POST …/specifications` (multipart
  file) or `POST …/specifications/text` (pasted body) persists, inside a single
  transaction: either the specification and all its operations land, or nothing
  does.
- **Diff, never delete.** Each imported operation is matched to an existing row
  by `(project_id, method, path)` and classified as new / updated / unchanged /
  skipped. Endpoints that are *absent* from a newer specification are **never**
  removed — an import can only add or refresh. The `category` field is excluded
  from the diff, so a user's manual classification survives re-imports.
- **Idempotent re-import.** `content_hash` (sha256 of normalized text) flags a
  repeat import in the preview; re-importing an identical file reports
  `0 new, N unchanged`.
- **Classification is a label.** `category` is derived transparently from tags,
  operationId, and path segments (first match wins). It is a navigation aid,
  never a vulnerability claim.
- **Raw spec retention.** The original text (≤ 2 MiB) is stored in
  `api_specifications.raw_content` for audit; filenames are sanitized
  (directory components stripped) and never written to disk.

### Routes (all owner-scoped; foreign ids return 404)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/projects/{id}/endpoints` | Paginated inventory: `q`, `method`, `category`, `tag`, `auth`, `source`, `sort`, `order`, `page`, `pageSize` |
| `POST` | `/projects/{id}/endpoints` | Manual create (409 on duplicate method+path) |
| `GET` | `/endpoints/{id}` | Full detail (parameters, request body, responses, security) |
| `PATCH` | `/endpoints/{id}` | Metadata edit (category, summary, description, tags) |
| `DELETE` | `/endpoints/{id}` | Remove one endpoint |
| `GET` | `/endpoints/summary` | Real totals + per-method/per-category counts |
| `POST` | `/projects/{id}/specifications/validate` | Persist-free preview |
| `POST` | `/projects/{id}/specifications` | Import via multipart upload |
| `POST` | `/projects/{id}/specifications/text` | Import via pasted text |
| `GET` | `/projects/{id}/specifications` | Import history with endpoint counts |
| `GET` | `/specifications/{id}` | One specification record |
| `DELETE` | `/specifications/{id}` | Delete spec record; endpoints survive (SET NULL) |

### Security boundaries

- **Parse-only**: `openapi_parser.py` never opens a socket. External `$ref`
  targets (http/https/file/relative) are reported as warnings, never fetched;
  only local `#/…` JSON-pointers resolve, with depth (10) and count (5000)
  limits and cycle checks.
- **Hostile-input limits**: 2 MiB document, 2000 paths, 5000 operations,
  100 YAML anchors, 64 nesting depth, 500-char paths — enforced before and
  during parsing (`yaml.safe_load` only).
- **File handling**: extension allowlist (`.json/.yaml/.yml`), MIME/extension
  validation, filename sanitization (no traversal, no directory components),
  and the size cap are enforced server-side regardless of what the client did.
- **No leakage**: parser and import failures surface as structured
  `error.code` + friendly message; internal paths and stack traces stay in the
  server log.
- **Authorization**: every route resolves the project through the session
  owner — a project id from the UI is a request, not a grant (verified by the
  ownership tests: foreign list/detail return 404, foreign delete 403 and has
  no effect).

---

## 7. Local Development Workflow

```bash
# ── One-time backend setup (no system packages; uv-managed CPython 3.12)
cd backend
uv venv --python 3.12 && uv pip install -e ".[dev]"
uv run scripts/dev_db.py init      # create user-space PostgreSQL cluster + accessguard db
cp .env.example .env               # generated DATABASE_URL with local dev password

# ── Terminal 1: database + API
uv run scripts/dev_db.py start     # PostgreSQL on 127.0.0.1:5432
uv run alembic upgrade head        # apply schema migrations
uv run uvicorn app.main:app --reload --port 8000

# ── Terminal 2: frontend (proxies /api → the API above)
cp .env.example .env               # VITE_API_BASE_URL=/api/v1 (relative)
npm run dev                        # http://localhost:5173

# ── Tests
npm test                           # frontend component/integration (vitest)
npm run test:e2e                   # full-stack (Playwright; owns accessguard_e2e DB)
cd backend && uv run pytest        # backend (owns accessguard_test DB)
```

The database lives in a user data directory (`~/.local/share/accessguard-pg`) and is
managed by `backend/scripts/dev_db.py` (`init | start | stop | status | ensure`).
It never touches system services, requires no sudo, and never overwrites an existing
cluster. Test suites use their own databases (`accessguard_test`,
`accessguard_e2e`) and never run against development data.

Environment variables (all secrets live in gitignored `.env` files):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLAlchemy URL (`postgresql+psycopg://…@localhost:5432/accessguard`) |
| `SESSION_SECRET` | Reserved for future signed-token needs; session tokens are random + hashed |
| `ALLOWED_ORIGINS` | Comma-separated CORS/CSRF origin list |
| `COOKIE_SECURE` | Force `Secure` cookies (auto-on under HTTPS) |
| `SESSION_TTL_DAYS` | Session lifetime (default 7) |
| `VITE_API_BASE_URL` | Frontend API path — relative `/api/v1` (proxied to FastAPI) |
| `VITE_PROXY_TARGET` | Dev-proxy target (default `http://127.0.0.1:8000`) |

---

## 8. Future Scanner Architecture

Phase 2 makes **no outbound requests to any target**. Later phases add scanning
without restructuring the application:

- **New aggregates via Alembic** — Phase 3 already added `api_specifications`
  and `endpoints` (both hanging off `projects`); future phases add `scan_runs`,
  `findings`, and `evidence` the same way — off `targets` (FK), never off
  free-form URLs. Migrations extend the schema; no existing table is
  repurposed.
- **New package `app/services/scanner/`** — discovery services, authorization-testing
  services, and run orchestration live apart from ordinary API handling. The API
  layer only *enqueues* work (a future outbox table) and *reads* results; execution
  happens in background workers so request latency and scanning are isolated.
- **SSRF chokepoint contract** — every future outbound fetch must pass a single
  `TargetUrlValidator` before any socket is opened:
  1. scheme allowlist (`https`, explicitly `http` only if configured),
  2. port allowlist, no arbitrary ports,
  3. DNS resolution with rejection of private, loopback, link-local, and
     metadata addresses (re-checked on every redirect),
  4. redirect caps with per-hop revalidation,
  5. per-run request, byte, and time budgets,
  6. network-level egress restrictions as the final backstop.
  Stored `targets` rows (with their allow/excluded paths) are the only allowlist
  source of truth. A user-entered URL can never become an unrestricted
  server-side fetch.

---

## 9. Testing Strategy

| Suite | Scope | Isolation |
|---|---|---|
| `backend/tests` (pytest + httpx) | Registration, login, sessions, CSRF, rate limits, project/target/identity/role CRUD, ownership (IDOR), validation, audit, DB constraints; **OpenAPI/Swagger parsing (30 tests)** — formats, `$ref` locality, limits, classification, hostile input; **endpoint discovery (37 tests)** — validate/preview/import, diff counts, inventory filters/pagination/sort, manual CRUD, ownership | `accessguard_test` database; migrations run per session; never the dev DB |
| `src/test` (vitest + testing-library) | Auth bootstrap, login/register flows, protected routing, logout, workspace CRUD against mocked services, loading/error/empty states, theme; **endpoint inventory + import wizard** — server-paginated list, filters, detail drawer, validate → preview → confirm → summary, conflict/empty/error states | jsdom; `fetch`/services mocked; no real network |
| `e2e/` (Playwright + axe) | Full stack: register → login → session persistence → CRUD → logout → route protection, both themes, mobile, axe accessibility, zero console errors | Playwright starts Vite **and** the backend against `accessguard_e2e` |
