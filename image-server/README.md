# image-server

A Cargo workspace that converts images by calling each native codec directly, and serves the conversions from a process of its own. Nothing calls that process yet: image delivery in `publira server` converts through Manael and libvips.

| Crate | What it is |
| --- | --- |
| [`publira-image-codec`](crates/codec) | `convert`: decodes an original, scales it down, and encodes the rendition |
| [`publira-image-processor`](crates/processor) | [The service](#the-service): answers conversion requests over HTTP |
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

`publira-image-processor` answers one kind of request: here is an image, convert it. It resolves no tenant, holds no credentials, and reaches for nothing but the trace collector, so whatever a conversion needs arrives in the request. It authenticates no caller: keep it on the network of the processes that call it, and never behind the edge.

```bash
cd image-server && cargo run --package publira-image-processor
curl --data-binary @photo.jpg -H "Content-Type: image/jpeg" \
  "http://localhost:8090/v1/convert?format=webp&width=800" -o photo.webp
```

### API

`POST /v1/convert` takes the original as its body and the declared type of the original as its `Content-Type`. The path carries the version of the contract: what a release of `publira server` sends to `/v1` keeps its meaning in the next release of the service.

| Query parameter   | Value                                               |
| ----------------- | --------------------------------------------------- |
| `format`          | `webp` or `avif`                                    |
| `width`, `height` | The box to scale down to, each optional and above 0 |
| `quality`         | 1 to 100, or the default of the format              |

A `200` carries the rendition, with its type as the `Content-Type`. Every other answer is JSON, `{"code": "…", "message": "…"}`, where `code` is the contract and `message` is for a log:

| Status | `code` | Why |
| --- | --- | --- |
| `400` | `invalid_request` | A parameter is missing, unknown, or out of range, or the body broke off |
| `404`, `405` | `not_found`, `method_not_allowed` | No such route, or not with this method |
| `413` | `limit_exceeded` | The body, the image, or its rendition is past a limit |
| `415` | `unsupported_format` | The declared type is not converted, or the body is not in it |
| `415` | `unsupported_conversion` | The output format is not made of this type |
| `415` | `unsupported_feature` | The image uses a part of its format that is not decoded |
| `415` | `animated_image` | The image is an animation |
| `422` | `malformed_image` | The image is damaged or cut short |
| `500` | `internal` | The conversion failed for a reason that is not the image's |
| `503` | `overloaded` | Every slot and every place in the queue is taken. Nothing was converted |
| `503` | `shutting_down` | The service is stopping and could not finish the request |
| `504` | `deadline_exceeded` | The request took longer than it may |

Both `503`s carry `Retry-After`.

`GET /livez` answers `200 ok`, and `GET /readyz` `200` with `{"status":"ok","checks":{}}`: the service depends on nothing, so it is ready as soon as it listens.

### Environment variables

A variable that is unset or blank keeps its default. The service does not start with a value it cannot use.

| Variable | Default | What it sets |
| --- | --- | --- |
| `PUBLIRA_IMAGE_PROCESSOR_ADDR` | `0.0.0.0:8090` | The IP address and the port to listen on |
| `PUBLIRA_IMAGE_PROCESSOR_MAX_BODY_BYTES` | `20971520` | The largest original |
| `PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY` | The CPUs available | The conversions that run at once, each on a thread of its own |
| `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` | `32` | The requests held beyond those |
| `PUBLIRA_IMAGE_PROCESSOR_REQUEST_TIMEOUT_SECONDS` | `30` | How long a request may take, from its headers to its rendition, and how long a caller may stop reading its answer |
| `PUBLIRA_LOG_FORMAT` | `text` | `text`, or `json` for one object per line |
| `PUBLIRA_LOG_LEVEL` | `info` | The lowest level written: `debug`, `info`, `warn`, or `error` |

Tracing takes the variables [`publira server`](../server/README.md#distributed-tracing-opentelemetry) takes, `PUBLIRA_TRACING_ENABLED` first, and exports over `http/protobuf` alone. The service reports as `publira-image-processor`, continues the W3C trace context of the caller, and records a span for the request, its wait for a slot, and its conversion.

### What a request may cost

A request takes a place before its body is read, and keeps it until its rendition has been sent, so the memory of the service is at most the sum of:

- 1.5 GiB for each of `CONCURRENCY`, which is what the largest image accepted, 40 million pixels, takes as an AVIF of the highest qualities. A page of 6 million pixels takes about a tenth of that.
- `MAX_BODY_BYTES`, or a rendition of up to 20 MiB, for each of `CONCURRENCY` + `QUEUE_DEPTH`.

Set `CONCURRENCY` from the memory of the container as well as from its CPUs.

A caller that hangs up and a request past its lifetime stop their conversion. The slot is free once the step the conversion is in is over, which for an AVIF of the largest images takes several seconds: until then the conversion still counts against `CONCURRENCY`.

### When it stops

On SIGTERM or SIGINT the service takes no more connections and finishes the requests it holds, the queued ones included. What is left after 24 seconds is answered `shutting_down`, and the process ends within 30 seconds.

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

libheif is under the LGPL and linked statically, so whoever distributes a program built from this workspace has to let its recipients relink it with a changed libheif. This source and [`native.env`](crates/native-sys/native.env) are what that takes.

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
