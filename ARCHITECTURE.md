# AccessGuard — System Architecture

This document describes the AccessGuard system as built through Phase 4: a React
frontend, a FastAPI backend, a local PostgreSQL database, and a standalone
assessment worker. It explains how components interact, where responsibilities
belong, and how data moves through the system.

Phases 2 and 3 deliver the application foundation: real accounts, server-managed
sessions, persisted projects, targets, test identities, and roles, plus the
**endpoint discovery engine** — API specification import (OpenAPI 3.0/3.1,
Swagger 2.0), parse-only validation, and a server-paginated, project-scoped
endpoint inventory. Phase 4 adds the **Broken Access Control assessment
engine** — declared ownership and expected policies, encrypted test
credentials, worker-executed runs with mandatory scope enforcement, and
evidence-confirmed findings. Further extension points are documented in
[Future Scanner Architecture](#9-future-scanner-architecture).

---

## 1. System Overview

```mermaid
flowchart LR
    subgraph Browser["Browser — React + TypeScript + Vite"]
        P["Pages / Layouts / Components<br/>(presentation only)"]
        C["Contexts<br/>AuthContext · WorkspaceContext"]
        S["Typed service layer<br/>auth · projects · targets · identities · roles<br/>endpoints · specifications · bac"]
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

    subgraph WK["Worker — python -m app.bac.worker"]
        W["BAC engine<br/>scope · generation · execution<br/>classification · evidence"]
    end

    subgraph DB["PostgreSQL (local, user-space)"]
        T[("users · sessions · projects<br/>targets · test_identities · roles<br/>api_specifications · endpoints<br/>credentials · ownership · policies<br/>test_runs · test_cases · findings<br/>audit_events")]
    end

    A -->|"fetch, credentials:include<br/>X-CSRF-Token"| MW
    R --> SVC --> REP --> ORM["SQLAlchemy 2.x"] --> T
    W -->|"claim / update<br/>(SKIP LOCKED)"| T
    W -->|"scope-checked probes"| OUT["Authorized target"]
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
│   │                            identities, roles, endpoints, specifications,
│   │                            bac: credentials/runs/findings/ownership/policies,
│   │                            reporting: reports/findings/analytics)
│   │                            — the only fetch call sites
│   ├── contexts/              ← AuthContext (session), WorkspaceContext (data façade)
│   ├── pages/ · components/   ← presentation (titanium design system),
│   │                            incl. SpecImportDialog (import wizard),
│   │                            TestRuns · Findings · TestConfiguration
│   ├── types.ts               ← shared entity contracts
│   └── test/                  ← vitest component/integration tests
├── e2e/                       ← Playwright end-to-end tests (real backend + DB)
├── scripts/                   ← browser-acceptance.mjs (Docker-stack acceptance)
├── vulnapi/                   ← deliberately vulnerable fixture API (Phase 4)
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
        │                        specifications, credentials, ownership,
        │                        policies, test_runs, findings, reports,
        │                        analytics)
        ├── bac/               ← Phase 4 assessment engine (scope, credentials,
        │                        policies, generation, execution, analysis,
        │                        classification, evidence, worker process)
        ├── reporting/         ← Phase 5 (services: snapshot, report, severity,
        │                        lifecycle, correlation, retest, analytics;
        │                        generators: pdf, html, json_export;
        │                        templates/report.html.j2, schemas.py)
        ├── models/            ← SQLAlchemy 2.x mapped classes
        ├── schemas/           ← Pydantic v2 request/response contracts
        ├── services/          ← business logic per domain (incl. spec import
        │                        pipeline + endpoint service + bac_service)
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

## 7. Broken Access Control Assessment Engine (Phase 4)

Phase 4 turns the workspace into an **evidence-driven authorization
assessment**: the engine probes *authorization behavior* of a saved target
with declared identities, and records a finding only when evidence beyond an
HTTP status code confirms a violation. It never crawls, never brute-forces,
never chains exploits, and never executes DELETE or any other destructive
method.

### Components

| Module | Responsibility |
|---|---|
| `app/bac/scope.py` | Mandatory scope enforcement for every outbound request: scheme/host/port vs. the target's scope root (`check_base`) and full URL vs. allowed/excluded path patterns (`check_static`), DNS resolve + IP classification (reject loopback/private/link-local/metadata unless the two-layer local-target exception applies), redirect refusal, timeouts, size/rate limits |
| `app/bac/credentials.py` | Fernet encryption of target-app credentials (`CREDENTIALS_ENCRYPTION_KEY` in gitignored `.env`); plaintext is never persisted, never returned by the API, never logged, never placed in evidence, and never sent to the target until a run starts |
| `app/bac/policies.py` | Loading declared ownership records and expected-policy rules — authorization expectations are **declared**, never inferred from endpoint names or numeric-looking IDs |
| `app/bac/generation.py` | Test-case generation: object-level, horizontal, vertical, modification (PUT/PATCH only, requires `allow_modification` — DELETE is never generated), missing-authentication; every probe is paired with a positive owner/role control |
| `app/bac/execution.py` | Bounded-concurrency execution of one case: control first, probe second, audited request record for each outbound call |
| `app/bac/classification.py` | Confirmed / denied / inconclusive verdicts — a failed control always yields *inconclusive*, never a finding |
| `app/bac/analysis.py` + `evidence.py` | Evidence comparison (resource-identity match, sensitive-field exposure, verified state change, similarity to the owner control) and minimal, secret-free evidence storage |
| `app/bac/worker.py` | Standalone worker process (`python -m app.bac.worker`): claims runs with `FOR UPDATE SKIP LOCKED`, re-validates scope from the stored run configuration, marks runs orphaned by a restart as `failed` |

### Data model (migration `0003_bac_engine`)

`test_identity_credentials`, `resource_ownership`,
`authorization_policies`, `authorization_policy_rules`, `test_runs`,
`test_cases`, `test_executions`, `test_evidence`, `findings`.

- **Run lifecycle** — `test_runs.status`: `pending → validating → running →
  completed | completed_with_errors | failed | cancelled`. The API only
  enqueues, reads, and requests cancellation; execution happens in the
  worker process, never inside an HTTP handler.
- **Findings** — `finding_type` ∈ `bola_idor`, `horizontal_escalation`,
  `vertical_escalation`, `missing_authorization`, `modification`. Severity is
  written **only** on confirmed findings: write-impacting (`modification`) →
  `critical`, read-impacting → `high`. Status transitions are audited.
- **Ownership** — a resource class + identifier + owning identity + parameter
  name (+ optional `allow_modification`). Without a declared row, object-level
  cases are simply not generated — no guessing.
- **Expected rules** — `object_access` (who may read/modify which objects)
  and `function_access` (which role may call which method+path). The
  fixture/project policy needs an explicit `object_access` allow rule for
  privileged roles, otherwise enforced endpoints become false positives.

### Execution workflow

```mermaid
flowchart TD
    U["POST /projects/{id}/test-runs<br/>target · endpoints · identities · flags"] --> V{"ScopeGate.check_base<br/>scheme/host/port + paths"}
    V -->|"rejected"| R1["400 — nothing persisted"]
    V -->|"ok"| P["Run saved as pending<br/>(config snapshot is immutable)"]
    P --> W["Worker claims run<br/>FOR UPDATE SKIP LOCKED<br/>pending → validating"]
    W --> RV{"Re-validates scope,<br/>identifies, ownership,<br/>rules from the snapshot"}
    RV -->|"invalid"| F1["failed (audited reason)"]
    RV -->|"ok"| G["Generate cases:<br/>object · horizontal · vertical ·<br/>modification (PUT/PATCH) · missing-auth"]
    G --> E["For each case: owner/role control →<br/>probe, bounded concurrency, rate limits,<br/>every request scope-checked and audited"]
    E --> C{"Classification"}
    C -->|"control failed"| I["inconclusive — never a finding"]
    C -->|"control passed"| A{"Evidence beyond status:<br/>identity match · sensitive fields ·<br/>verified state change · ≥90% similarity"}
    A -->|"confirmed"| FN["Finding + evidence + severity<br/>critical (write) / high (read)"]
    A -->|"denied"| N["no finding"]
    FN --> S["running → completed |<br/>completed_with_errors"]
```

### Scope enforcement (every outbound request)

1. The **base URL is the scope root**, validated once at run creation and
   again by the worker (`ScopeGate.check_base`): scheme allowlist, host/port
   against the stored target, excluded-base rejection, and allowed-path
   reachability.
2. Every request URL passes `check_static`: allowed/excluded path patterns,
   scheme allowlist, DNS resolution with classification — loopback, private,
   link-local, and metadata addresses are **rejected**.
3. **Two-layer local-target exception**: a global `LOCAL_TARGET_ALLOWLIST`
   (exact `host:port`, used only for the bundled `vulnapi` fixture) *and* the
   per-target `local_target_approved` flag must both hold. There is no global
   "allow private networks" switch.
4. The classified IP is **pinned for the connection** (revalidated at dial),
   redirects are never followed, `trust_env=False` (no proxy inheritance),
   and per-run timeouts, byte caps, rate limits, and bounded concurrency apply.

### Test identities and credentials

Test identities are **target-application accounts**, distinct from platform
users. Their credentials are submitted once into a write-only drawer,
Fernet-encrypted before storage, never displayed again, and released to the
worker only when a run starts. Evidence and logs contain no token material.

### Routes (owner-scoped; foreign ids return 404)

| Method | Path | Purpose |
|---|---|---|
| `GET/PUT/DELETE` | `/test-identities/{id}/credential` | Write-only credential status, set, remove (value never returned) |
| `GET/POST` | `/projects/{id}/resource-ownership` | List / declare ownership records |
| `PATCH/DELETE` | `/resource-ownership/{id}` | Edit / remove a record |
| `GET/POST` | `/projects/{id}/authorization-policies` | List / create expected-behavior policies |
| `PATCH/DELETE` | `/authorization-policies/{id}` | Edit / remove a policy |
| `POST` | `/authorization-policies/{id}/rules` | Add an object-access / function-access rule |
| `DELETE` | `/authorization-policy-rules/{id}` | Remove a rule |
| `POST` | `/projects/{id}/test-runs` | Enqueue an assessment (validated, then executed by the worker) |
| `GET` | `/test-runs`, `/test-runs/{id}` | Run list / detail with cases and findings |
| `POST` | `/test-runs/{id}/cancel` | Cooperative cancellation |
| `GET` | `/findings`, `/findings/{id}` | Filterable finding list / detail with evidence |
| `PATCH` | `/findings/{id}` | Audited triage status + note (severity is never hand-set) |

### Out of scope (enforced by design)

Crawling, internet scanning, brute force/spraying, exploit chaining,
destructive or DoS methods, automated exploitation, data extraction beyond
minimal evidence, and AI-generated payloads. DELETE is never auto-executed.

---

## 8. Reporting, Remediation & Intelligence (Phase 5)

Phase 5 turns persisted assessment records into exportable reports, an
audited remediation workflow, correlation, retesting, and analytics. **Every
value originates from stored rows** — there are no fabricated findings,
impacts, or conclusions anywhere in the pipeline.

### Components

| Layer | Location | Responsibility |
|---|---|---|
| Services | `app/reporting/services/` | `snapshot` (immutable capture + redaction), `report` (generate/serve/list), `severity` (documented scoring + overrides), `lifecycle` (status/assignment/notes/history), `correlation` (suggest/decide), `retest` (queue + finalize via the Phase 4 engine), `analytics` (summary/trends/comparison) |
| Generators | `app/reporting/generators/` | `pdf` (ReportLab, paginated, headers/footers), `html` (Jinja2, autoescape **always on**), `json_export` (versioned `schemaVersion: "1.0"` schema) |
| Schemas | `app/reporting/schemas.py` | Pydantic contracts shared by services and generators |
| API | `app/api/v1/endpoints/{reports,findings,analytics}.py` | Owner-scoped REST surface |

### Snapshot model (immutability)

Reports never render from live tables. `POST .../reports` builds a redacted,
frozen JSON snapshot (`report_finding_snapshots` + the `snapshot` column on
`security_reports`) at generation time, then each format renders from that
snapshot only. Re-previewing or downloading an old report reproduces exactly
what was captured, even after findings are edited or merged.

Report types: `full_assessment`, `vulnerability`, `executive_summary`,
`remediation`, `test_run`. Formats: `pdf`, `html`, `json`. The 14 standard
sections (cover → appendix) are fixed; unavailable context is labelled
"Unavailable", never invented.

### Redaction & export safety

`services/snapshot.py` redacts before anything is written to disk or
response: sensitive keys (`password`, `token`, `secret`, `cookie`, `set-cookie`,
`authorization`, `client_secret`, `api_key`, …), `Bearer …` headers,
inline credential assignments, JWT-shaped strings, and fixture tokens
(`tok-*`). Secrets are never logged. Artifacts are written to the named
Docker volume `reportdata` (`/app/data/reports`) — never a public static
directory — and served only through the authenticated download endpoint
(`GET /projects/{id}/reports/{rid}/download?format=…`, owner-scoped 404s,
size-capped).

### Finding lifecycle & severity

Statuses: `open → confirmed → in_remediation → resolved`, plus
`accepted_risk` and `false_positive`. Every transition writes
`finding_status_history` (previous/new status, actor, timestamp, optional
note) **and** an audit event; transitions never rewrite execution evidence.
Assignment (`assigned_to`) targets the project owner only (single-actor RBAC).
Severity has a documented methodology separating impact from evidence
strength; `severity_original` preserves the engine's rating while an
authorized override (`severity_override` + mandatory justification + actor +
timestamp) becomes the effective display value — never a silent rewrite.
Findings with no rating stay `unrated` and remain listed.

### Correlation (deduplication)

`GET /findings/correlations` compares project, category, endpoint+method,
resource, policy, and identity to **suggest** candidates (score ≥ 0.5).
Nothing is ever auto-merged: a human must call the decision endpoint
(`merge` / `keep separate`), which records `finding_correlations` with the
compared attributes. Merged findings keep all of their evidence and run
references; only `duplicate_of` points at the canonical row.

### Retesting (shared Phase 4 engine)

`POST /findings/{id}/retest` validates the target is still authorized and
enqueues a normal Phase 4 run scoped to the finding's endpoint, reusing the
original run's `config_snapshot` (identities, policies, modification flag).
The worker executes it through the existing queue — **no second engine**.
When the run finishes, `retest.finalize_for_run` computes the outcome from
persisted facts (violation re-observed with passing controls? endpoint cases
actually run? controls healthy?), producing `fixed`, `still_present`,
`inconclusive`, or `regressed`. Status codes alone never decide, and the
outcome never changes the finding's status automatically.

### Analytics & comparison

`GET /projects/{id}/analytics/summary` (and `/trends`) aggregates real rows:
totals, severity/type/status breakdowns, open vs. resolved vs. awaiting
remediation counts, retest outcome rates, last-assessment timestamp — with an
honest `hasAssessments: false` empty state (zero findings ≠ "secure").
`GET /projects/{id}/analytics/comparison?runA=&runB=` classifies findings as
new / resolved / persistent / reappearing / severity-changed with endpoint
coverage sets; when the two runs' configurations differ (endpoint selection,
identities, policies) that fact is reported in `configDifferences` and
`limitations` instead of being glossed over.

### Routes (owner-scoped; foreign ids return 404)

```
GET    /projects/{id}/reports                    list (paged)
POST   /projects/{id}/reports                    generate (snapshot + artifacts)
GET    /projects/{id}/reports/{rid}              detail incl. snapshot preview
GET    /projects/{id}/reports/{rid}/download     authenticated artifact download
GET    /findings                                 filtered, paged finding list
GET    /findings/{id} · PUT /findings/{id}       detail · lifecycle actions
POST   /findings/{id}/status                     audited transition (+ note)
POST   /findings/{id}/assignment                 assign / unassign
POST   /findings/{id}/severity-override          justified override
POST   /findings/{id}/notes                      workflow note
GET    /findings/{id}/history                    status/assignment/override log
POST   /findings/{id}/retest                     queue scoped retest run
GET    /findings/{id}/retests                    retest outcomes
GET    /findings/correlations                    duplicate suggestions
POST   /findings/correlations/decision           merge / keep separate
GET    /projects/{id}/analytics/summary|trends|comparison
```

### Data model (migration `0004_reporting`, additive-only)

New tables: `security_reports`, `report_finding_snapshots`,
`finding_status_history`, `finding_correlations`, `retest_records`.
Added columns on `findings`: `assigned_to`, `business_impact`,
`severity_original`, `severity_override(+justification, overridden_by, at)`,
`duplicate_of`. No existing column is altered or dropped.

### Docker

`compose.yaml` mounts the named volume `reportdata:/app/data` on the backend
(report artifacts survive recreation; `docker compose down -v` is never run).
The backend image creates `/app/data/reports` owned by the non-root `app`
user. `report_storage_dir`, `report_max_findings`, and `report_max_runs`
bound artifact size via config.

### Out of scope (enforced by design)

AI-generated conclusions, auto-exploitation, unrestricted scanning, external
threat-intel feeds, public report sharing, billing, cloud deployment, and
third-party integrations.

---

## 9. Local Development Workflow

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
| `CREDENTIALS_ENCRYPTION_KEY` | Fernet key for target-app credentials — **required**, lives in gitignored `.env`; the backend refuses credential configuration without it and has no plaintext fallback |
| `LOCAL_TARGET_ALLOWLIST` | Exact `host:port` entries exempted from private-IP rejection (default `vulnapi:9000`) — one half of the two-layer local-target exception; never a global private-network switch |

---

## 10. Future Scanner Architecture

The Phase 2 statement — **no outbound requests to any target** — still holds
for discovery; Phase 4 added the first controlled outbound path through the
`app/bac` package. Later phases extend it without restructuring:

- **New aggregates via Alembic** — Phases 3 and 4 added `api_specifications`,
  `endpoints`, `test_runs`, `test_cases`, `findings`, and friends (all hanging
  off `projects`); future phases add further aggregates the same way — off
  `targets` (FK), never off free-form URLs. Migrations extend the schema; no
  existing table is repurposed.
- **New package `app/bac/` (done for Phase 4)** — discovery services,
  authorization-testing services, and run orchestration live apart from
  ordinary API handling. The API layer only *enqueues* work (the `test_runs`
  table) and *reads* results; execution happens in the standalone
  `app.bac.worker` process so request latency and scanning are isolated.
- **SSRF chokepoint contract** — every outbound fetch passes the single
  `app/bac/scope.py` gate before any socket is opened:
  1. scheme allowlist (`https`, explicitly `http` only if configured),
  2. port allowlist, no arbitrary ports,
  3. DNS resolution with rejection of private, loopback, link-local, and
     metadata addresses (the classified IP is pinned at connect time),
  4. redirects are never followed (no per-hop revalidation needed — the
     request simply stops at the first hop),
  5. per-run request, byte, and time budgets,
  6. network-level egress restrictions as the final backstop.
  Stored `targets` rows (with their allow/excluded paths) are the only allowlist
  source of truth. A user-entered URL can never become an unrestricted
  server-side fetch.

---

## 11. Testing Strategy

| Suite | Scope | Isolation |
|---|---|---|
| `backend/tests` (pytest + httpx) | Registration, login, sessions, CSRF, rate limits, project/target/identity/role CRUD, ownership (IDOR), validation, audit, DB constraints; **OpenAPI/Swagger parsing (30 tests)** — formats, `$ref` locality, limits, classification, hostile input; **endpoint discovery (37 tests)** — validate/preview/import, diff counts, inventory filters/pagination/sort, manual CRUD, ownership; **BAC engine (Phase 4)** — scope gate incl. `check_base`, credential encryption round-trip, policy loading, case generation, classification/evidence rules, worker lifecycle (claim, cancel, orphan recovery); **reporting & remediation (Phase 5, 53 tests)** — snapshot capture/redaction, PDF/HTML/JSON generation + snapshot consistency across formats, download auth/ownership, lifecycle + history, severity methodology + overrides, correlation suggest/decision, retest queue + outcome rules, analytics + comparison, size limits (249 backend tests total) | `accessguard_test` database; migrations run per session; never the dev DB |
| `src/test` (vitest + testing-library) | Auth bootstrap, login/register flows, protected routing, logout, workspace CRUD against mocked services, loading/error/empty states, theme; **endpoint inventory + import wizard** — server-paginated list, filters, detail drawer, validate → preview → confirm → summary, conflict/empty/error states; **Test Runs / Findings / Test Configuration** — run list-detail-cancel polling, finding filters + evidence drawer + audited triage, target/scope/identity/credential/ownership/rule forms; **Phase 5** — report list/download/generate/preview, single-run rule, effective severity + override justification, status transition, history + notes, retest queue/outcome, correlation review, dashboard metrics, assessment comparison (48 tests) | jsdom; `fetch`/services mocked; no real network |
| `e2e/` (Playwright + axe) | Full stack: register → login → session persistence → CRUD → logout → route protection, both themes, mobile, axe accessibility, zero console errors | Playwright starts Vite **and** the backend against `accessguard_e2e` |
| `scripts/browser-acceptance.mjs` (Docker stack) | End-to-end Phase 4 + Phase 5 acceptance against `docker compose` (35 checks): register → project → OpenAPI import → identities → local-target approval → encrypted credentials → endpoint selection → ownership + expected rules → run → terminal status → real findings (IDOR/BOLA, critical modification) → enforced endpoints unflagged → evidence drawer → audited lifecycle (transition, history, assignment) → retest queued/executed by the shared engine with a persisted outcome → report generated (PDF/HTML/JSON), JSON downloaded, preview + limitations → dashboard metrics from real rows → assessment comparison with documented limitations → clean console | Runs against the full compose stack (`localhost:3000`) with the bundled `vulnapi` fixture |
