# syntax=docker/dockerfile:1
# HDS Node backend image (plan 102), from `infra/dev-deploy/templates/Dockerfile.node-service`.
#
# Differs from the template in one way: this repo HAS a build step (TypeScript to `dist/`, `npm run build`, also
# run by the root `prepare` script). So the deps stage installs everything, builds, then prunes devDependencies,
# and the runtime stage ships `dist/` instead of `src/`. Entry: `node dist/httpMain.js` (`hds-mcp-http`).


# ---------------------------------------------------------------------------
# Base image is DIGEST-PINNED and must not float (see the template for why).
# Node 24.24.0 on Debian 13 trixie (2026-12-07 security release; B-2026-12-14-18 moved the image off Debian 12
# bookworm, whose slim image kept fixable libc, pam, util-linux and zlib findings).
# Keep NODE_VERSION in `.github/workflows/build-image.yml` equal to this version.
# Re-pin with: docker buildx imagetools inspect node:24.24.0-trixie-slim
# ---------------------------------------------------------------------------
ARG NODE_IMAGE=node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7

# --- deps + build -----------------------------------------------------------
FROM ${NODE_IMAGE} AS deps

# git: dependencies are git URLs (hds-observability-js), built by their own `prepare`.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.json tsconfig.build.json ./
COPY src ./src

# Lockfile `resolved` URLs are git+ssh; the repos are public, so rewrite to https and no deploy key is needed.
# `npm ci` runs the root `prepare` (= `npm run build`), which needs the devDependencies; prune them afterwards.
RUN git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" \
 && git config --global url."https://github.com/".insteadOf "git@github.com:" \
 && npm ci \
 && test -f dist/httpMain.js \
 && npm prune --omit=dev

# --- runtime ----------------------------------------------------------------
FROM ${NODE_IMAGE}

# Runtime hardening (B-2026-12-14-18): Debian security updates published after the base digest are applied at
# build time, and npm, npx and corepack are removed (the npm bundled in the base image ships a vulnerable `tar`).
# The service starts with `node`; `dokku run hds-mcp npm ...` is therefore unavailable, use `node`.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# herokuish parity: the process runs as uid/gid 32767.
RUN groupadd -g 32767 app && useradd -u 32767 -g 32767 -d /app -M app

WORKDIR /app
ENV NODE_ENV=production \
    HOME=/app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/dist ./dist
# Read at runtime: `dist/server.js` reads ../package.json for name and version (/status, MCP server info).
COPY package.json ./
# Deploy-time healthcheck on /status (B-2026-10-02-4): Dokku reads app.json only from the image WORKDIR.
COPY app.json ./

# Nothing is written under /app at runtime (logs go to stderr). /app/data exists for parity with the other
# services, in case a storage mount is ever added.
RUN mkdir -p /app/data/logs && chown -R 32767:32767 /app/data

ARG SOURCE_COMMIT=unknown
ARG IMAGE_VERSION=unknown
ARG BUILD_DATE=unknown
ENV SOURCE_COMMIT=${SOURCE_COMMIT} \
    IMAGE_VERSION=${IMAGE_VERSION} \
    BUILD_DATE=${BUILD_DATE}

# Read by the deploy-time skew assertions (plan 102): the running container's
# revision label must equal the commit the tag points at.
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} \
      org.opencontainers.image.version=${IMAGE_VERSION} \
      org.opencontainers.image.source=https://github.com/healthdatasafe

USER 32767

# PER-APP: the port the service listens on. httpMain reads PORT; ENV makes the image default agree with EXPOSE.
# Keep `dokku ports:set hds-mcp http:80:7450 https:443:7450` in agreement.
ARG PORT=7450
ENV PORT=${PORT}
EXPOSE ${PORT}

CMD ["node", "dist/httpMain.js"]
