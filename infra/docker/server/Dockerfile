# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# The image of server/cmd/publira, the binary behind both long-lived Go
# processes. The container argument names the process: `server` (the default)
# answers the API and image delivery, `worker` drains the Outbox and runs
# every scheduled job. One image for both, because they are one binary.
#
# Build from the repository root:
#
#   docker build \
#     -f infra/docker/server/Dockerfile \
#     -t publira/publira:local \
#     .
#
#   docker run --rm publira/publira:local          # publira server
#   docker run --rm publira/publira:local worker   # publira worker

# Go cross-compiles, so the build stage runs on the builder's own architecture
# whichever one the image is for.
FROM --platform=$BUILDPLATFORM golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS builder

WORKDIR /src

COPY server/go.mod server/go.sum ./
RUN go mod download

COPY server/ ./

# Inherit BuildKit automatic platform ARGs (do not set defaults — they override --platform).
ARG TARGETOS
ARG TARGETARCH

# The build context carries no .git, so Go cannot stamp VCS information by
# itself and telemetry would report every image as "dev". VERSION is passed
# in and linked into internal/buildinfo instead, and PREVIOUS_RELEASE beside
# it, the release before it, which the server answers to an installed app.
ARG VERSION=dev
ARG PREVIOUS_RELEASE=

RUN CGO_ENABLED=0 GOOS="${TARGETOS}" GOARCH="${TARGETARCH}" \
  go build -trimpath \
  -ldflags="-s -w -X github.com/publira/publira/server/internal/buildinfo.version=${VERSION} -X github.com/publira/publira/server/internal/buildinfo.previousRelease=${PREVIOUS_RELEASE}" \
  -o /out/publira ./cmd/publira

# Named by its Debian release rather than the unsuffixed `static` alias, so a
# new Debian release cannot change the runtime under an unchanged tag.
# distroless publishes no versioned tags, so the digest is the only further
# identifier.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5

WORKDIR /app

COPY --from=builder /out/publira /app/publira

# The binary configures its listeners (PUBLIRA_PUBLIC_API_ADDR for `server`,
# PUBLIRA_WORKER_ADDR for `worker`); these are their defaults, as
# documentation metadata.
EXPOSE 8000 8003

# No HEALTHCHECK: which processes to ask is the container's choice.
# Orchestrator probes:
#   liveness  -> GET /livez
#   readiness -> GET /readyz
# A healthcheck run inside the container asks the binary itself:
#   ["/app/publira", "healthcheck", "server"]

USER nonroot

ENTRYPOINT ["/app/publira"]
CMD ["server"]
