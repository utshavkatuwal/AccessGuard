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
RUN npm ci

COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src

# Relative API path, baked in at build time. `.env*` is docker-ignored, so
# this value — not a host file — decides where the built app talks.
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# nginx-unprivileged runs its workers as uid 101 (no root anywhere).
FROM nginxinc/nginx-unprivileged:alpine AS serve

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

# Container port 8080 — unprivileged users cannot bind 80.
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
