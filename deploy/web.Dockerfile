# Builds the web app and serves it with Caddy, which also routes to the services.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps ./apps
RUN npm ci --workspace=@mirro/web --include-workspace-root=false --no-audit --no-fund
RUN npm run build -w @mirro/web

FROM caddy:2
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
