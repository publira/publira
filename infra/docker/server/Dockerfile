# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# The image of server/cmd/publira, the binary behind both long-lived Go
# processes. The container argument names the process: `server` (the default)
# answers the API and image delivery, `worker` drains the Outbox and runs
# every scheduled job. One image for both, because they are one binary.
#
# Manael (libvips / CGO) is linked in for image delivery, so the runtime is
# debian-slim with libvips rather than distroless/static, and the worker
# carries the library too. CGO cannot be cross-compiled without a matching
# toolchain, so this Dockerfile does not set GOOS/GOARCH: Buildx --platform
# must match the builder (native per-arch builds).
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

FROM golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS builder

# libvips is built from its release rather than taken from Debian, because
# Debian's libvips42t64 is built with every loader libvips has and depends on
# the library behind each: OpenEXR, ImageMagick, librsvg and libxml2, Poppler,
# OpenSlide, and more. bimg hands libvips the bytes of a stored object and lets
# it pick the loader from them, so each of those libraries parses whatever an
# upload carried. The originals it is handed are JPEG, PNG, GIF, and WebP, and
# it writes WebP and AVIF, so libvips is built with those formats alone; an
# object in any other format fails to load and Manael answers with it as
# stored. libexif applies the orientation a photo records, lcms2 converts its
# colour profile, and highway is libvips' SIMD backend. bimg includes
# vips/vips7compat.h, which libvips installs only with its deprecated
# components, off by default since 8.19. The tarball is checked against the
# SHA-256 recorded with its release tag, not against the checksum file the
# release publishes beside it, which comes from the same place as the tarball.
# renovate: datasource=github-release-attachments depName=libvips/libvips versioning=semver-coerced
ARG LIBVIPS=v8.19.0@sha256:a2eb91459bd12bbe25c5a76e186efb410f56291bec4b8939a40f80228c153464

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      meson ninja-build pkg-config xz-utils \
      libexif-dev libexpat1-dev libglib2.0-dev libheif-dev libhwy-dev \
      libjpeg62-turbo-dev liblcms2-dev libspng-dev libwebp-dev \
 && rm -rf /var/lib/apt/lists/*

RUN cd /tmp \
 && tag="${LIBVIPS%%@*}" \
 && tarball="vips-${tag#v}.tar.xz" \
 && curl -fsSL --retry 5 -O "https://github.com/libvips/libvips/releases/download/${tag}/${tarball}" \
 && echo "${LIBVIPS#*@sha256:}  ${tarball}" | sha256sum -c - \
 && mkdir /tmp/vips \
 && tar -xJf "${tarball}" -C /tmp/vips --strip-components=1 \
 && meson setup /tmp/vips/build /tmp/vips \
      --prefix=/usr/local --libdir=lib --buildtype=release \
      --auto-features=disabled \
      -Dmodules=disabled -Dexamples=false -Dcplusplus=false -Ddeprecated=true \
      -Djpeg=enabled -Dspng=enabled -Dnsgif=true -Dwebp=enabled -Dheif=enabled \
      -Dexif=enabled -Dlcms=enabled -Dhighway=enabled \
      -Dppm=false -Danalyze=false -Dradiance=false \
 && meson install -C /tmp/vips/build \
 && mkdir -p /out/lib \
 && cp -a /usr/local/lib/libvips.so.42* /out/lib/ \
 && rm -rf /tmp/vips /tmp/vips-*

WORKDIR /src

COPY server/go.mod server/go.sum ./
RUN go mod download

COPY server/ ./

# The build context carries no .git, so Go cannot stamp VCS information by
# itself and telemetry would report every image as "dev". VERSION is passed
# in and linked into internal/buildinfo instead, and PREVIOUS_RELEASE beside
# it, the release before it, which the server answers to an installed app.
ARG VERSION=dev
ARG PREVIOUS_RELEASE=

RUN CGO_ENABLED=1 go build -trimpath \
  -ldflags="-s -w -X github.com/publira/publira/server/internal/buildinfo.version=${VERSION} -X github.com/publira/publira/server/internal/buildinfo.previousRelease=${PREVIOUS_RELEASE}" \
  -o /out/publira ./cmd/publira

# The Debian release matches the builder's, because the libvips the builder
# compiled is linked against its libraries. The packages are the runtime
# libraries of the -dev packages the builder installs, and nothing else.
#
# libheif1 brings its decoder plugins only, and image delivery converts a JPEG
# to AVIF for every browser that accepts it: without an encoder plugin,
# heifsave fails and Manael answers with the original bytes, neither converted
# nor resized.
FROM debian:13.8-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

COPY --from=builder /out/lib/ /usr/local/lib/

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      libexif12 libexpat1 libglib2.0-0t64 libheif1 libheif-plugin-aomenc libhwy1t64 \
      libjpeg62-turbo liblcms2-2 libspng0 libwebp7 libwebpdemux2 libwebpmux3 \
 && rm -rf /var/lib/apt/lists/* \
 && ldconfig \
 && groupadd --gid 65532 nonroot \
 && useradd --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin nonroot

WORKDIR /app

COPY --from=builder /out/publira /app/publira

# The binary configures its listeners (PUBLIRA_PUBLIC_API_ADDR for `server`,
# PUBLIRA_WORKER_ADDR for `worker`); these are their defaults, as
# documentation metadata.
EXPOSE 8000 8003

# debian-slim has no HEALTHCHECK convention here; orchestrator probes:
#   liveness  -> GET /livez
#   readiness -> GET /readyz

USER nonroot

ENTRYPOINT ["/app/publira"]
CMD ["server"]
