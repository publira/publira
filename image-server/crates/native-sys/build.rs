//! Builds the native releases `native.env` pins and generates their bindings.
//!
//! The Dev Container, CI, and an image build all get the libraries by running
//! Cargo, so none of them links the version its distribution ships. The build
//! needs `cmake`, `curl`, `tar`, libclang, and, on x86-64, `nasm`.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use sha2::{Digest, Sha256};

const PINS: &str = "native.env";

struct Pin {
    tag: String,
    sha256: String,
}

fn main() {
    println!("cargo::rerun-if-changed=build.rs");
    println!("cargo::rerun-if-changed={PINS}");

    let out = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    let pins = fs::read_to_string(PINS).expect("read native.env");

    let jpeg = pin(&pins, "LIBJPEG_TURBO");
    let jpeg_source = fetch(
        &out,
        "libjpeg-turbo",
        &format!(
            "https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/{0}/libjpeg-turbo-{0}.tar.gz",
            jpeg.tag
        ),
        &jpeg.sha256,
    );
    let heif = pin(&pins, "LIBHEIF");
    let heif_source = fetch(
        &out,
        "libheif",
        &format!(
            "https://github.com/strukturag/libheif/releases/download/{}/libheif-{}.tar.gz",
            heif.tag,
            heif.tag.trim_start_matches('v')
        ),
        &heif.sha256,
    );

    let jpeg_prefix = build_jpeg(&out, &jpeg_source);
    let heif_prefix = build_heif(&out, &heif_source);

    for (prefix, library) in [(&jpeg_prefix, "turbojpeg"), (&heif_prefix, "heif")] {
        println!(
            "cargo::rustc-link-search=native={}",
            prefix.join("lib").display()
        );
        println!("cargo::rustc-link-lib=static={library}");
    }
    println!("cargo::rustc-link-lib=stdc++");

    generate_bindings(&out, &[&jpeg_prefix, &heif_prefix]);
}

fn pin(pins: &str, name: &str) -> Pin {
    let value = pins
        .lines()
        .find_map(|line| line.strip_prefix(name)?.strip_prefix('='))
        .unwrap_or_else(|| panic!("{PINS} has no {name}"));
    let (tag, sha256) = value
        .trim()
        .split_once("@sha256:")
        .unwrap_or_else(|| panic!("{name} is not <tag>@sha256:<digest>"));
    Pin {
        tag: tag.to_owned(),
        sha256: sha256.to_owned(),
    }
}

/// Downloads and unpacks a release tarball, and returns its source tree.
fn fetch(out: &Path, name: &str, url: &str, sha256: &str) -> PathBuf {
    let tarball = out.join(format!("{name}.tar.gz"));
    run(Command::new("curl")
        .args(["--fail", "--silent", "--show-error", "--location"])
        .args(["--retry", "5", "--retry-all-errors", "--output"])
        .arg(&tarball)
        .arg(url));

    let digest = Sha256::digest(fs::read(&tarball).expect("read the tarball"));
    let digest: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    assert_eq!(digest, sha256, "{url} is not the release {PINS} pins");

    // A tree left by another version would mix its files into this one.
    let source = out.join(name);
    if source.exists() {
        fs::remove_dir_all(&source).expect("remove the previous source tree");
    }
    fs::create_dir_all(&source).expect("create the source tree");
    run(Command::new("tar")
        .args(["--extract", "--gzip", "--strip-components=1", "--file"])
        .arg(&tarball)
        .arg("--directory")
        .arg(&source));
    source
}

fn build_jpeg(out: &Path, source: &Path) -> PathBuf {
    cmake::Config::new(source)
        .out_dir(out.join("libjpeg-turbo-build"))
        .profile("Release")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("ENABLE_SHARED", "OFF")
        .define("ENABLE_STATIC", "ON")
        // Without nasm the build would otherwise fall back to C in silence.
        .define("REQUIRE_SIMD", "ON")
        .define("WITH_TOOLS", "OFF")
        .build()
}

