//! Builds the native releases `native.env` pins and generates their bindings.
//!
//! The Dev Container, CI, and an image build all get the libraries by running
//! Cargo, so none of them links the version its distribution ships. The build
//! needs `cmake`, `curl`, `git`, `tar`, libclang, and, on x86-64, `nasm`.

use std::env;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};

const PINS: &str = "native.env";

struct Pin {
    tag: String,
    /// `sha256:<digest>` of a release tarball, or a commit.
    content: String,
}

fn main() {
    println!("cargo::rerun-if-changed=build.rs");
    println!("cargo::rerun-if-changed={PINS}");

    let out = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    let pins = fs::read_to_string(PINS).expect("read native.env");

    let jpeg_source = release(&out, &pins, "LIBJPEG_TURBO", "libjpeg-turbo/libjpeg-turbo");
    let de265_source = release(&out, &pins, "LIBDE265", "strukturag/libde265");
    let heif_source = release(&out, &pins, "LIBHEIF", "strukturag/libheif");
    let highway_source = release(&out, &pins, "HIGHWAY", "google/highway");
    let brotli_source = checkout(&out, &pins, "BROTLI", "google/brotli");
    let jxl_source = checkout(&out, &pins, "LIBJXL", "libjxl/libjxl");

    let jpeg_prefix = build_jpeg(&out, &jpeg_source);
    let de265_prefix = build_de265(&out, &de265_source);
    let heif_prefix = build_heif(&out, &heif_source, &de265_prefix);
    let jxl_prefix = build_jxl(&out, &jxl_source, &highway_source, &brotli_source);

    // Each library before those it calls.
    for (prefix, libraries) in [
        (&jpeg_prefix, &["turbojpeg"][..]),
        (&heif_prefix, &["heif"]),
        (&de265_prefix, &["de265"]),
        (
            &jxl_prefix,
            &[
                "jxl",
                "jxl_cms",
                "hwy",
                "brotlienc",
                "brotlidec",
                "brotlicommon",
            ],
        ),
    ] {
        println!(
            "cargo::rustc-link-search=native={}",
            prefix.join("lib").display()
        );
        for library in libraries {
            println!("cargo::rustc-link-lib=static={library}");
        }
    }
    println!("cargo::rustc-link-lib=stdc++");

    generate_bindings(&out, &[&jpeg_prefix, &heif_prefix, &jxl_prefix]);
}

fn pin(pins: &str, name: &str) -> Pin {
    let value = pins
        .lines()
        .find_map(|line| line.strip_prefix(name)?.strip_prefix('='))
        .unwrap_or_else(|| panic!("{PINS} has no {name}"));
    let (tag, content) = value
        .trim()
        .split_once('@')
        .unwrap_or_else(|| panic!("{name} is not <tag>@<content>"));
    Pin {
        tag: tag.to_owned(),
        content: content.to_owned(),
    }
}

/// An empty directory for the source of `repository`: a tree left by another
/// version would mix its files into this one.
fn source_directory(out: &Path, repository: &str) -> PathBuf {
    let name = repository.rsplit('/').next().expect("a name");
    let source = out.join(name);
    if source.exists() {
        fs::remove_dir_all(&source).expect("remove the previous source tree");
    }
    fs::create_dir_all(&source).expect("create the source tree");
    source
}

/// Downloads and unpacks the tarball a project attaches to its release, and
/// returns its source tree.
fn release(out: &Path, pins: &str, name: &str, repository: &str) -> PathBuf {
    let Pin { tag, content } = pin(pins, name);
    let sha256 = content
        .strip_prefix("sha256:")
        .unwrap_or_else(|| panic!("{name} is not pinned to a SHA-256"));
    let source = source_directory(out, repository);
    let tarball = source.with_extension("tar.gz");
    let project = repository.rsplit('/').next().expect("a name");
    let url = format!(
        "https://github.com/{repository}/releases/download/{tag}/{project}-{}.tar.gz",
        tag.trim_start_matches('v')
    );
    run(Command::new("curl")
        .args(["--fail", "--silent", "--show-error", "--location"])
        .args(["--retry", "5", "--retry-all-errors", "--output"])
        .arg(&tarball)
        .arg(&url));

    let digest = Sha256::digest(fs::read(&tarball).expect("read the tarball"));
    let digest: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    assert_eq!(digest, sha256, "{url} is not the release {PINS} pins");

    run(Command::new("tar")
        .args(["--extract", "--gzip", "--strip-components=1", "--file"])
        .arg(&tarball)
        .arg("--directory")
        .arg(&source));
    source
}

