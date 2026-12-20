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

# Make the virtualenv's binaries (alembic, uvicorn, python) the default.
ENV PATH="/app/.venv/bin:$PATH"
