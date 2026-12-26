//! Maps the range of an image in PQ or HLG to that of SDR.

use crate::light::{Rgb, index, table};
use crate::raster::Sample;

/// The transfer functions of BT.2100, as ITU-T H.273 numbers them.
pub(crate) const PQ: u8 = 16;
pub(crate) const HLG: u8 = 18;

/// What SDR white is shown at next to HDR, in cd/m², as BT.2408 has it.
pub(crate) const SDR_WHITE: f64 = 203.0;

/// The largest sample of PQ, in cd/m².
pub(crate) const PQ_PEAK: f64 = 10_000.0;

/// The display HLG is shown on, in cd/m², and the gamma BT.2100 gives it.
const HLG_PEAK: f64 = 1000.0;
const HLG_GAMMA: f64 = 1.2;

const M1: f64 = 2610.0 / 16384.0;
const M2: f64 = 2523.0 / 4096.0 * 128.0;
const C1: f64 = 3424.0 / 4096.0;
const C2: f64 = 2413.0 / 4096.0 * 32.0;
const C3: f64 = 2392.0 / 4096.0 * 32.0;

/// The luminance of a PQ sample from 0 to 1, in cd/m².
fn pq_light(sample: f64) -> f64 {
    let power = sample.powf(1.0 / M2);
    let light = (power - C1).max(0.0) / (C2 - C3 * power);
    light.powf(1.0 / M1) * PQ_PEAK
}

/// The PQ sample, from 0 to 1, of a luminance in cd/m².
pub(crate) fn pq_sample(light: f64) -> f64 {
    let power = (light / PQ_PEAK).powf(M1);
    ((C1 + C2 * power) / (1.0 + C3 * power)).powf(M2)
}

/// The light of the scene that an HLG sample stands for, both from 0 to 1.
fn hlg_light(sample: f64) -> f64 {
    const A: f64 = 0.178_832_77;
    const B: f64 = 1.0 - 4.0 * A;
    if sample <= 0.5 {
        return sample * sample / 3.0;
    }
    let c = 0.5 - A * (4.0 * A).ln();
    (((sample - c) / A).exp() + B) / 12.0
}

/// The curve of BT.2390 (EETF) from a black of 0 and a peak to SDR white. It
/// leaves everything below its knee as it is, and all of an image that is no
/// brighter than SDR white.
struct Curve {
    /// The PQ sample of the peak, which the rest is a part of.
    peak: f64,
    white: f64,
    knee: f64,
}

impl Curve {
    fn from(peak: f64) -> Self {
        let peak = pq_sample(peak);
        let white = (pq_sample(SDR_WHITE) / peak).min(1.0);
        Self {
            peak,
            white,
            knee: 1.5 * white - 0.5,
        }
    }

    /// By how much a luminance is multiplied for SDR white to be 1.
    fn factor(&self, light: f64) -> f64 {
        let part = (pq_sample(light) / self.peak).min(1.0);
        if part <= self.knee || self.white >= 1.0 {
            return 1.0 / SDR_WHITE;
        }
        let t = (part - self.knee) / (1.0 - self.knee);
        let (t2, t3) = (t * t, t * t * t);
        let mapped = (2.0 * t3 - 3.0 * t2 + 1.0) * self.knee
            + (t3 - 2.0 * t2 + t) * (1.0 - self.knee)
            + (3.0 * t2 - 2.0 * t3) * self.white;
        pq_light(mapped * self.peak) / light / SDR_WHITE
    }
}

/// Maps the colors of one image. A color is multiplied by what the curve makes
/// of its largest channel, so that its hue and its saturation stay, and no
/// channel goes past white.
pub(crate) struct ToneMap {
    /// The light of each sample, in cd/m² for PQ.
    light: Vec<f32>,
    kind: Kind,
}

enum Kind {
    /// The largest channel is a sample, so that a table has what each is
    /// multiplied by.
    Pq { factors: Vec<f32> },
    /// The largest channel depends on all three.
    Hlg { curve: Curve, luminance: Rgb },
}

