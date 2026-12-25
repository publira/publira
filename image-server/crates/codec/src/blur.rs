use crate::raster::Raster;

/// Blurs an image by a Gaussian of `sigma` pixels, one direction after the
/// other. What lies past an edge is taken to look like the edge, so that the
/// border does not darken.
pub(crate) fn blurred(raster: &Raster, sigma: f64) -> Raster {
    let kernel = kernel(sigma);
    let count = raster.channels.count();
    let (width, height) = (raster.width as usize, raster.height as usize);
    // Along a line of `length` samples, each `step` from the next.
    let along = |samples: &[u8], step: usize, length: usize| -> Vec<u8> {
        (0..samples.len())
            .map(|index| {
                let position = index / step % length;
                let start = index - position * step;
                let sum: f64 = (position..)
                    .zip(&kernel)
                    .map(|(reached, weight)| {
                        let source = reached.saturating_sub(kernel.len() / 2).min(length - 1);
                        f64::from(samples[start + source * step]) * weight
                    })
                    .sum();
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "clamped to a byte"
                )]
                let blurred = sum.round().clamp(0.0, 255.0) as u8;
                blurred
            })
            .collect()
    };
    let pixels = along(&raster.pixels, count, width);
    let pixels = along(&pixels, count * width, height);
    Raster {
        pixels,
        ..raster.clone()
    }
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
