# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Next.js monorepo image (turbo prune + standalone).
# Build on Debian (glibc); run on distroless — same split as api/publiractl.
# https://turborepo.dev/docs/guides/tools/docker
#
# Build from the repository root:
#
#   docker build \
#     -f infra/docker/web/Dockerfile \
#     --build-arg APP_NAME=web-admin \
#     --build-arg PORT=4000 \
#     -t publira/web-admin:local \
#     .
#
# APP_NAME is the directory name under apps/ (e.g. web-admin, web-storefront, web-platform).
# Package name is derived as @publira/${APP_NAME}.

# -----------------------------------------------------------------------------
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS base

# pnpm and turbo run as the standalone executables they publish to the npm
# registry, so the build needs neither npm nor Node.js to install them. Each
# tarball is checked against the integrity recorded with its version below
# before anything in it is unpacked; pnpm's executable reads the dist/ tree
# of the `pnpm` package beside it. The `# renovate:` lines are what moves
# each `<version>@<integrity>` pin, and the root package.json pins the same
# pnpm and turbo releases on the same Renovate branch.
# renovate: datasource=npm depName=pnpm
ARG PNPM=12.27.0@sha512-SaJ0zwzUs2dLTwPAifaGzXQ3CD019DkxRvkmLBs7t87eGHQ7hJtNKMSLaTlSWX6PWdoCEVxTFCtpHjjoUgiNBQ==
# renovate: datasource=npm depName=@pnpm/exe.linux-x64
ARG PNPM_EXE_AMD64=12.27.0@sha512-snwNGnf2vyO+dcy01wHj7ePcGOXavm7QCGAhpzcfW1FLkmHN7a2M3LD2nQtQSrmbXmboB9+JkUDjqHk1xREAdw==
# renovate: datasource=npm depName=@pnpm/exe.linux-arm64
ARG PNPM_EXE_ARM64=12.27.0@sha512-iBQitL8yHMgHSZq0hv0TLnceMl+Yk6WpbvPfuPFaRbIZb1NG6a7Hx+NXSYtea1N7fiLP7zIYeGU1CGSNTjKeJA==
# renovate: datasource=npm depName=@turbo/linux-64
ARG TURBO_AMD64=2.11.14@sha512-AqmDeAQy8w4ABe4PQ9letFbE6OW/2VZu+O6yG9mxTPoXtc4kMR3sG6k4oJnzrt01bc7S5csVgxL80zqbp8NMOA==
# renovate: datasource=npm depName=@turbo/linux-arm64
ARG TURBO_ARM64=2.11.14@sha512-iOWbqKASlqtE0hvOAgvdxZkAeC/oeZIzkGNpwjXFHZh+VpGo83PkB5e+LHY04f0/0xxOfCTD75fQ4QCKjGk6Mw==
ARG TARGETARCH

ENV PATH="/opt/pnpm:/opt/turbo/bin:${PATH}"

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
    amd64) fetch @pnpm/exe.linux-x64 "${PNPM_EXE_AMD64}" /opt/pnpm; \
           fetch @turbo/linux-64 "${TURBO_AMD64}" /opt/turbo ;; \
    arm64) fetch @pnpm/exe.linux-arm64 "${PNPM_EXE_ARM64}" /opt/pnpm; \
           fetch @turbo/linux-arm64 "${TURBO_ARM64}" /opt/turbo ;; \
    *) echo "ERROR: no pnpm or turbo pinned for ${TARGETARCH}" >&2; exit 1 ;; \
  esac; \
  fetch pnpm "${PNPM}" /tmp/pnpm; \
  mv /tmp/pnpm/dist /opt/pnpm/dist; \
  rm -rf /tmp/pnpm; \
  pnpm --version; \
  turbo --version

WORKDIR /app

# -----------------------------------------------------------------------------
FROM base AS prepare

COPY . .

ARG APP_NAME
RUN test -n "${APP_NAME}" || (echo "ERROR: APP_NAME is required (e.g. web-admin)" >&2 && exit 1)

# Generate a partial monorepo with a pruned lockfile for the target workspace.
RUN turbo prune "@publira/${APP_NAME}" --docker

# -----------------------------------------------------------------------------
FROM base AS builder

ARG APP_NAME

# Install dependencies first (they change less often than source)
COPY --from=prepare /app/out/json/ .
RUN pnpm install --frozen-lockfile --no-runtime

# Source files for the pruned workspace graph
COPY --from=prepare /app/out/full/ .

# The message catalogs live at the repository root, outside the pnpm workspace, so
# `turbo prune` leaves them behind. @publira/i18n/catalog imports them relatively
# and bundles them at build time.
COPY --from=prepare /app/locales ./locales

# Some apps do not ship a public/ directory; standalone COPY still expects it.
RUN mkdir -p "apps/${APP_NAME}/public"

# Optional: enable Turborepo Remote Cache during the image build
# ARG TURBO_TEAM
# ENV TURBO_TEAM=$TURBO_TEAM
# ARG TURBO_TOKEN
# ENV TURBO_TOKEN=$TURBO_TOKEN

RUN pnpm turbo run build --filter="@publira/${APP_NAME}"

# -----------------------------------------------------------------------------
# Normalize layout so the distroless CMD can be a fixed path (no shell / no ARG in CMD).
FROM base AS pack

ARG APP_NAME

WORKDIR /pack

COPY --from=builder /app/apps/${APP_NAME}/.next/standalone ./
COPY --from=builder /app/apps/${APP_NAME}/.next/static ./apps/${APP_NAME}/.next/static
COPY --from=builder /app/apps/${APP_NAME}/public ./apps/${APP_NAME}/public

# Always expose the app as apps/web for a stable entrypoint under distroless.
RUN if [ "${APP_NAME}" != "web" ]; then mv "apps/${APP_NAME}" apps/web; fi

# -----------------------------------------------------------------------------
# nonroot uid/gid 65532 (matches gcr.io/distroless/*:nonroot)
# distroless publishes no versioned tags, so the image name carries the Node.js
# major and the Debian release, and the digest is the only further identifier.
# The Debian release matches the base stage: node_modules built there, and any
# native addon a dependency brings with it, run against this image's glibc.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9 AS runner

ARG PORT=3000
# Re-declare for ENV (APP_NAME is only needed as cache namespace, not path)
ARG APP_NAME

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=${PORT}
# Redis cache key namespace of @publira/next-cache-handlers
ENV PNCH_CACHE_APP=${APP_NAME}

COPY --from=pack --chown=65532:65532 /pack ./

EXPOSE ${PORT}

# distroless has no shell/wget; configure HTTP probes in the orchestrator:
#   liveness  -> GET /livez
#   readiness -> GET /readyz
# A Compose healthcheck runs node itself instead:
#   /nodejs/bin/node -e "fetch('http://127.0.0.1:<PORT>/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Image entrypoint is /nodejs/bin/node; path is normalized to apps/web in the pack stage.
CMD ["apps/web/server.js"]
