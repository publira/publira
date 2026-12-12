# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Long-running Node.js service image for apps/* that are not Next.js
# (turbo prune + pnpm production install).
# Build on Debian (glibc); run on distroless — same split as web/api/publiractl.
# https://turborepo.dev/docs/guides/tools/docker
#
# Build from the repository root:
#
#   docker build \
#     -f infra/docker/node/Dockerfile \
#     --build-arg APP_NAME=email-renderer \
#     --build-arg PORT=8080 \
#     -t publira/email-renderer:local \
#     .
#
# APP_NAME is the directory name under apps/ (e.g. email-renderer).
# Package name is derived as @publira/${APP_NAME}, and the entrypoint is its
# dist/index.mjs. Next.js apps use infra/docker/web/Dockerfile instead.

# -----------------------------------------------------------------------------
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS base

# pnpm comes from its official image the way https://pnpm.io/docker adds it
# to an image built on another base: the whole of /opt/pnpm, which carries the
# node-gyp pnpm bundles beside its executables, linked onto PATH. The Debian
# image is the one whose C library matches this base. Renovate moves it on the
# same branch as the root package.json's pnpm.
COPY --from=ghcr.io/pnpm/pnpm:12.28.0@sha256:197e2c8e9860be69d4ce0f7dd1bc856673f1fa5419da3df474049daf2d74d024 /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/${bin}" "/usr/local/bin/${bin}"; done

# turbo runs as the standalone executable it publishes to the npm registry,
# one package per platform, so the build needs neither npm nor Node.js to
# install it. The tarball is checked against the integrity recorded with its
# version below before anything in it is unpacked. The `# renovate:` lines are
# what moves each `<version>@<integrity>` pin, and the root package.json pins
# the same turbo release on the same Renovate branch.
# renovate: datasource=npm depName=@turbo/linux-64
ARG TURBO_AMD64=2.11.14@sha512-AqmDeAQy8w4ABe4PQ9letFbE6OW/2VZu+O6yG9mxTPoXtc4kMR3sG6k4oJnzrt01bc7S5csVgxL80zqbp8NMOA==
# renovate: datasource=npm depName=@turbo/linux-arm64
ARG TURBO_ARM64=2.11.14@sha512-iOWbqKASlqtE0hvOAgvdxZkAeC/oeZIzkGNpwjXFHZh+VpGo83PkB5e+LHY04f0/0xxOfCTD75fQ4QCKjGk6Mw==
ARG TARGETARCH

ENV PATH="/opt/turbo/bin:${PATH}"

# fetch <package> <version>@<integrity> <directory> downloads the package's
# registry tarball, checks it, and unpacks it into the directory.
RUN set -eu; \
  apt-get update; \
  apt-get install -y --no-install-recommends ca-certificates curl; \
  rm -rf /var/lib/apt/lists/*; \
  fetch() { \
    version="${2%%@*}"; \
    sha512="$(printf '%s' "${2#*@sha512-}" | base64 -d | od -An -vtx1 | tr -d ' \n')"; \
    curl -fsSL --retry 5 -o /tmp/package.tgz \
      "https://registry.npmjs.org/$1/-/${1##*/}-${version}.tgz"; \
    echo "${sha512}  /tmp/package.tgz" | sha512sum -c -; \
    mkdir -p "$3"; \
    tar -xzf /tmp/package.tgz -C "$3" --strip-components=1; \
    rm /tmp/package.tgz; \
  }; \
  case "${TARGETARCH}" in \
    amd64) fetch @turbo/linux-64 "${TURBO_AMD64}" /opt/turbo ;; \
    arm64) fetch @turbo/linux-arm64 "${TURBO_ARM64}" /opt/turbo ;; \
    *) echo "ERROR: no turbo pinned for ${TARGETARCH}" >&2; exit 1 ;; \
  esac; \
  pnpm --version; \
  turbo --version

WORKDIR /app

# -----------------------------------------------------------------------------
FROM base AS prepare

COPY . .

ARG APP_NAME
RUN test -n "${APP_NAME}" || (echo "ERROR: APP_NAME is required (e.g. email-renderer)" >&2 && exit 1)

# Generate a partial monorepo with a pruned lockfile for the target workspace.
RUN turbo prune "@publira/${APP_NAME}" --docker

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
# The store sits in a BuildKit cache mount, as pnpm's Docker guide keeps it, so
# an install whose manifests changed takes the packages earlier builds already
# downloaded, and the store itself never becomes part of a layer.
RUN --mount=type=cache,id=pnpm,target=/var/cache/pnpm \
  pnpm install --store-dir /var/cache/pnpm --frozen-lockfile --prod --no-runtime

# -----------------------------------------------------------------------------
FROM base AS builder

ARG APP_NAME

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

RUN pnpm turbo run build --filter="@publira/${APP_NAME}"

# Collect the compiled output of every workspace package in the pruned graph, so
# the runner gets each dist/ without the sources that produced it.
RUN set -eux; \
  find apps packages -mindepth 2 -maxdepth 2 -type d -name dist \
    -exec sh -c 'mkdir -p "/dist/$(dirname "$1")" && cp -a "$1" "/dist/$1"' _ {} \;

# -----------------------------------------------------------------------------
# Normalize layout so the distroless CMD can be a fixed path (no shell / no ARG in CMD).
FROM base AS pack

ARG APP_NAME

WORKDIR /pack

COPY --from=deps /app/ ./
COPY --from=builder /dist/ ./

# Always expose the app as apps/node for a stable entrypoint under distroless.
# The depth stays the same, so the relative symlinks pnpm created still resolve.
RUN if [ "${APP_NAME}" != "node" ]; then mv "apps/${APP_NAME}" apps/node; fi

# -----------------------------------------------------------------------------
# nonroot uid/gid 65532 (matches gcr.io/distroless/*:nonroot)
# distroless publishes no versioned tags, so the image name carries the Node.js
# major and the Debian release, and the digest is the only further identifier.
# The Debian release matches the base stage: node_modules built there, and any
# native addon a dependency brings with it, run against this image's glibc.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9 AS runner

ARG PORT=8080

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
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
