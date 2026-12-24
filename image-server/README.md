# image-server

A Cargo workspace that converts images by calling each native codec directly. It holds a library, and no process of its own: image delivery in `publira server` converts through Manael and libvips.

| Crate | What it is |
| --- | --- |
| [`publira-image-codec`](crates/codec) | `convert`: decodes an original, scales it down, and encodes the rendition |
| [`publira-image-native-sys`](crates/native-sys) | Builds libjpeg-turbo and libheif and generates their bindings |

## Conversions

`convert(original, content_type, &transform, &limits)` returns the encoded rendition with its size, or a typed `Error`.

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