/// Checks out the commit a tag names, which Git holds the files to, and returns
/// the source tree. Its submodules are left empty.
fn checkout(out: &Path, pins: &str, name: &str, repository: &str) -> PathBuf {
    let Pin { content, .. } = pin(pins, name);
    assert!(
        content.len() == 40 && content.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "{name} is not pinned to a commit"
    );
    let source = source_directory(out, repository);
    let git = |arguments: &[&str]| {
        let mut command = Command::new("git");
        command.arg("-C").arg(&source).args(arguments);
        // Of a Git hook that runs Cargo, which name the repository it is in.
        for variable in ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"] {
            command.env_remove(variable);
        }
        command
    };
    run(&mut git(&["init", "--quiet"]));
    let url = format!("https://github.com/{repository}");
    let mut fetch = git(&["fetch", "--quiet", "--depth", "1", &url, &content]);
    let fetched = (1..=5).any(|attempt| {
        let is_done = fetch.status().is_ok_and(|status| status.success());
        if !is_done {
            thread::sleep(Duration::from_secs(attempt * 2));
        }
        is_done
    });
    assert!(fetched, "cannot fetch {content} of {url}");
    run(&mut git(&[
        "-c",
        "advice.detachedHead=false",
        "checkout",
        "--quiet",
        "FETCH_HEAD",
    ]));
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

/// Decodes HEVC alone: its encoder is not built.
fn build_de265(out: &Path, source: &Path) -> PathBuf {
    cmake::Config::new(source)
        .out_dir(out.join("libde265-build"))
        .profile("Release")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("BUILD_SHARED_LIBS", "OFF")
        .define("ENABLE_DECODER", "ON")
        .define("ENABLE_ENCODER", "OFF")
        .define("ENABLE_SDL", "OFF")
        .build()
}

/// AV1 through libaom, both ways, and the decoding of HEVC through libde265 are
/// the codecs built in. Every other one libheif would look for on the build
/// machine is turned off, so that the library is the same wherever it is built.
fn build_heif(out: &Path, source: &Path, de265_prefix: &Path) -> PathBuf {
    let aom_include = PathBuf::from(env::var_os("DEP_AOM_INCLUDE").expect("DEP_AOM_INCLUDE"));
    let aom_prefix = aom_include.parent().expect("libaom's prefix");

    let mut config = cmake::Config::new(source);
    config
        .out_dir(out.join("libheif-build"))
        .profile("Release")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("CMAKE_PREFIX_PATH", aom_prefix)
        .define("AOM_INCLUDE_DIR", &aom_include)
        .define("AOM_LIBRARY", aom_prefix.join("lib/libaom.a"))
        .define("LIBDE265_INCLUDE_DIR", de265_prefix.join("include"))
        .define("LIBDE265_LIBRARY", de265_prefix.join("lib/libde265.a"));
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
    for option in ["WITH_AOM_DECODER", "WITH_AOM_ENCODER", "WITH_LIBDE265"] {
        config.define(option, "ON");
    }
    config.build()
}

/// libjxl with the Highway and the Brotli of `native.env` in place of its
/// submodules, and the Little CMS the `lcms2-sys` crate links.
fn build_jxl(out: &Path, source: &Path, highway: &Path, brotli: &Path) -> PathBuf {
    for (name, tree) in [("highway", highway), ("brotli", brotli)] {
        let submodule = source.join("third_party").join(name);
        fs::remove_dir(&submodule).expect("the empty directory of a submodule");
        symlink(tree, submodule).expect("link a dependency of libjxl");
    }
    let lcms2_include = env::var_os("DEP_LCMS2_INCLUDE").expect("DEP_LCMS2_INCLUDE");

    let mut config = cmake::Config::new(source);
    config
        .out_dir(out.join("libjxl-build"))
        .profile("Release")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("LCMS2_INCLUDE_DIR", lcms2_include)
        // Only named, since a static library links nothing.
        .define("LCMS2_LIBRARY", "lcms2");
    for option in [
        "BUILD_SHARED_LIBS",
        "BUILD_TESTING",
        "JPEGXL_ENABLE_BENCHMARK",
        "JPEGXL_ENABLE_DOXYGEN",
        "JPEGXL_ENABLE_EXAMPLES",
        "JPEGXL_ENABLE_JNI",
        "JPEGXL_ENABLE_MANPAGES",
        "JPEGXL_ENABLE_OPENEXR",
        "JPEGXL_ENABLE_SJPEG",
        "JPEGXL_ENABLE_SKCMS",
        "JPEGXL_ENABLE_TOOLS",
        "JPEGXL_ENABLE_TRANSCODE_JPEG",
    ] {
        config.define(option, "OFF");
    }
    config.define("JPEGXL_ENABLE_BOXES", "ON");
    let prefix = config.build();
    build_gain_map(source, highway, &prefix);
    prefix
}

/// The part of libjxl that reads and writes the box of a gain map. Its own build
/// puts it into a library for its tools alone, with codecs of other formats.
fn build_gain_map(source: &Path, highway: &Path, prefix: &Path) {
    let extras = source.join("lib/extras");
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .warnings(false)
        .define("NDEBUG", None)
        .define("JXL_STATIC_DEFINE", None)
        .include(source)
        .include(highway)
        .include(prefix.join("include"))
        .file(extras.join("compressed_icc.cc"))
        .file(extras.join("gain_map.cc"))
        .compile("jxl_gain_map");
}