/// AV1 through libaom is the only codec built in. Every other one libheif
/// would look for on the build machine is turned off, so that the library is
/// the same wherever it is built.
fn build_heif(out: &Path, source: &Path) -> PathBuf {
    let aom_include = PathBuf::from(env::var_os("DEP_AOM_INCLUDE").expect("DEP_AOM_INCLUDE"));
    let aom_prefix = aom_include.parent().expect("libaom's prefix");

    let mut config = cmake::Config::new(source);
    config
        .out_dir(out.join("libheif-build"))
        .profile("Release")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("CMAKE_PREFIX_PATH", aom_prefix)
        .define("AOM_INCLUDE_DIR", &aom_include)
        .define("AOM_LIBRARY", aom_prefix.join("lib/libaom.a"));
    for option in [
        "BUILD_DOCUMENTATION",
        "BUILD_SHARED_LIBS",
        "BUILD_TESTING",
        "ENABLE_PLUGIN_LOADING",
        "WITH_EXAMPLES",
        "WITH_EXAMPLE_HEIF_THUMB",
        "WITH_EXAMPLE_HEIF_VIEW",
        "WITH_GDK_PIXBUF",
        "WITH_HEADER_COMPRESSION",
        "WITH_LIBSHARPYUV",
        "WITH_UNCOMPRESSED_CODEC",
        "WITH_DAV1D",
        "WITH_FFMPEG_DECODER",
        "WITH_JPEG_DECODER",
        "WITH_JPEG_ENCODER",
        "WITH_KVAZAAR",
        "WITH_LIBDE265",
        "WITH_OPENJPH_ENCODER",
        "WITH_OpenH264_DECODER",
        "WITH_OpenJPEG_DECODER",
        "WITH_OpenJPEG_ENCODER",
        "WITH_RAV1E",
        "WITH_SvtEnc",
        "WITH_UVG266",
        "WITH_VVDEC",
        "WITH_VVENC",
        "WITH_X264",
        "WITH_X265",
    ] {
        config.define(option, "OFF");
    }
    config.define("WITH_AOM_ENCODER", "ON");
    let decode = env::var_os("CARGO_FEATURE_DECODE").is_some();
    config.define("WITH_AOM_DECODER", if decode { "ON" } else { "OFF" });
    config.build()
}

fn generate_bindings(out: &Path, prefixes: &[&PathBuf]) {
    let mut builder = bindgen::Builder::default()
        .header_contents(
            "native.h",
            "#include <turbojpeg.h>\n#include <libheif/heif.h>\n",
        )
        .allowlist_function("tj3(InitVersion|Destroy|GetErrorStr|GetErrorCode|Set|Get|Free)")
        .allowlist_function("tj3Compress8")
        .allowlist_function("tj3(DecompressHeader|SetScalingFactor|GetICCProfile|Decompress8)")
        .allowlist_type("TJ(INIT|PARAM|CS|PF|SAMP|ERR)")
        .allowlist_var("TURBOJPEG_VERSION_NUMBER")
        .allowlist_function("heif_(init|decode_image)")
        .allowlist_function("heif_context_(alloc|free|get_encoder_for_format)")
        .allowlist_function("heif_context_(encode_image|write|read_from_memory)")
        .allowlist_function("heif_context_get_primary_image_handle")
        .allowlist_function("heif_encoder_(release|set_lossy_quality)")
        .allowlist_function("heif_encoder_set_parameter_(integer|string)")
        .allowlist_function("heif_image_(create|release|add_plane|get_plane2|get_plane_readonly2)")
        .allowlist_function("heif_image_(get_primary_width|get_primary_height)")
        .allowlist_function("heif_image_(set_raw_color_profile|handle_release)")
        .allowlist_function("heif_image_handle_get_raw_color_profile(_size)?")
        .prepend_enum_name(false)
        .layout_tests(false);
    for prefix in prefixes {
        builder = builder.clang_arg(format!("-I{}", prefix.join("include").display()));
    }
    builder
        .generate()
        .expect("generate the bindings")
        .write_to_file(out.join("bindings.rs"))
        .expect("write the bindings");
}

fn run(command: &mut Command) {
    let status = command
        .status()
        .unwrap_or_else(|error| panic!("run {command:?}: {error}"));
    assert!(status.success(), "{command:?} failed: {status}");
}
