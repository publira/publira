use std::num::NonZeroU32;

use crate::Transform;
use crate::orientation::Orientation;

/// The box an image is scaled down to fit, as it is displayed. A side left out
/// does not limit it.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Bounds {
    pub(crate) width: Option<NonZeroU32>,
    pub(crate) height: Option<NonZeroU32>,
}

impl From<&Transform> for Bounds {
    fn from(transform: &Transform) -> Self {
        Self {
            width: transform.width,
            height: transform.height,
        }
    }
}

/// The size an image is scaled down to, as it is stored: the orientation is
/// applied after the resize.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Plan {
    pub(crate) width: u32,
    pub(crate) height: u32,
    /// How many stored pixels make one, 1 or more.
    pub(crate) factor: f64,
}

impl Plan {
    pub(crate) fn new(width: u32, height: u32, orientation: Orientation, bounds: Bounds) -> Self {
        let (box_width, box_height) = if orientation.swaps_sides() {
            (bounds.height, bounds.width)
        } else {
            (bounds.width, bounds.height)
        };
        let shrink = |side: u32, limit: Option<NonZeroU32>| {
            limit.map_or(1.0, |limit| f64::from(side) / f64::from(limit.get()))
        };
        let (by_width, by_height) = (shrink(width, box_width), shrink(height, box_height));
        let factor = by_width.max(by_height);
        if factor <= 1.0 {
            return Self {
                width,
                height,
                factor: 1.0,
            };
        }

        // The side that limits the fit is exactly the box's, and the other one
        // is rounded half up, as bimg does.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a positive quotient no larger than the u32 it is made of"
        )]
        let scaled = |side: u32| ((f64::from(side) / factor + 0.5).floor() as u32).max(1);
        let exact = |limit: Option<NonZeroU32>, side: u32| limit.map_or(side, NonZeroU32::get);
        if by_width >= by_height {
            Self {
                width: exact(box_width, width),
                height: scaled(height),
                factor,
            }
        } else {
            Self {
                width: scaled(width),
                height: exact(box_height, height),
                factor,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(size: (u32, u32), limits: (u32, u32)) -> (u32, u32) {
        let bounds = Bounds {
            width: NonZeroU32::new(limits.0),
            height: NonZeroU32::new(limits.1),
        };
        let plan = Plan::new(size.0, size.1, Orientation::default(), bounds);
        (plan.width, plan.height)
    }

    #[test]
    fn scales_down_to_the_side_that_limits_the_fit() {
        assert_eq!(plan((480, 320), (0, 0)), (480, 320));
        assert_eq!(plan((480, 320), (240, 0)), (240, 160));
        assert_eq!(plan((480, 320), (0, 100)), (150, 100));
        assert_eq!(plan((480, 320), (100, 40)), (60, 40));
        assert_eq!(plan((480, 320), (30, 40)), (30, 20));
    }

    #[test]
    fn rounds_the_other_side_half_up() {
        assert_eq!(plan((480, 320), (333, 0)), (333, 222));
        assert_eq!(plan((100, 50), (25, 0)), (25, 13));
        assert_eq!(plan((100, 49), (25, 0)), (25, 12));
    }

    #[test]
    fn never_enlarges() {
        assert_eq!(plan((480, 320), (4000, 4000)), (480, 320));
        assert_eq!(plan((480, 320), (4000, 160)), (240, 160));
    }

    #[test]
    fn keeps_a_sliver_one_pixel_wide() {
        assert_eq!(plan((10_000, 10), (100, 0)), (100, 1));
        assert_eq!(plan((1, 10_000), (0, 10)), (1, 10));
    }
}