fn generate_bindings(out: &Path, prefixes: &[&PathBuf]) {
    let mut builder = bindgen::Builder::default()
        .header_contents(
            "native.h",
            "#include <turbojpeg.h>\n\
             #include <libheif/heif.h>\n\
             #include <libheif/heif_items.h>\n\
             #include <libheif/heif_sequences.h>\n\
             #include <jxl/cms.h>\n\
             #include <jxl/compressed_icc.h>\n\
             #include <jxl/decode.h>\n\
             #include <jxl/encode.h>\n\
             #include <jxl/gain_map.h>\n",
        )
        .allowlist_function("tj3(InitVersion|Destroy|GetErrorStr|GetErrorCode|Set|Get|Free)")
        .allowlist_function("tj3Compress8")
        .allowlist_function(
            "tj3(DecompressHeader|SetScalingFactor|GetICCProfile|SetICCProfile|Decompress8)",
        )
        .allowlist_type("TJ(INIT|PARAM|CS|PF|SAMP|ERR)")
        .allowlist_var("TURBOJPEG_VERSION_NUMBER")
        .allowlist_function("heif_(init|decode_image)")
        .allowlist_function("heif_context_(alloc|free|get_encoder_for_format)")
        .allowlist_function("heif_context_(encode_image|write|read_from_memory(_without_copy)?)")
        .allowlist_function("heif_context_get_primary_image_handle")
        .allowlist_function("heif_context_(get_security_limits|set_max_decoding_threads)")
        .allowlist_function("heif_context_(has_sequence|get_number_of_items|get_list_of_item_IDs)")
        .allowlist_function("heif_decoding_options_(alloc|free)")
        .allowlist_function("heif_encoding_options_(alloc|free)")
        .allowlist_function("heif_get_(decoder|encoder)_descriptors")
        .allowlist_function("heif_(decoder|encoder)_descriptor_get_id_name")
        .allowlist_function("heif_item_get_item_type")
        .allowlist_function("heif_nclx_color_profile_(alloc|free)")
        .allowlist_function("heif_image_(get|set|handle_get)_nclx_color_profile")
        .allowlist_function("heif_image_set_(content_light_level|mastering_display_colour_volume)")
        .allowlist_function("heif_image_handle_get_(width|height|luma_bits_per_pixel)")
        .allowlist_function("heif_image_handle_get_content_light_level")
        .allowlist_function("heif_image_handle_get_mastering_display_colour_volume")
        .allowlist_function("heif_image_handle_(has_alpha_channel|is_premultiplied_alpha)")
        .allowlist_function("heif_image_handle_get_(number|list)_of_auxiliary_image(s|_IDs)")
        .allowlist_function("heif_image_handle_get_auxiliary_(image_handle|type)")
        .allowlist_function("heif_image_handle_release_auxiliary_type")
        .allowlist_function("heif_encoder_(release|set_lossy_quality|set_lossless)")
        .allowlist_function("heif_encoder_set_parameter_(integer|string)")
        .allowlist_function("heif_image_(create|release|add_plane|get_plane2|get_plane_readonly2)")
        .allowlist_function(
            "heif_image_get_(width|height|primary_width|primary_height|bits_per_pixel_range)",
        )
        .allowlist_function("heif_image_(set_raw_color_profile|handle_release)")
        .allowlist_function("heif_image_handle_get_raw_color_profile(_size)?")
        .allowlist_function("Jxl(Decoder|Encoder)Version")
        .allowlist_function("JxlDecoder(Create|Destroy|SubscribeEvents|SetInput|CloseInput)")
        .allowlist_function("JxlDecoder(ProcessInput|GetBasicInfo)")
        .allowlist_function("JxlDecoder(SetUnpremultiplyAlpha|SetCms|SetOutputColorProfile)")
        .allowlist_function("JxlDecoder(GetColorAsEncodedProfile|GetICCProfileSize)")
        .allowlist_function("JxlDecoder(GetColorAsICCProfile|ImageOutBufferSize)")
        .allowlist_function("JxlDecoder(SetImageOutBuffer|SetDecompressBoxes|GetBoxType)")
        .allowlist_function("JxlDecoder(SetBoxBuffer|ReleaseBoxBuffer)")
        .allowlist_function("JxlEncoder(Create|Destroy|GetError|ProcessOutput)")
        .allowlist_function("JxlEncoder(InitBasicInfo|SetBasicInfo|SetColorEncoding)")
        .allowlist_function("JxlEncoder(SetICCProfile|FrameSettingsCreate|SetFrameLossless)")
        .allowlist_function("JxlEncoder(FrameSettingsSetOption|SetFrameDistance)")
        .allowlist_function("JxlEncoderDistanceFromQuality")
        .allowlist_function("JxlEncoder(AddImageFrame|UseBoxes|AddBox|CloseInput)")
        .allowlist_function("JxlGainMap(GetBundleSize|WriteBundle|ReadBundle)")
        .allowlist_function("JxlGetDefaultCms")
        .allowlist_function("JxlICCProfile(Encode|Decode)")
        .allowlist_var("JPEGXL_(MAJOR|MINOR|PATCH)_VERSION")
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
