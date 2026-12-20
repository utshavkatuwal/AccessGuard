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
