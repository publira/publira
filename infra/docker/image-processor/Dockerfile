# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# The image of publira-image-processor, the image processing service in
# image-server/: a Rust binary with its native codecs linked in. The codecs
# are the ones `cargo test` runs on, because Cargo builds them, from the
# releases native.env pins and the sources its crates carry; nothing here
# installs a codec from Debian.
#
# Like the server's CGO, the C and C++ of the codecs are not cross-compiled:
# Buildx --platform must match the builder (native per-arch builds).
#
# Build from the repository root:
#
#   docker build \
#     -f infra/docker/image-processor/Dockerfile \
#     -t publira/image-processor:local \
#     .
#
#   docker run --rm -p 8090:8090 publira/image-processor:local

FROM rust:1.100.1-trixie@sha256:d8efef4176c256ac3b3a94cb964ce570e37906df5a818b4e8a0993a886b5932f AS builder

# cargo-auditable records the crates of Cargo.lock in the binary. The release
# scan and the SBOM of the image read them from there, and see no crate, nor
# the native library a crate carries, in a binary built without it.
# renovate: datasource=github-release-attachments depName=rust-secure-code/cargo-auditable
ARG CARGO_AUDITABLE_AMD64=v0.7.8@sha256:b45933cd4e6ad7be0b70bf62de81efd7ff33c6d254bfba059137aa0a6a9b6783
# renovate: datasource=github-release-attachments depName=rust-secure-code/cargo-auditable
ARG CARGO_AUDITABLE_ARM64=v0.7.8@sha256:a5c316bafde3585b85c55c568dbb9153f144f7dbbaa6c663c2a9037e3df66fe9

ARG TARGETARCH

RUN case "${TARGETARCH}" in \
      amd64) pin="${CARGO_AUDITABLE_AMD64}" triple=x86_64-unknown-linux-gnu ;; \
      arm64) pin="${CARGO_AUDITABLE_ARM64}" triple=aarch64-unknown-linux-gnu ;; \
      *) echo "ERROR: no cargo-auditable is pinned for ${TARGETARCH}" >&2 && exit 1 ;; \
    esac \
 && cd /tmp \
 && tarball="cargo-auditable-${triple}.tar.xz" \
 && curl -fsSL --retry 5 -O "https://github.com/rust-secure-code/cargo-auditable/releases/download/${pin%%@*}/${tarball}" \
 && echo "${pin#*@sha256:}  ${tarball}" | sha256sum -c - \
 && tar -xJf "${tarball}" -C /usr/local/bin --strip-components=1 --no-same-owner "cargo-auditable-${triple}/cargo-auditable" \
 && rm "${tarball}"

RUN apt-get update \
 && apt-get install -y --no-install-recommends cmake jq libclang-dev nasm \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /src

# Without rust-toolchain.toml, which would have rustup download the toolchain
# it names rather than build with the one this image carries.
COPY image-server/Cargo.toml image-server/Cargo.lock ./
COPY image-server/crates/ ./crates/

RUN CARGO_PROFILE_RELEASE_STRIP=symbols \
  cargo auditable build --release --locked --package publira-image-processor

COPY LICENSE /tmp/LICENSE
COPY infra/docker/image-processor/licenses.sh /tmp/licenses.sh
RUN bash /tmp/licenses.sh /tmp/LICENSE /out/licenses

# The Debian release matches the builder's. `cc` is the distroless image with
# libstdc++, which libheif, libde265, and libjxl are written against, beside the
# glibc every Rust binary links and the CA certificates the trace exporter checks
# a collector with.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd

WORKDIR /app

COPY --from=builder /src/target/release/publira-image-processor /app/publira-image-processor
COPY --from=builder /out/licenses/ /app/licenses/

# The default of PUBLIRA_IMAGE_PROCESSOR_ADDR, as documentation metadata.
EXPOSE 8090

# Orchestrator probes:
#   liveness  -> GET /livez
#   readiness -> GET /readyz

USER nonroot

ENTRYPOINT ["/app/publira-image-processor"]
