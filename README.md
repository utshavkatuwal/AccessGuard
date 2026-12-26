# AccessGuard

**Discover endpoints. Test permissions. Secure applications.**

AccessGuard is an API security testing platform designed to discover API endpoints and identify Broken Access Control vulnerabilities, including IDOR/BOLA, horizontal privilege escalation, vertical privilege escalation, and missing authorization controls.

Built with React, FastAPI, and PostgreSQL, AccessGuard provides a structured workflow for API discovery, authorization assessment, vulnerability management, remediation, retesting, and security reporting.

---

## Current Status — Phase 5: Reporting & Intelligence

AccessGuard currently includes a React frontend and a FastAPI + PostgreSQL backend.

### Core Features

#### 1. Accounts and Session Management

- User registration, sign-in, and sign-out.
- Server-managed sessions using HttpOnly cookies.
- Argon2id password hashing.
- Rate-limited authentication endpoints.

#### 2. Persistent Workspace

- Project management.
- Authorized target configuration.
- Test identities and per-project roles.
- Persistent PostgreSQL storage across reloads and sign-outs.

#### 3. API Endpoint Discovery

Import OpenAPI 3.0/3.1 or Swagger 2.0 specifications using JSON or YAML, through file uploads or pasted content.

- Validate and preview specifications before importing.
- Discover and inventory API operations.
- Track new, updated, unchanged, and skipped endpoints.
- Server-side pagination, searching, filtering, and sorting.
- Inspect individual endpoint operations.

Discovery is parse-only:

- No requests are sent to described targets.
- External `$ref` resources are not fetched.
- Uploaded content is never executed.

#### 4. Authorization Assessment (BOLA/IDOR)

Assess authorization behavior using declared resource ownership and expected authorization policies.

- Configure test identities and roles.
- Store target application credentials using Fernet encryption.
- Keep credential values write-only.
- Execute assessments through a separate worker process.
- Enforce target scope on every outbound request.
- Assess missing authorization and privilege escalation scenarios.

Findings require supporting evidence beyond HTTP status codes. Evidence may include resource-identity matches, sensitive-field exposure, verified state changes, or at least 90% similarity to the owner control.

Severity is assigned only after a finding meets the assessment engine's confirmation criteria:

- Confirmed write-impacting authorization violations: `critical`
- Confirmed read-impacting authorization violations: `high`

These are the platform's current classification rules, not a replacement for contextual security risk assessment.

Triage changes are audited.

#### 5. User Interface

- No mock authentication.
- No seeded demonstration records.
- Real backend data for Test Runs and Findings.
- Distinct loading, empty, error, and unauthorized states.
- Meaningful error handling when the backend is unavailable.

#### 6. Reporting and Intelligence

Generate reports in PDF, HTML, and JSON formats.

Supported report types:

- Full assessment reports.
- Vulnerability reports.
- Executive summaries.
- Remediation reports.
- Test-run reports.

Reports are generated from immutable, redacted snapshots of persisted records.

- Passwords, tokens, cookies, and secrets are redacted.
- Downloads require authentication.
- Access is owner-scoped.
- Generated artifacts are stored outside publicly accessible directories.

#### 7. Remediation Workflow

Manage findings through an audited lifecycle:

`Open → Confirmed → In Remediation → Resolved`

Additional states:

- Accepted Risk
- False Positive

Other capabilities:

- Finding assignment.
- Workflow notes.
- Status history.
- Previous and new status tracking.
- Justified severity overrides.

Severity overrides do not overwrite the assessment engine's original rating.

#### 8. Correlation and Retesting

- Identify potential duplicate findings.
- Suggest correlations for human review.
- Never automatically merge findings.
- Retest findings using the existing scoped assessment engine.
- Compare results using persisted assessment data.

Retest outcomes:

- `fixed`
- `still_present`
- `inconclusive`
- `regressed`

#### 9. Analytics and Assessment Comparison

- Dashboard metrics from persisted records.
- Assessment trends.
- Compare two assessments.
- Identify new, resolved, persistent, and reappearing findings.
- Track severity changes and assessment coverage.
- Display limitations when assessment configurations differ.

### Planned for Later Phases

The following capabilities are not included in the current build:

- Web crawling.
- Internet-wide scanning.
- Brute-force or password-spraying attacks.
- Exploit chaining.
- Destructive or denial-of-service methods.
- Automated exploitation.
- AI-generated security conclusions.
- Public report sharing.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system design, Phase 3 import pipeline, Phase 4 assessment engine, and Phase 5 reporting architecture.

---

## Technology Stack

