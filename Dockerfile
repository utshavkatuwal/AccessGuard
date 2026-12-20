# AccessGuard frontend.
#
# Stage 1 builds the SPA with Node; stage 2 serves it with a non-root nginx
# that proxies /api and /health to the `backend` service. The browser only
# ever talks to this origin, which is what keeps the SameSite=Lax session
# cookie same-site — see README, "Why the frontend proxies /api".

FROM node:24-alpine AS build
WORKDIR /app

# Dependency layer first: editing source does not re-run npm ci.
COPY package.json package-lock.json ./
