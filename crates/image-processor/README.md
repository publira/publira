# image-processor

A Cargo workspace that converts images for delivery and makes the variants an upload is stored as, by calling each native codec directly, and serves both from a process of its own. The development commands and the E2E stacks start that process beside `publira server`, which converts, renders the preview of an episode, and makes the variants of an upload through it when [`PUBLIRA_IMAGE_PROCESSOR_URL`](../../server/README.md#converting-through-the-image-processing-service) names it, as they do, and in its own process otherwise.

| Crate | What it is |
| --- | --- |
| [`publira-image-codec`](../image-codec) | `convert`, which makes what image delivery serves, the operations on an [upload](#uploads), and [`transcode`](#hdr) and [`render` and `render_part`](#renditions-of-an-hdr-image), whose reading, writing, and mapping of colors those operations share |
| [`publira-image-processor`](.) | [The service](#the-service): the conversions and the operations on an upload over ConnectRPC |
| [`publira-image-native-sys`](../image-native-sys) | Builds libjpeg-turbo, libheif, libde265, and libjxl and generates their bindings |

## Conversions

`convert(original, content_type, &transform, &limits, &cancellation)` returns the encoded rendition with its size, or a typed `Error`.

| Original | WebP | AVIF | JPEG or PNG |
| --- | --- | --- | --- |
| JPEG | Yes | Yes | JPEG, scaled down only |
| PNG | Yes | Yes | PNG, scaled down only |
| GIF | Yes | Yes | PNG, scaled down only |
| WebP | Scaled down only | Scaled down only | PNG with transparency, else JPEG, scaled down only |
| AVIF | Yes | Scaled down only | PNG with transparency, else JPEG |

- The decoder is chosen by the declared content type, and only when the bytes are in that format too. Every other type is refused.
- `Transform` names the output format, a width, a height, and a quality. The image is scaled down to fit both sides, keeping its aspect ratio, and never enlarged. The default quality is 90 for WebP, 60 for an AVIF of a JPEG or of an AVIF and 80 for one of any other original, and 82 for JPEG. A PNG has none, and is written as gray or with a palette when that loses no pixel.
- A conversion that is scaled down only is `Error::DeliverAsStored` where the original serves better: when it fits the size already, when its colors are ones the output does not hold (CMYK, a PNG in PQ or HLG, and a gray color profile on an image that is not both gray and opaque), and when it is a WebP that records an orientation, which not everything that shows a WebP applies. Image delivery serves such an original as it is stored.
- An AVIF is converted to another format at any size, because a client that is not sent one as it is stored may not show it.
- An AVIF with transparency is made at up to 24 million pixels, and a larger one is `Error::UnsupportedConversion`: its transparency is encoded as a second image, which takes more memory than [a request may](#what-a-request-may-cost). Image delivery makes a WebP instead, for a client that takes one.
- The orientation a JPEG or a PNG records is applied to its pixels, and so is the one an AVIF is displayed in.
- What is made of an AVIF is in sRGB and carries no color profile. One in HDR or with colors outside sRGB is brought into it as [`Rendition::Sdr`](#renditions-of-an-hdr-image) is before it is resized, and one whose colors the policy cannot map is `Error::UnsupportedFeature`. The rest of this list is about the other originals.
- An image is resized, cropped, turned, and blurred at the depth its original has, 8 or 16 bits a channel, with its samples as they are stored: in its own color space, and not made linear. A rendition has 8 bits a channel, and its samples are reduced to them last.
- The color description of an original, its color profile and the code points (CICP) of a PNG, goes with its pixels up to the encoder, which writes what its format holds. A PNG made of a PNG holds its code points, and its gamma and primaries. No other rendition does, and nothing is tone-mapped: an original in PQ or HLG comes out of a conversion to WebP or AVIF with the samples it has.
- An RGB color profile is carried over, and a gray one to a gray JPEG or PNG. For WebP and AVIF, CMYK is converted to sRGB, through the embedded profile or, without one, through [`cmyk.icm`](../image-codec/profiles/cmyk.icm), the public domain profile libvips falls back to.
- An animated GIF, PNG, WebP, or AVIF is not converted: it is `Error::Animated`, and image delivery serves such an original as it is stored.
- `Limits` bounds the size of the original, its width, height, and pixel count, the memory it is decoded into, and the size of the rendition. The defaults follow the upload limits of the server.
- `Transform::puzzle_seed` cuts the rendition into tiles and shuffles them into an atlas, described by the [`Puzzle`](../image-codec/src/puzzle.rs) returned beside it. Every original is converted then, also one that is scaled down only, and the seed decides the order alone. [Image delivery](../../server/README.md#episode-pages-as-puzzles) states the layout as clients compose it.
- A conversion runs on the calling thread. Only libaom starts others, four for as long as it encodes an AVIF.
- `Cancellation` stops a conversion from another thread, between its steps and partway through encoding a WebP. Decoding, resizing, and encoding an AVIF each run to their end.

## Uploads

| Function | What it makes |
| --- | --- |
| `inspect` | The format and the upright size of an image, from its header alone |
| `page_variants` | An episode page at each width it is wider than, and at its own size |
| `crop` | A part of an image, or the whole of it, cut to the proportions of each `Shape` and scaled down to fit it |
| `episode_preview` | A blurred JPEG of a page, no longer than 64 pixels on a side |

- JPEG, PNG, GIF, WebP, HEIC, AVIF, and JPEG XL are decoded, whichever image type was declared. An image with more than one frame is `Error::Animated`, whatever its frames show, while a GIF or a PNG of a single frame is a still image. `episode_preview` reads a stored page, so it takes the first four alone, and the first image of a GIF or a PNG that was stored as an animation.
- Variants are JPEG at quality 82, or PNG. A page is stored as PNG when it is a PNG or a GIF, and `Shape` names the format of a crop. What is transparent comes out black in a JPEG, and white in a preview.
- A PNG is written as gray or with a palette when that loses no pixel.
- An upload is read upright: `inspect`, `page_variants`, and `crop` apply the orientation a JPEG records and the one a HEIC, an AVIF, or a JPEG XL is displayed in, and drop one a PNG or a WebP records. `crop` takes its rectangle in pixels of the upright image. `episode_preview` applies none, because it reads a stored page.
- A variant carries no metadata and no color profile. An upload in HDR or with colors outside sRGB is brought into sRGB as [`Rendition::Sdr`](#renditions-of-an-hdr-image) is before its variants are made. A WebP is taken for sRGB, and so is a JPEG or a PNG whose colors the policy cannot map; in the other formats that is `Error::UnsupportedFeature`.
- `Limits` and `Cancellation` work as they do for a conversion, and the limit on the output holds all the variants of one image together.

### The master of an upload

Asked for one, `page_variants` and `crop` also return the `Master` of an upload in HDR or with colors outside sRGB: the whole upload, upright and at its own size, with its bit depth, color space, transfer function, transparency, and gain map, and nothing else it carried. The variants are made of the decoded master, and each says which part of it it shows, so `crop` makes the same variant of the master again. An upload in sRGB has none.

- It is a JPEG XL, or an AVIF or a PNG when a JPEG XL does not hold the image. A PNG of up to 24 million pixels is kept without loss where that fits, and every other upload is encoded at quality 95.
- It takes at most 20 MiB, and at most the size an original may have, beside the limit on the variants. An upload no format holds within that has no master, and its variants are made all the same.
- Light levels are kept in an AVIF or a PNG, and left out when neither fits.

## HDR

`transcode(original, content_type, format, quality, &limits, &cancellation)` encodes an image in another format, or again in its own, at its own size. The image comes out upright, with the bit depth, the color space and transfer function, the light levels, the transparency, and the gain map it has. Nothing is tone-mapped or reduced to 8 bits: an image that `format` does not hold is `Error::Unrepresentable`, and a part of an original that is not read is `Error::UnsupportedFeature`.

| Format | Read | Written | Bits a channel | Color | Transparency | Gain map |
| --- | --- | --- | --- | --- | --- | --- |
| JPEG | Yes | Yes | 8 | A color profile | No | ISO 21496-1 or `hdrgm` XMP, written as ISO 21496-1 |
| PNG | Yes | Yes | 8, 16 | Code points, a color profile, and light levels | Yes | No |
| AVIF | Yes | Yes | 8, 10, 12 | Code points, a color profile, and light levels | Yes | Refused |
| WebP | No | Yes | 8 | A color profile | Yes | No |
| JPEG XL | Yes | Yes | 8 to 16 | Code points or a color profile, and its own tone mapping information | Yes | Yes |
| HEIC | Yes | No | 8 to 12 | Code points, a color profile, and light levels | Yes | Refused |

- Every other content type is refused, as are bytes in another format than the declared one, and an animation or an image sequence.
- PQ and HLG are the transfer functions 16 and 18 of the code points (CICP). A color profile comes along byte for byte, except in a lossy JPEG XL, where libjxl may write the primaries and the curve it describes instead.
- Quality 100 keeps every sample of an AVIF and a JPEG XL.
- CMYK is converted to sRGB, as it is in a [conversion](#conversions), and a color profile that is not of RGB is refused.
- The gamma and primaries a PNG states without code points or a color profile are read when they are those of sRGB, and refused otherwise.
- `Limits` bounds what the decoders allocate as well as the size of the image.

`verify_codecs` fails unless HEVC is decoded by libde265 alone and encoded by nothing, AV1 goes through a libaom of more than 8 bits both ways, and the decoder and the encoder of libjxl are of the release its bindings were made from. The service calls it before it listens, and does not start when it fails.

### Renditions of an HDR image

`render(original, content_type, rendition, format, quality, &limits, &cancellation)` makes one of the two renditions an image has, at its own size. It reads the originals and writes the formats `transcode` does.

| Original | `Rendition::Full` | `Rendition::Sdr` |
| --- | --- | --- |
| PQ or HLG | As it is | Tone-mapped, then brought into sRGB |
| SDR with a gain map | With its gain map in a JPEG and a JPEG XL; in the others with the map applied, in PQ and BT.2020 | Without the map, brought into sRGB |
| SDR with colors outside sRGB | As it is | Brought into sRGB |
| Any other | `Error::NoFullRendition` | In sRGB |

- An SDR rendition has 8 bits a channel in sRGB and no color description, so it looks right without one being read.
- SDR white is 203 cd/m². PQ and HLG are tone-mapped by the curve of BT.2390, and colors are brought into sRGB by the gamut mapping of CSS Color 4. The doc comment of [`render.rs`](../image-codec/src/render.rs) states the whole policy with its parameters.
- `RENDITION_POLICY_VERSION` is the version of that policy. A cache of renditions has it in its keys, and `publira server` names the version it expects in each request for one.
- `Error::UnsupportedFeature` is an image the policy does not say how to map: other code points than those of sRGB, SDR video, Display P3, and BT.2020, samples of a narrow range, or a gain map that adds no range to its image.
- An AVIF of more than 12 bits is written with 12, and light levels are left out of a format that has no place for them. Anything else a format does not hold is `Error::Unrepresentable`, as it is for `transcode`.

`render_part(master, content_type, &cut, &limits, &cancellation)` makes the full rendition of a part of a [master](#the-master-of-an-upload), scaled to the size `Cut` names, as an AVIF. It is what image delivery serves to a client that shows HDR. `Cut::puzzle_seed` makes it a puzzle, as it does a conversion. A rendition of more than 24 million pixels, or an atlas of as many, is `Error::LimitExceeded`, and a part that is empty or reaches outside the master is `Error::InvalidCrop`.

## The service

`publira-image-processor` serves two Connect services: `publira.image.v1.ImageConverterService`, defined in [`converter.proto`](../../proto/publira/image/v1/converter.proto), converts an original or a master for delivery, and `publira.image.v1.ImageVariantService`, defined in [`variant.proto`](../../proto/publira/image/v1/variant.proto), has a procedure for each operation on an upload. The two files say what each procedure takes, what it returns, and the error each failure is answered with. Callers use the Connect protocol in binary Protobuf over HTTP/1.1, as `publira worker` calls `email-renderer`.

It is a process of its own so that neither the native codecs, with the [licenses](#native-libraries) they come under, nor a crash of one of them is part of `publira server`. It resolves no tenant, holds no credentials, and reaches for nothing but the trace collector: whatever its work needs arrives in the request. It authenticates no caller, so keep it on the network of the processes that call it, and never behind the edge.

```bash
# Also started by pnpm dev:server and pnpm dev:all
pnpm dev:image-processor

# In another terminal, from the repository root
echo "{\"original\": \"$(base64 -w 0 crates/image-codec/fixtures/originals/photo.jpg)\",
  \"contentType\": \"image/jpeg\", \"format\": \"OUTPUT_FORMAT_WEBP\", \"width\": 200}" |
  pnpm --silent buf curl --protocol connect --schema proto --data @- \
    http://localhost:8090/publira.image.v1.ImageConverterService/ConvertImage |
  jq -r .image | base64 -d > photo.webp
```

`GET /livez` answers `200 ok`, and `GET /readyz` `200` with `{"status":"ok","checks":{}}`: the service depends on nothing, so it is ready as soon as it listens. `publira-image-processor healthcheck` asks the service at `PUBLIRA_IMAGE_PROCESSOR_ADDR` for `/readyz` and exits `0` when it is ready: the check a container runs on itself, since the image has no shell and no HTTP client.

Every release publishes it as `ghcr.io/publira/image-processor`, built by [`infra/docker/image-processor/Dockerfile`](../../infra/docker/image-processor/Dockerfile).

### Environment variables

A variable that is unset or blank keeps its default. The service does not start with a value it cannot use.

| Variable | Default | What it sets |
| --- | --- | --- |
| `PUBLIRA_IMAGE_PROCESSOR_ADDR` | `0.0.0.0:8090` | The IP address and the port to listen on |
| `PUBLIRA_IMAGE_PROCESSOR_MAX_ORIGINAL_BYTES` | `20971520` | The largest original |
| `PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY` | The CPUs available | The requests worked on at once, each on a thread of its own |
| `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` | `32` | The requests held beyond those |
| `PUBLIRA_IMAGE_PROCESSOR_REQUEST_TIMEOUT_SECONDS` | `30` | How long a request may take, from its headers to its answer, and how long a caller may stop reading its answer |
| `PUBLIRA_LOG_FORMAT` | `text` | `text`, or `json` for one object per line |
| `PUBLIRA_LOG_LEVEL` | `info` | The lowest level written: `debug`, `info`, `warn`, or `error` |

Tracing takes the variables [`publira server`](../../server/README.md#distributed-tracing-opentelemetry) takes, `PUBLIRA_TRACING_ENABLED` first, and exports over `http/protobuf` alone. The service reports as `publira-image-processor`, continues the W3C trace context of the caller, and records a span for the request, its wait for a slot, and its work.

### What a request may cost

A request takes a place before its body is read, and keeps it until its answer has been sent, so the memory of the service is at most the sum of:

- 1.5 GiB for each of `CONCURRENCY`, which is what the largest image accepted, 40 million pixels, takes as an AVIF of the highest qualities. A page of 6 million pixels takes about a tenth of that.
- Twice `MAX_ORIGINAL_BYTES`, twice a rendition of up to 20 MiB, or twice the variants of an upload, of up to 64 MiB together, with its master, of up to 20 MiB, for each of `CONCURRENCY` + `QUEUE_DEPTH`.

The variants of an upload are made one after the other from an image decoded once, and a request asks for 16 at most.

Set `CONCURRENCY` from the memory of the container as well as from its CPUs. It does not bound the CPUs in use, because an AVIF is encoded on up to four of them: limit those of the container instead.

A caller that hangs up and a request past its lifetime stop their conversion. The slot is free once the step the conversion is in is over, which for an AVIF of the largest images takes several seconds: until then the conversion still counts against `CONCURRENCY`.

### When it stops

On SIGTERM or SIGINT the service takes no more connections and finishes the requests it holds, the queued ones included. What is left after 24 seconds is answered `unavailable`, and the process ends within 30 seconds.

A native codec that crashes ends the process. Every request it held, worked on or queued, loses its connection without an answer, and the service is ready again once whatever runs it has started it again; nothing has to be recovered. A Rust panic in the work on one is caught, and fails that request alone with `internal`.

### Differences from libvips

`fixtures/delivered/` holds what image delivery made of the same originals through libvips, before this service took it over, and the tests hold the conversions to it. These differ:

- A truncated or corrupt original is an error. libvips fills the missing part of a JPEG with gray.
- An AVIF of an original that records an orientation is upright. libvips turns the pixels and records the orientation again, which turns the image twice.
- EXIF and XMP metadata is not copied.
- Colors are weighted by their alpha when an image with transparency is resized, so the color of a transparent pixel does not show at an edge.
- A scaled-down image differs by a value or two of 255 per channel on average, because the two resize by different arithmetic.
- An AVIF may be wider or taller than 16384 pixels, where libvips stops.

### Differences from what an upload is stored as today

The tests hold the variants to what `server/internal/imageproc` makes of the same uploads. These differ:

- The colors of a lossy WebP are right. Go reads their limited range as the full one, which washes them out.
- CMYK is converted through a color profile, and by a plain formula in Go.
- The first frame of a GIF that covers a part of its canvas is drawn on the canvas. Go stores the frame alone, or stretches it.
- A 16-bit PNG is stored with 8 bits a channel at its own size too.
- A JPEG with stray bytes between two of its scans is refused. Anywhere else between its segments they are skipped, as Go skips them.
- An image in HDR or with colors outside sRGB is brought into sRGB. Go takes the samples of every image for sRGB, so its colors come out dull.
- HEIC, AVIF, and JPEG XL are taken. Go does not read them.
- An image wider or taller than 65,535 pixels, and one whose variants take more than 64 MiB together, is refused.

## Native libraries

Cargo builds every native library from a pinned source and links it statically, so the Dev Container, CI, and an image build get the same versions by running Cargo, and none of them uses a library of its distribution.

| Library | Pinned by | License |
| --- | --- | --- |
| [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo) | [`native.env`](../image-native-sys/native.env), with the SHA-256 of its release | IJG and BSD-3-Clause |
| [libheif](https://github.com/strukturag/libheif) | [`native.env`](../image-native-sys/native.env), with the SHA-256 of its release | LGPL-3.0 |
| [libde265](https://github.com/strukturag/libde265) | [`native.env`](../image-native-sys/native.env), with the SHA-256 of its release | LGPL-3.0 |
| [libjxl](https://github.com/libjxl/libjxl) | [`native.env`](../image-native-sys/native.env), with the commit of its release | BSD-3-Clause |
| [Highway](https://github.com/google/highway), for libjxl | [`native.env`](../image-native-sys/native.env), with the SHA-256 of its release | Apache-2.0 |
| [Brotli](https://github.com/google/brotli), for libjxl | [`native.env`](../image-native-sys/native.env), with the commit of its release | MIT |
| [libaom](https://aomedia.googlesource.com/aom) | The `libaom-sys` crate, which carries its source | BSD-2-Clause |
| [libwebp](https://chromium.googlesource.com/webm/libwebp) | The `libwebp-sys` crate, which carries its source | BSD-3-Clause |
| [Little CMS](https://github.com/mm2/Little-CMS) | The `lcms2-sys` crate, which carries its source | MIT |

PNG and GIF are decoded by the `png` and `gif` crates, which are Rust. The gain map of a JPEG is found and written in Rust too, and its pixels are libjpeg-turbo's.

Every license above allows the library to be linked into this program and redistributed with it, on the condition that its notice goes along. What each asks beyond that:

- libheif and libde265 are under the LGPL and linked statically, so whoever distributes a program built from this workspace has to say that it uses them, hand over the text of the license, and let its recipients relink it with a changed one. This source and [`native.env`](../image-native-sys/native.env) are what the last takes. Only the libraries are linked, not the sample programs, which are under the MIT license.
- libjpeg-turbo's IJG license asks for the statement that the software is based in part on the work of the Independent JPEG Group.
- libaom, libwebp, and libjxl come with a patent grant, a `PATENTS` file that goes along with the license.
- libde265 comes with no patent license. HEVC is covered by patents that are licensed separately from any implementation of it, and libde265 is a decoder of it. No HEVC encoder is built in.

The release image carries the notices of these libraries, of every crate, and of the Rust standard library in `/app/licenses`, whose `README` holds the statements for libheif, libde265, and libjpeg-turbo. [`licenses.sh`](../../infra/docker/image-processor/licenses.sh) collects them from the sources of the build.

`pnpm scan:dependencies` looks for advisories against the releases `native.env` pins as well as the crates.

## Building and testing

The build needs the Rust toolchain [`rust-toolchain.toml`](../../rust-toolchain.toml) names, `cmake`, `curl`, `git`, `tar`, a C and C++ compiler, libclang, and, on x86-64, `nasm`. The Dev Container has all of them. It downloads the releases `native.env` pins.

```bash
pnpm build:image-processor  # the release build the development profiles and the E2E stacks run
pnpm test:image-processor   # cargo test
pnpm lint:image-processor   # cargo fmt --check and Clippy
pnpm scan:cargo-licenses    # the licenses of the crates in Cargo.lock

# Image delivery and the uploads of publira server, through the service cargo test built.
# The tests of ./cmd/publira run the whole server and need Docker.
(cd server && PUBLIRA_TEST_IMAGE_PROCESSOR="$PWD/../target/debug/publira-image-processor" \
  go test -run '^Test(DB)?ImageProcessor' ./cmd/publira ./internal/imageserver ./internal/episodeimages ./internal/ownerimages)
```

`unsafe` is denied across the workspace and allowed only in the modules that wrap a native codec, where Clippy requires every block to state why it is sound.

### Benchmark

```bash
pnpm bench:image-delivery page.jpg cover.png
```

builds the release image of the service, has it convert the images it is given on four CPUs, and prints what that took as Markdown tables: the latency of a conversion, the size of its rendition and how close that is to the original, the peak RSS, and the throughput under load. It then prints what the service takes with another `CONCURRENCY` and with a full queue. It needs Docker. `--widths` sets the widths each image is converted at besides its own, `--avif-qualities` the qualities each AVIF is made at in the place of the default, `--cpus` and `--rounds` how many CPUs the service gets and how many times each conversion is timed, `--renditions <dir>` keeps the images it made, and `--no-build` measures the image of the run before.

No image comes with it. Give it JPEG and PNG files like those a site will hold, a page of screentone, one in color, and a photograph: what a converter makes of one kind says little about another.

The defaults of the service are set from such measurements, and the doc comment of each says what was measured.

### Fixtures

The fixtures of every crate are in [`crates/image-codec/fixtures/`](../image-codec/fixtures).

[`fixtures/conversions.json`](../image-codec/fixtures/conversions.json) lists conversions of the images in `fixtures/originals/`, and `fixtures/delivered/` holds what libvips made of each. The Rust tests compare their own conversions to those, and `server/internal/imageserver` compares what `publira server` delivers through the service. A conversion added to the list needs a rendition from an encoder other than this workspace's. `avifenc` made the AVIF files in `fixtures/originals/` of the JPEG or the PNG of the same name.

[`fixtures/variants.json`](../image-codec/fixtures/variants.json) and `fixtures/variants/` do the same for uploads, with what `server/internal/imageproc` makes. After adding a row, write its variants with `go test ./internal/imageproc -run TestVariantFixturesAreWhatThisPackageMakes -update` in `server/`.

[`fixtures/puzzle/contract.json`](../image-codec/fixtures/puzzle/contract.json) lists [puzzles](../../server/README.md#episode-pages-as-puzzles) with the header image delivery sends of each and where every tile is in the page and in the atlas, headers [encrypted](../../server/README.md#the-encrypted-layout) as a tenant site sends them, headers a client refuses, and the names of a page and its atlas beside it. None of it was made by this workspace. The Rust tests and `server/internal/imageserver` are held to it, and so is every client that composes a page.

`fixtures/hdr/` holds small synthetic images in HDR and wide-gamut formats, and the PNG files they were made from. Each was made with an encoder other than the one this workspace writes the format with, or with the same library through its own command: `heif-enc` with x265, `avifenc`, `cjxl`, `avifgainmaputil`, and `ultrahdr_app` of libultrahdr. `gain-map-whole.jpg` has a gain map of its own size, with a gamma and an HDR rendition in BT.2020. `apple-gain-map.heic` has the transparency of a HEIC marked as a gain map by editing its container.

`fixtures/hdr/renditions-1/` holds the renditions that version 1 of the [policy](#renditions-of-an-hdr-image) makes, by other implementations than this one: the gamut mapping of [Color.js](https://colorjs.io) after the published formulas of BT.2100 and BT.2390, and for a gain map the linear output of `ultrahdr_app`. The tests compare an SDR rendition to within 1 of 255. They read the directory of the version in force, so a change of the policy takes a new version and a new directory, and the images of the one before are not replaced.