| Component | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Python 3.12+, FastAPI, Uvicorn |
| ORM | SQLAlchemy 2.x |
| Migrations | Alembic |
| Validation | Pydantic v2 |
| Database | PostgreSQL |
| Database Driver | psycopg 3 |
| Authentication | Argon2id, HttpOnly sessions |
| Credential Encryption | Fernet |
| Backend Testing | Pytest, HTTPX |
| Frontend Testing | Vitest |
| E2E Testing | Playwright |
| Accessibility | axe-based checks |

---

## Prerequisites

For local development:

- Node.js 24+
- npm
- Python 3.12+
- [uv](https://docs.astral.sh/uv/)

PostgreSQL is managed through the `pgserver` Python dependency, which provides a user-space database cluster without requiring system PostgreSQL packages, sudo, or Docker.

**Docker is optional for local development.** It is required only if you choose the full Docker Compose deployment.

---

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/utshavkatuwal/AccessGuard.git
cd AccessGuard
```

### 2. Install frontend dependencies

```bash
npm install
cp .env.example .env
```

The frontend API configuration should use a relative path:

```env
VITE_API_BASE_URL=/api/v1
```

### 3. Install backend dependencies

```bash
cd backend
uv sync
```

### 4. Initialize the database

```bash
uv run scripts/dev_db.py init
uv run alembic upgrade head
```

The initialization script creates the PostgreSQL cluster, AccessGuard database, and `backend/.env`.

The generated database password is stored in the gitignored environment file. Never commit real secrets.

---

## Running AccessGuard

Run the backend and frontend in separate terminals.

### Terminal 1 — Backend

```bash
cd backend

uv run scripts/dev_db.py ensure

uv run uvicorn app.main:app \
  --host 127.0.0.1 \
  --port 8000
```

The API runs at:

- API: `http://127.0.0.1:8000`
- Health: `http://127.0.0.1:8000/health`
- API documentation: `http://127.0.0.1:8000/docs`

### Terminal 2 — Frontend

From the project root:

```bash
npm run dev
```

Open:

`http://localhost:5173`

Create an account and sign in.

---

## Frontend API Proxy

AccessGuard uses a relative API path (`/api/v1`) instead of an absolute backend URL.

The Vite development server forwards `/api` and `/health` requests to FastAPI through `VITE_PROXY_TARGET`, which defaults to:

```env
VITE_PROXY_TARGET=http://127.0.0.1:8000
```

This ensures that the browser communicates with the backend through the frontend's own origin.

It is important for session handling.

The session cookie uses `SameSite=Lax`. Directly accessing the frontend through `localhost` while sending API requests to `127.0.0.1` can create a cross-site cookie boundary. This may cause the browser to silently drop the session cookie and return `401 session_expired` responses.

Using the frontend proxy keeps requests same-origin.

To change the proxy target:

```bash
VITE_PROXY_TARGET=http://127.0.0.1:8001 npm run dev
```

**Do not replace the relative API path with an absolute backend URL.**

---

## Database Management

The local PostgreSQL cluster is stored at:

```text
~/.local/share/accessguard-pg
```

It listens on:

```text
127.0.0.1:5432
```

Manage the database using:

```bash
cd backend

uv run scripts/dev_db.py status
uv run scripts/dev_db.py start
uv run scripts/dev_db.py stop
uv run scripts/dev_db.py ensure
```

### Database Migrations

Apply migrations:

```bash
uv run alembic upgrade head
```

Roll back all migrations:

```bash
uv run alembic downgrade base
```

---

## Docker Compose Deployment

AccessGuard also supports a full-stack Docker Compose deployment.

It runs:

- React frontend.
- FastAPI backend.
- PostgreSQL database.
- Authorization assessment worker.
- Deliberately vulnerable `vulnapi` testing fixture.

### 1. Configure environment variables

From the project root:

```bash
cp .env.example .env
```

Configure the required PostgreSQL password and Fernet encryption key.

Generate a Fernet key using:

```bash
python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Set the generated value as `CREDENTIALS_ENCRYPTION_KEY` in `.env`.

### 2. Start the stack

```bash
docker compose up --build
```

Open:

`http://localhost:3000`

The API is also available at:

`http://127.0.0.1:8000`

### Architecture Overview

```text
Browser
   |
   v
Nginx (Frontend :3000)
   |
   | /api
   v
FastAPI Backend (:8000)
   |
   +--------------------> PostgreSQL
   |
   +--------------------> Test Run Queue
                                |
                                v
                         Assessment Worker
                                |
                                v
                       Scope-Checked Probes
                                |
                                v
                          vulnapi Fixture
```

PostgreSQL does not publish a host port and is accessible only through the internal Docker network.

The browser communicates with the backend through the Nginx proxy. This preserves same-origin session cookie behavior.

### Docker Commands

```bash
# Build and start
docker compose up --build

# Start in detached mode
docker compose up -d

# Stop containers while preserving database data
docker compose down

# Check service health
docker compose ps

# Follow all logs
docker compose logs -f

# Follow backend logs
docker compose logs -f backend

# Restart backend
docker compose restart backend

# Restart all services
docker compose restart

# Rebuild images
docker compose build --no-cache

# Rebuild and start
docker compose up -d --build
```

**Important:** Avoid using `docker compose down -v` for routine cleanup. The `-v` flag removes the PostgreSQL volume and deletes stored accounts, projects, and sessions.

Generated reports are stored in the `reportdata` Docker volume, not in a public directory.

### Database Commands in Docker

```bash
# Apply migrations
docker compose exec backend alembic upgrade head

# Check current migration
docker compose exec backend alembic current

# View migration history
docker compose exec backend alembic history

# Open PostgreSQL
docker compose exec db psql -U accessguard -d accessguard

# Open backend shell
docker compose exec backend sh

# Open frontend shell
docker compose exec frontend sh
```

### Health Checks

```bash
docker compose ps

curl http://localhost:3000/health

curl http://127.0.0.1:8000/health

curl -s http://localhost:3000/api/v1/auth/me
```

A `401` response from the last command is expected when signed out.

---

## Testing

AccessGuard includes backend, frontend, end-to-end, accessibility, and full-stack acceptance tests.

### Backend Tests

```bash
cd backend
uv run pytest
```

The backend test suite uses an isolated test database.

### Frontend Tests

```bash
npm test
```

### End-to-End Tests

```bash
npm run test:e2e
```

The E2E suite creates its own account and records, and verifies persistence across reloads.

### Linting and Type Checking

```bash
npm run lint
npm run typecheck
npm run build
```

### Accessibility Checks

Start the frontend development server, then run:

```bash
BASE=http://localhost:5173 node .axe-check.mjs
```

### Full-Stack Acceptance Testing

With the Docker Compose stack running:

```bash
node scripts/browser-acceptance.mjs
```

The acceptance suite covers registration, imports, identities, credentials, ownership rules, assessments, findings, remediation, retesting, reporting, analytics, and comparison.

---

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER` | `accessguard` | PostgreSQL user |
| `POSTGRES_DB` | `accessguard` | PostgreSQL database |
| `POSTGRES_PASSWORD` | Required | PostgreSQL password |
| `FRONTEND_PORT` | `3000` | Frontend host port |
| `ALLOWED_ORIGINS` | Local frontend origins | CORS and CSRF origin allowlist |
| `COOKIE_SECURE` | `false` | Secure cookie configuration |
| `SESSION_TTL_DAYS` | `7` | Session lifetime |
| `VITE_API_BASE_URL` | `/api/v1` | Frontend API path |
| `VITE_PROXY_TARGET` | `http://127.0.0.1:8000` | Vite development proxy target |
| `CREDENTIALS_ENCRYPTION_KEY` | Required for Phase 4 | Fernet encryption key |
| `LOCAL_TARGET_ALLOWLIST` | `vulnapi:9000` | Exact bundled fixture exception |
| `REPORT_STORAGE_DIR` | `data/reports` | Report storage location |
| `REPORT_MAX_FINDINGS` | `500` | Maximum findings per report snapshot |
| `REPORT_MAX_RUNS` | `25` | Maximum test runs per report snapshot |

All actual secrets must remain in ignored environment files. Only `.env.example` should be committed.

---

## API Reference

Base path:

```text
/api/v1
```

### Error Response Format

API errors follow a consistent structure:

```json
{
  "error": {
    "code": "validation_error",
    "message": "...",
    "details": []
  }
}
```

### Endpoint Overview

| Area | Endpoints |
|---|---|
| Authentication | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Projects | `GET/POST /projects`, `GET/PATCH/DELETE /projects/{id}` |
| Targets | `GET/POST /projects/{id}/targets`, `PUT /projects/{id}/target`, `PATCH/DELETE /targets/{id}` |
| Identities | `GET/POST /projects/{id}/test-identities`, `PATCH/DELETE /test-identities/{id}` |
| Roles | `GET /roles`, `POST /projects/{id}/roles`, `PATCH/DELETE /roles/{id}` |
| Endpoints | `GET/POST /projects/{id}/endpoints`, `GET/PATCH/DELETE /endpoints/{id}`, `GET /endpoints/summary` |
| Specifications | `POST /projects/{id}/specifications/validate`, `POST /projects/{id}/specifications`, `POST /projects/{id}/specifications/text`, `GET /projects/{id}/specifications`, `GET/DELETE /specifications/{id}` |
| Credentials | `GET/PUT/DELETE /test-identities/{id}/credential` |
| Ownership | `GET/POST /projects/{id}/resource-ownership`, `PATCH/DELETE /resource-ownership/{id}` |
| Policies | `GET/POST /projects/{id}/authorization-policies`, `PATCH/DELETE /authorization-policies/{id}`, `POST /authorization-policies/{id}/rules`, `DELETE /authorization-policy-rules/{id}` |
| Test Runs | `POST /projects/{id}/test-runs`, `GET /test-runs`, `GET /test-runs/{id}`, `POST /test-runs/{id}/cancel` |
| Findings | `GET /findings`, `GET/PATCH /findings/{id}`, plus status, assignment, severity override, notes, history, retest, and correlation endpoints |
| Reports | `GET/POST /projects/{id}/reports`, `GET /projects/{id}/reports/{rid}`, `GET /projects/{id}/reports/{rid}/download` |
| Analytics | `GET /projects/{id}/analytics/summary`, `/trends`, `/comparison?runA=&runB=` |

### Additional API Behavior

- Sessions use HttpOnly cookies named `accessguard_session`.
- CSRF protection uses a double-submit token and Origin checks.
- Resource ownership is enforced on every request.
- Records that the current user does not own return `404` rather than `403`.
- Endpoint inventory pagination and filtering are handled server-side.
- Specification imports use a validation and confirmation workflow.
- Existing endpoints are not automatically deleted when a newer specification is imported.
- Credential retrieval is write-only; stored credential values are never returned.

For the detailed API reference, see [docs/API_REFERENCE.md](docs/API_REFERENCE.md).

---

## Project Structure

```text
AccessGuard/
│
├── backend/
│   ├── app/
│   │   ├── core/
│   │   ├── api/v1/
│   │   ├── bac/
│   │   ├── reporting/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── repositories/
│   │   ├── services/
│   │   └── middleware/
│   ├── alembic/
│   └── tests/
│
├── src/
│   ├── pages/
│   ├── components/
│   ├── contexts/
│   ├── services/
│   └── config/
│
├── e2e/
├── scripts/
├── vulnapi/
│
├── docs/
│   ├── API_REFERENCE.md
│   └── SECURITY_TESTING.md
│
├── ARCHITECTURE.md
├── docker-compose.yml
└── README.md
```

---

## Security & Responsible Use

AccessGuard is intended for authorized security testing and educational purposes.

Users must:

- Only assess applications they own or have explicit permission to test.
- Configure authorized targets before running assessments.
- Keep target credentials and encryption keys private.
- Never commit `.env` files, tokens, passwords, or test credentials.
- Use the bundled `vulnapi` fixture for local security testing.
- Review assessment evidence before treating a finding as confirmed.
- Follow applicable laws, policies, and responsible disclosure practices.

AccessGuard is not designed for unauthorized scanning, exploitation, or disruption of third-party systems.

For testing guidance and responsible assessment practices, see the [Security Testing Guide](docs/SECURITY_TESTING.md).

For security-sensitive issues, avoid publicly disclosing exploitable details before coordinating responsible disclosure.

---

## Contributing

Contributions, bug reports, and documentation improvements are welcome.

### Contribution Workflow

1. Fork the repository.
2. Create a dedicated feature branch.
3. Make your changes.
4. Run relevant tests, linting, and type checks.
5. Commit your changes with a descriptive message.
6. Open a pull request explaining the changes and verification performed.

### Before Submitting

- Keep changes focused and easy to review.
- Add or update tests when changing application behavior.
- Document new API endpoints and configuration options.
- Avoid committing generated reports, database files, secrets, or credentials.
- Do not introduce mock production data or fabricated security findings.

---

## Roadmap

Potential future improvements include:

- Additional test-case coverage for newly declared authorization policies.
- Role and permission analysis views.
- More comprehensive HTTP request and response inspection.
- Expanded automated and manual security testing workflows.
- Web crawling and additional endpoint discovery capabilities.
- Further assessment and reporting improvements.

The following are outside the current build's scope: internet-wide scanning, brute-force or password-spraying attacks, exploit chaining, destructive or denial-of-service methods, automated exploitation, AI-generated security conclusions, and public report sharing.

---

## License

No license information has been specified in this README. Before redistributing or reusing the project, check whether the repository contains a `LICENSE` file and follow its terms. If no license file exists, consider adding one that reflects your intentions.

---

**AccessGuard — Discover endpoints. Test permissions. Secure applications.**
