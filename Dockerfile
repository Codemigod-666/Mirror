# One image recipe for every Node service: docker build --build-arg APP=api .
FROM node:24-slim
ARG APP
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps ./apps
RUN test -n "$APP" && npm ci --workspace=@mirro/$APP --include-workspace-root=false --no-audit --no-fund && npm cache clean --force
WORKDIR /app/apps/$APP
USER node
CMD ["/app/node_modules/.bin/tsx", "src/server.ts"]
