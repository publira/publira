//! Brings colors into sRGB, by the binary search with local MINDE of CSS Color 4.

use crate::light::Rgb;

/// How far, in Oklab, a color may lie from the one it is cut off to.
const JUST_NOTICEABLE: f32 = 0.02;
/// How close the search gets to the chroma it looks for.
const PRECISION: f32 = 0.0001;

fn is_within([red, green, blue]: Rgb) -> bool {
    let range = 0.0..=1.0;
    range.contains(&red) && range.contains(&green) && range.contains(&blue)
}

/// The color in sRGB for one in linear light: itself when it is one, and
/// otherwise the one of its lightness and hue with as much of its chroma as
/// sRGB holds, but for a difference nobody notices.
pub(crate) fn mapped(color: Rgb) -> Rgb {
    if is_within(color) {
        return color;
    }
    let [lightness, a, b] = to_oklab(color);
    if lightness.is_nan() || lightness <= 0.0 {
        return [0.0; 3];
    }
    if lightness >= 1.0 {
        return [1.0; 3];
    }
    let mut cut = clipped(color);
    if distance(to_oklab(cut), [lightness, a, b]) < JUST_NOTICEABLE {
        return cut;
    }

    let chroma = a.hypot(b);
    let (mut low, mut high) = (0.0, chroma);
    let mut is_low_within = true;
    while high - low > PRECISION {
        let middle = f32::midpoint(low, high);
        let reduced = [lightness, a * middle / chroma, b * middle / chroma];
        let light = from_oklab(reduced);
        if is_low_within && is_within(light) {
            low = middle;
            continue;
        }
        cut = clipped(light);
        let difference = distance(to_oklab(cut), reduced);
        if difference >= JUST_NOTICEABLE {
            high = middle;
        } else if JUST_NOTICEABLE - difference < PRECISION {
            return cut;
        } else {
            is_low_within = false;
            low = middle;
        }
    }
    cut
}

fn clipped(color: Rgb) -> Rgb {
    color.map(|channel| channel.clamp(0.0, 1.0))
}

fn distance([l, a, b]: Rgb, [other_l, other_a, other_b]: Rgb) -> f32 {
    ((l - other_l).powi(2) + (a - other_a).powi(2) + (b - other_b).powi(2)).sqrt()
}

/// Between linear sRGB and Oklab, by the matrices its author published.
fn to_oklab([red, green, blue]: Rgb) -> Rgb {
    let l = (0.412_221_47 * red + 0.536_332_55 * green + 0.051_445_995 * blue).cbrt();
    let m = (0.211_903_5 * red + 0.680_699_5 * green + 0.107_396_96 * blue).cbrt();
    let s = (0.088_302_46 * red + 0.281_718_85 * green + 0.629_978_7 * blue).cbrt();
    [
        0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    ]
}

fn from_oklab([lightness, a, b]: Rgb) -> Rgb {
    let l = (lightness + 0.396_337_78 * a + 0.215_803_76 * b).powi(3);
    let m = (lightness - 0.105_561_346 * a - 0.063_854_17 * b).powi(3);
    let s = (lightness - 0.089_484_18 * a - 1.291_485_5 * b).powi(3);
    [
        4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_94 * s,
        -1.268_438 * l + 2.609_757_4 * m - 0.341_319_4 * s,
        -0.004_196_086_3 * l - 0.703_418_6 * m + 1.707_614_7 * s,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_color_within_srgb_stays() {
        for color in [[0.0; 3], [1.0; 3], [1.0, 0.0, 0.0], [0.2, 0.9, 0.4]] {
            assert_eq!(mapped(color), color);
        }
    }

    #[test]
    fn a_color_outside_srgb_keeps_its_lightness_and_its_hue() {
        // The green, the red, and the cyan of BT.2020, darkened.
        for color in [
            [-0.294, 0.566, -0.05],
            [0.83, -0.0623, -0.0091],
            [-0.33, 0.504, 0.509],
        ] {
            let made = mapped(color);
            assert!(is_within(made), "{made:?}");
            let [lightness, a, b] = to_oklab(made);
            let [expected, original_a, original_b] = to_oklab(color);
            assert!((lightness - expected).abs() < 0.03, "{color:?}: {made:?}");
            let turned = (a * original_b - b * original_a).abs() / original_a.hypot(original_b);
            assert!(turned < 0.03, "{color:?}: {made:?}");
        }
    }

    #[test]
    fn a_color_beyond_every_display_is_white_or_black() {
        assert_eq!(mapped([4.0, 3.0, 5.0]), [1.0; 3]);
        assert_eq!(mapped([-0.1, -0.2, -0.1]), [0.0; 3]);
        assert_eq!(mapped([f32::NAN; 3]), [0.0; 3]);
    }
}
