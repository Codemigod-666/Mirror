# Builds the web app and serves it with Caddy, which also routes to the services.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps ./apps
COPY deploy/compress.mjs ./deploy/
RUN npm ci --workspace=@mirro/web --include-workspace-root=false --no-audit --no-fund
# Not a secret: the browser needs it. Without a valid key the live canvas goes blank after 5 seconds.
ARG VITE_TLDRAW_LICENSE_KEY=
RUN VITE_TLDRAW_LICENSE_KEY="$VITE_TLDRAW_LICENSE_KEY" npm run build -w @mirro/web
# compressed once here, as small as possible, instead of on every request
RUN node deploy/compress.mjs apps/web/dist

FROM caddy:2
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
