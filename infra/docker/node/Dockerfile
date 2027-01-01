# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Long-running Node.js service image for a workspace package that is not a
# Next.js app (turbo prune + pnpm production install).
# Build on Debian (glibc); run on distroless — same split as web/api/publiractl.
# https://turborepo.dev/docs/guides/tools/docker
#
# Build from the repository root:
#
#   docker build \
#     -f infra/docker/node/Dockerfile \
#     --build-arg APP_PATH=apps/email-renderer \
#     --build-arg PORT=8080 \
#     -t publira/email-renderer:local \
#     .
#
# APP_PATH is the package's directory from the repository root, one directory
# deep in a workspace group (e.g. apps/email-renderer, emulators/stripe). Its
# name is read from its package.json, and the entrypoint is its dist/index.mjs.
# Next.js apps use infra/docker/web/Dockerfile instead.

# -----------------------------------------------------------------------------
FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base

# pnpm comes from its official image the way https://pnpm.io/docker adds it
# to an image built on another base: the whole of /opt/pnpm, which carries the
# node-gyp pnpm bundles beside its executables, linked onto PATH. The Debian
# image is the one whose C library matches this base. Renovate moves it on the
# same branch as the root package.json's pnpm.
COPY --from=ghcr.io/pnpm/pnpm:12.31.0@sha256:e995993dd0438c025b50b4aa23206755956c391793a3ee3ad84afe34e843a881 /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/${bin}" "/usr/local/bin/${bin}"; done

WORKDIR /app

# -----------------------------------------------------------------------------
FROM base AS prepare

COPY . .

# turbo is a devDependency of the root package.json, so pnpm installs it from
# the lockfile, which records the integrity of every tarball it fetches; the
# filter leaves the workspace packages' dependencies out. The store sits in a
# BuildKit cache mount, as pnpm's Docker guide keeps it, so every install of
# this build, and of the builds after it, takes the packages already
# downloaded, and the store itself never becomes part of a layer.
RUN --mount=type=cache,id=pnpm,target=/var/cache/pnpm \
  pnpm install --store-dir /var/cache/pnpm --frozen-lockfile --no-runtime --filter @publira/monorepo

# Below the install, which is the same for every package.
ARG APP_PATH
RUN test -f "${APP_PATH}/package.json" || (echo "ERROR: APP_PATH must name a package's directory (e.g. apps/email-renderer)" >&2 && exit 1)

# Generate a partial monorepo with a pruned lockfile for the target workspace.
RUN pnpm turbo prune "$(node -p 'require(`./${process.env.APP_PATH}/package.json`).name')" --docker

# -----------------------------------------------------------------------------
# Runtime dependency tree. Installed from the manifests alone, so the layer is
# reused whenever only source changes, and dev-only packages never reach the runner.
#
# There is no standalone output to fall back on here, the way the Next.js role
# has one: the runner gets this tree plus each workspace package's dist/, and
# nothing else. Anything the compiled output imports at runtime therefore has
# to sit in a `dependencies` field — a devDependencies entry, or an unmet
# peerDependency, disappears under --prod and the container dies on
# `Cannot find package`.
FROM base AS deps

COPY --from=prepare /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/var/cache/pnpm \
  pnpm install --store-dir /var/cache/pnpm --frozen-lockfile --prod --no-runtime

# -----------------------------------------------------------------------------
FROM base AS builder

ARG APP_PATH

# Install dependencies first (they change less often than source)
COPY --from=prepare /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/var/cache/pnpm \
  pnpm install --store-dir /var/cache/pnpm --frozen-lockfile --no-runtime

# Source files for the pruned workspace graph
COPY --from=prepare /app/out/full/ .

# The message catalogs live at the repository root, outside the pnpm workspace, so
# `turbo prune` leaves them behind. @publira/email-templates and @publira/i18n/catalog
# import them relatively and bundle them into dist, which is why they are only
# needed at build time.
COPY --from=prepare /app/locales ./locales

RUN pnpm turbo run build --filter="./${APP_PATH}"

# Collect the compiled output of every workspace package in the pruned graph, so
# the runner gets each dist/ without the sources that produced it.
RUN set -eux; \
  find "${APP_PATH%/*}" packages -mindepth 2 -maxdepth 2 -type d -name dist \
    -exec sh -c 'mkdir -p "/dist/$(dirname "$1")" && cp -a "$1" "/dist/$1"' _ {} \;

# -----------------------------------------------------------------------------
# Normalize layout so the distroless CMD can be a fixed path (no shell / no ARG in CMD).
FROM base AS pack

ARG APP_PATH

WORKDIR /pack

COPY --from=deps /app/ ./
COPY --from=builder /dist/ ./

# Always expose the package as apps/node for a stable entrypoint under
# distroless. The depth stays the same, so the relative symlinks pnpm created
# still resolve.
RUN mkdir -p apps && mv "${APP_PATH}" apps/node

# -----------------------------------------------------------------------------
# nonroot uid/gid 65532 (matches gcr.io/distroless/*:nonroot)
# distroless publishes no versioned tags, so the image name carries the Node.js
# major and the Debian release, and the digest is the only further identifier.
# The Debian release matches the base stage: node_modules built there, and any
# native addon a dependency brings with it, run against this image's glibc.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661 AS runner

ARG PORT=8080

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=${PORT}

COPY --from=pack --chown=65532:65532 /pack ./

EXPOSE ${PORT}

# distroless has no shell/wget; configure HTTP probes in the orchestrator:
#   liveness  -> GET /livez
#   readiness -> GET /readyz
# A Compose healthcheck runs node itself instead:
#   /nodejs/bin/node -e "fetch('http://127.0.0.1:<PORT>/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Image entrypoint is /nodejs/bin/node; path is normalized to apps/node in the pack stage.
CMD ["apps/node/dist/index.mjs"]
