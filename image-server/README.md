# image-server

A Cargo workspace that converts images by calling each native codec directly, and serves the conversions from a process of its own. Nothing calls that process yet: image delivery in `publira server` converts through Manael and libvips.

| Crate | What it is |
| --- | --- |
| [`publira-image-codec`](crates/codec) | `convert`: decodes an original, scales it down, and encodes the rendition |
| [`publira-image-processor`](crates/processor) | [The service](#the-service): converts images over ConnectRPC |
| [`publira-image-native-sys`](crates/native-sys) | Builds libjpeg-turbo and libheif and generates their bindings |

## Conversions

`convert(original, content_type, &transform, &limits, &cancellation)` returns the encoded rendition with its size, or a typed `Error`.

| Original | WebP | AVIF |
| -------- | ---- | ---- |
| JPEG     | Yes  | Yes  |
| PNG      | Yes  | No   |
| GIF      | Yes  | No   |

- The decoder is chosen by the declared content type, and only when the bytes are in that format too. Every other type is refused.
- `Transform` names the output format, a width, a height, and a quality. The image is scaled down to fit both sides, keeping its aspect ratio, and never enlarged. The default quality is 90 for WebP and 60 for AVIF.
- The orientation an image records is applied to its pixels.
- An RGB color profile is carried over. CMYK is converted to sRGB, through the embedded profile or, without one, through [`cmyk.icm`](crates/codec/profiles/cmyk.icm), the public domain profile libvips falls back to.
- An animated GIF or PNG is not converted: it is `Error::Animated`, and image delivery serves such an original as it is stored.
- `Limits` bounds the size of the original, its width, height, and pixel count, the memory it is decoded into, and the size of the rendition. The defaults follow the upload limits of the server.
- A conversion runs on the calling thread and starts none.
- `Cancellation` stops a conversion from another thread, between its steps and partway through encoding a WebP. Decoding, resizing, and encoding an AVIF each run to their end.

## The service

`publira-image-processor` serves `publira.image.v1.ImageConverterService/ConvertImage`, defined in [`converter.proto`](../proto/publira/image/v1/converter.proto) with what it takes, what it returns, and the error each failure is answered with. Callers use the Connect protocol in binary Protobuf over HTTP/1.1, as `publira worker` calls `email-renderer`.

It is a process of its own so that neither the native codecs, with the [licenses](#native-libraries) they come under, nor a crash of one of them is part of `publira server`. It resolves no tenant, holds no credentials, and reaches for nothing but the trace collector: whatever a conversion needs arrives in the request. It authenticates no caller, so keep it on the network of the processes that call it, and never behind the edge.

```bash
(cd image-server && cargo run --package publira-image-processor)

# In another terminal, from the repository root
echo "{\"original\": \"$(base64 -w 0 image-server/fixtures/originals/photo.jpg)\",
  \"contentType\": \"image/jpeg\", \"format\": \"OUTPUT_FORMAT_WEBP\", \"width\": 200}" |
  pnpm --silent buf curl --protocol connect --schema proto --data @- \
    http://localhost:8090/publira.image.v1.ImageConverterService/ConvertImage |
  jq -r .image | base64 -d > photo.webp
```

`GET /livez` answers `200 ok`, and `GET /readyz` `200` with `{"status":"ok","checks":{}}`: the service depends on nothing, so it is ready as soon as it listens.

Every release publishes it as `ghcr.io/publira/image-processor`, built by [`infra/docker/image-processor/Dockerfile`](../infra/docker/image-processor/Dockerfile).

### Environment variables

A variable that is unset or blank keeps its default. The service does not start with a value it cannot use.

| Variable | Default | What it sets |
| --- | --- | --- |
| `PUBLIRA_IMAGE_PROCESSOR_ADDR` | `0.0.0.0:8090` | The IP address and the port to listen on |
| `PUBLIRA_IMAGE_PROCESSOR_MAX_ORIGINAL_BYTES` | `20971520` | The largest original |
| `PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY` | The CPUs available | The conversions that run at once, each on a thread of its own |
| `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` | `32` | The requests held beyond those |
| `PUBLIRA_IMAGE_PROCESSOR_REQUEST_TIMEOUT_SECONDS` | `30` | How long a request may take, from its headers to its rendition, and how long a caller may stop reading its answer |
| `PUBLIRA_LOG_FORMAT` | `text` | `text`, or `json` for one object per line |
| `PUBLIRA_LOG_LEVEL` | `info` | The lowest level written: `debug`, `info`, `warn`, or `error` |

Tracing takes the variables [`publira server`](../server/README.md#distributed-tracing-opentelemetry) takes, `PUBLIRA_TRACING_ENABLED` first, and exports over `http/protobuf` alone. The service reports as `publira-image-processor`, continues the W3C trace context of the caller, and records a span for the request, its wait for a slot, and its conversion.

### What a request may cost

A request takes a place before its body is read, and keeps it until its rendition has been sent, so the memory of the service is at most the sum of:

- 1.5 GiB for each of `CONCURRENCY`, which is what the largest image accepted, 40 million pixels, takes as an AVIF of the highest qualities. A page of 6 million pixels takes about a tenth of that.
- Twice `MAX_ORIGINAL_BYTES`, or twice a rendition of up to 20 MiB, for each of `CONCURRENCY` + `QUEUE_DEPTH`.

Set `CONCURRENCY` from the memory of the container as well as from its CPUs.

A caller that hangs up and a request past its lifetime stop their conversion. The slot is free once the step the conversion is in is over, which for an AVIF of the largest images takes several seconds: until then the conversion still counts against `CONCURRENCY`.

### When it stops

On SIGTERM or SIGINT the service takes no more connections and finishes the requests it holds, the queued ones included. What is left after 24 seconds is answered `unavailable`, and the process ends within 30 seconds.

A native codec that crashes ends the process. Every request it held, converting or queued, loses its connection without an answer, and the service is ready again once whatever runs it has started it again; nothing has to be recovered. A Rust panic in a conversion is caught, and fails that request alone with `internal`.

### Differences from image delivery today

The tests hold the conversions to what image delivery makes of the same originals. These differ:

- A truncated or corrupt original is an error. libvips fills the missing part of a JPEG with gray.
- An AVIF of an original that records an orientation is upright. libvips turns the pixels and records the orientation again, which turns the image twice.
- EXIF and XMP metadata is not copied.
- Colors are weighted by their alpha when an image with transparency is resized, so the color of a transparent pixel does not show at an edge.
- A scaled-down image differs by a value or two of 255 per channel on average, because the two resize by different arithmetic.
- An AVIF may be wider or taller than 16384 pixels, where libvips stops.

## Native libraries

Cargo builds every native library from a pinned source and links it statically, so the Dev Container, CI, and an image build get the same versions by running Cargo, and none of them uses a library of its distribution.

| Library | Pinned by | License |
| --- | --- | --- |
| [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo) | [`native.env`](crates/native-sys/native.env), with the SHA-256 of its release | IJG and BSD-3-Clause |
| [libheif](https://github.com/strukturag/libheif) | [`native.env`](crates/native-sys/native.env), with the SHA-256 of its release | LGPL-3.0 |
| [libaom](https://aomedia.googlesource.com/aom) | The `libaom-sys` crate, which carries its source | BSD-2-Clause |
| [libwebp](https://chromium.googlesource.com/webm/libwebp) | The `libwebp-sys` crate, which carries its source | BSD-3-Clause |
| [Little CMS](https://github.com/mm2/Little-CMS) | The `lcms2-sys` crate, which carries its source | MIT |

PNG and GIF are decoded by the `png` and `gif` crates, which are Rust.

Every license above allows the library to be linked into this program and redistributed with it, on the condition that its notice goes along. What each asks beyond that:

- libheif is under the LGPL and linked statically, so whoever distributes a program built from this workspace has to say that it uses libheif, hand over the text of the license, and let its recipients relink it with a changed libheif. This source and [`native.env`](crates/native-sys/native.env) are what the last takes. Only the library is linked, not the sample programs, which are under the MIT license.
- libjpeg-turbo's IJG license asks for the statement that the software is based in part on the work of the Independent JPEG Group.
- libaom and libwebp come with a patent grant, a `PATENTS` file that goes along with the license. AVIF is written by libaom alone: no HEVC codec, whose patents are licensed separately, is built into libheif.

The release image carries the notices of these libraries, of every crate, and of the Rust standard library in `/app/licenses`, whose `README` holds the statements for libheif and libjpeg-turbo. [`licenses.sh`](../infra/docker/image-processor/licenses.sh) collects them from the sources of the build.

`pnpm scan:dependencies` looks for advisories against the releases `native.env` pins as well as the crates.

## Building and testing

The build needs the Rust toolchain [`rust-toolchain.toml`](rust-toolchain.toml) names, `cmake`, `curl`, `tar`, a C and C++ compiler, libclang, and, on x86-64, `nasm`. The Dev Container has all of them. It downloads the two releases `native.env` pins.

```bash
pnpm test:image-server   # cargo test
pnpm lint:image-server   # cargo fmt --check and Clippy
pnpm scan:cargo-licenses # the licenses of the crates in Cargo.lock
```

`unsafe` is denied across the workspace and allowed only in the modules that wrap a native codec, where Clippy requires every block to state why it is sound.

### Fixtures

[`fixtures/conversions.json`](fixtures/conversions.json) lists conversions of the images in `fixtures/originals/`, and `fixtures/delivered/` holds what image delivery makes of each. The Rust tests compare their own conversions to those, and `server/internal/imageserver` tests that they are still what `publira server` delivers. A conversion added to the list needs its rendition from image delivery, not from this workspace.
