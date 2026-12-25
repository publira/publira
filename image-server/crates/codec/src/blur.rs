use crate::raster::{Raster, Sample, Samples, each_depth};

/// Blurs an image by a Gaussian of `sigma` pixels, one direction after the
/// other. What lies past an edge is taken to look like the edge, so that the
/// border does not darken. The gain map, which is not blurred with it, is left
/// out.
pub(crate) fn blurred(raster: &Raster, sigma: f64) -> Raster {
    let kernel = kernel(sigma);
    let count = raster.channels.count();
    let (width, height) = (raster.width as usize, raster.height as usize);
    let samples = each_depth!(&raster.samples, samples => {
        let blurred = blurred_along(samples, &kernel, count, width);
        blurred_along(&blurred, &kernel, count * width, height)
    });
    Raster {
        samples,
        color: raster.color.clone(),
        gain_map: None,
        ..*raster
    }
}

/// Blurs along lines of `length` samples, each `step` from the next.
fn blurred_along<S: Sample>(samples: &[S], kernel: &[f64], step: usize, length: usize) -> Vec<S> {
    (0..samples.len())
        .map(|index| {
            let position = index / step % length;
            let start = index - position * step;
            let sum: f64 = (position..)
                .zip(kernel)
                .map(|(reached, weight)| {
                    let source = reached.saturating_sub(kernel.len() / 2).min(length - 1);
                    let sample: f64 = samples[start + source * step].into();
                    sample * weight
                })
                .sum();
            S::nearest(sum)
        })
        .collect()
}

/// The weights of a Gaussian, three sigmas to either side of its centre, which
/// add up to one.
fn kernel(sigma: f64) -> Vec<f64> {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a few pixels, for a sigma of a few pixels"
    )]
    let radius = (sigma * 3.0).ceil() as i32;
    let weight = |distance: i32| (-f64::from(distance).powi(2) / (2.0 * sigma * sigma)).exp();
    let total: f64 = (-radius..=radius).map(weight).sum();
    (-radius..=radius)
        .map(|distance| weight(distance) / total)
        .collect()
}
