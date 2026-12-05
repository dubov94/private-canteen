# Production image: the HTTP server, its runtime dependencies and the built browser
# assets. Ingestion, translation and publishing tools, development dependencies, tests
# and all content stay out; the server reads published content from the store named by
# CONTENT_STORE (the bucket in production). Node runs the TypeScript sources directly.

# Node 26.14.0 (as in .nvmrc and engines), pinned by digest for reproducible builds.
ARG NODE_IMAGE=node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c

# Browser assets: script, stylesheet, fonts, icons and licences, content-hashed into dist/.
FROM ${NODE_IMAGE} AS assets
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY scripts/build.ts scripts/
COPY src/client src/client
COPY src/shared src/shared
RUN node scripts/build.ts

# Runtime dependencies only, from the lockfile.
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

FROM ${NODE_IMAGE}
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
# The server needs only Node: drop the package managers the base image bundles.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY package.json ./
COPY --from=dependencies /app/node_modules node_modules
COPY src/shared src/shared
COPY src/publication src/publication
COPY src/server src/server
COPY --from=assets /app/dist dist
# Files stay owned by root and read-only to the server's unprivileged user.
USER node
EXPOSE 8080
# Exec form: Node is PID 1 and receives SIGTERM, on which the server closes gracefully.
CMD ["node", "src/server/main.ts"]
