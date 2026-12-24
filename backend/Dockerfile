# AccessGuard backend — FastAPI + Alembic.
#
# Runs as a non-root user. Migrations are applied on startup (see CMD), which
# is additive-only: `alembic upgrade head` never drops or resets a database.

FROM python:3.12-slim

# uv installs from the committed lock file; installed from PyPI so the image
# needs only Docker Hub and PyPI, no extra registries.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

RUN pip install --no-cache-dir "uv==0.13.13"

# Non-root runtime user.
RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --shell /usr/sbin/nologin app

WORKDIR /app

# Dependency layer first: source edits do not re-resolve the lock file.
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache

# Application code only. `.env*` is docker-ignored, so the container is
# configured purely through the environment (compose supplies it).
COPY backend/alembic.ini ./
COPY backend/alembic ./alembic
COPY backend/app ./app

# Report artifacts (PDF/HTML/JSON snapshots) are written here at runtime by
# the non-root user. compose mounts the named volume `reportdata` here so
# generated reports survive container recreation.
RUN mkdir -p /app/data/reports && chown -R app:app /app/data

# Make the virtualenv's binaries (alembic, uvicorn, python) the default.
ENV PATH="/app/.venv/bin:$PATH"

USER app

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"

# Apply migrations, then serve. `alembic upgrade head` only moves forward to
# the latest revision — it never drops, resets, or recreates data.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
