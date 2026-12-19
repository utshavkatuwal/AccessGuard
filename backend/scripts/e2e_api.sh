#!/usr/bin/env bash
# Boot the AccessGuard API for end-to-end tests.
#
# Uses the isolated accessguard_e2e database (never the dev database), applies
# migrations, then serves the API on 127.0.0.1:8001 for Playwright's webServer.
#
# Usage:  bash backend/scripts/e2e_api.sh     (from the repo root)
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=".env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "backend/.env is missing — run 'uv run scripts/dev_db.py init' first." >&2
  exit 1
fi

BASE_URL=$(grep '^DATABASE_URL=' "$ENV_FILE" | cut -d= -f2-)
if [[ -z "$BASE_URL" ]]; then
  echo "DATABASE_URL is not set in backend/.env" >&2
  exit 1
fi

# Point the URL at the dedicated e2e database.
E2E_URL=$(printf '%s' "$BASE_URL" | sed -E 's#/(accessguard|accessguard_test)(\?.*)?$#/accessguard_e2e\2#')
if [[ "$E2E_URL" == "$BASE_URL" ]]; then
  E2E_URL="${BASE_URL%/*}/accessguard_e2e"
fi
export DATABASE_URL="$E2E_URL"

# Ensure the cluster is up, the e2e database exists, and the schema is current.
uv run scripts/dev_db.py ensure
uv run scripts/dev_db.py ensure-db accessguard_e2e
uv run alembic upgrade head

exec uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