impl ToneMap {
    /// The curve starts at the brightest channel of the `pixels` that are not
    /// transparent.
    pub(crate) fn of<'a, S: Sample>(
        pixels: impl Iterator<Item = &'a [S]>,
        is_hlg: bool,
        luminance: Rgb,
    ) -> Self {
        let colors = pixels
            .filter(|pixel| pixel.get(3).is_none_or(|alpha| index(*alpha) > 0))
            .map(|pixel| [pixel[0], pixel[1], pixel[2]].map(index));
        if is_hlg {
            let light = table::<S>(hlg_light);
            let peak = colors
                .map(|color| largest(displayed(color.map(|sample| light[sample]), luminance)))
                .fold(0.0, f32::max);
            let curve = Curve::from(peak.into());
            let kind = Kind::Hlg { curve, luminance };
            return Self { light, kind };
        }
        let peak = colors.flatten().max().unwrap_or_default();
        let light = table::<S>(pq_light);
        let curve = Curve::from(light[peak].into());
        let factors = table::<S>(|sample| curve.factor(pq_light(sample)));
        let kind = Kind::Pq { factors };
        Self { light, kind }
    }

    /// The linear light of a color, given as the places of its samples in a
    /// [`table`], in its own primaries and with SDR white as 1.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a sample has far fewer digits than either type"
    )]
    pub(crate) fn mapped(&self, color: [usize; 3]) -> Rgb {
        let light = color.map(|sample| self.light[sample]);
        let (light, factor) = match &self.kind {
            Kind::Pq { factors } => {
                let [red, green, blue] = color;
                (light, factors[red.max(green).max(blue)])
            }
            Kind::Hlg { curve, luminance } => {
                let light = displayed(light, *luminance);
                (light, curve.factor(largest(light).into()) as f32)
            }
        };
        light.map(|channel| channel * factor)
    }
}

fn largest([red, green, blue]: Rgb) -> f32 {
    red.max(green).max(blue)
}

/// The light a display shows, in cd/m², for that of a scene: the OOTF of BT.2100.
#[expect(
    clippy::cast_possible_truncation,
    reason = "constants with a few digits"
)]
fn displayed(scene: Rgb, luminance: Rgb) -> Rgb {
    let weighted = scene
        .iter()
        .zip(luminance)
        .map(|(light, weight)| light * weight);
    let gain = HLG_PEAK as f32 * weighted.sum::<f32>().powf((HLG_GAMMA - 1.0) as f32);
    scene.map(|light| light * gain)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_near(value: f64, expected: f64, tolerance: f64) {
        let difference = (value - expected).abs();
        assert!(difference <= tolerance, "{value}, not {expected}");
    }

    /// Those BT.2408 lists.
    #[test]
    fn the_transfer_functions_have_the_published_values() {
        assert_near(pq_sample(203.0), 0.581, 0.001);
        assert_near(pq_sample(1000.0), 0.752, 0.001);
        assert_near(pq_light(1.0), 10_000.0, 1e-6);
        assert_near(pq_light(pq_sample(100.0)), 100.0, 1e-9);
        let gray = |sample: f64| hlg_light(sample).powf(HLG_GAMMA) * HLG_PEAK;
        assert_near(gray(0.75), 203.0, 1.0);
        assert_near(gray(1.0), 1000.0, 0.01);
    }

    #[test]
    fn the_curve_ends_at_white_and_keeps_what_is_dark() {
        for peak in [250.0, 1000.0, 10_000.0] {
            let curve = Curve::from(peak);
            let mapped = |light: f64| light * curve.factor(light);
            assert_near(mapped(peak), 1.0, 1e-6);
            assert_near(mapped(5.0), 5.0 / SDR_WHITE, 1e-9);
            let steps = (0..=1000).map(|step| mapped(peak * f64::from(step) / 1000.0));
            assert!(steps.is_sorted(), "a brighter pixel comes out darker");
        }
        let dim = Curve::from(150.0);
        assert_near(150.0 * dim.factor(150.0), 150.0 / SDR_WHITE, 1e-9);
        let black = Curve::from(0.0);
        assert!(black.factor(0.0).is_finite());
    }
}
