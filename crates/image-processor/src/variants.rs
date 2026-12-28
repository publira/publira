//! The Connect service `publira.image.v1.ImageVariantService`.

use std::num::NonZeroU32;

use connectrpc::{RequestContext, ServiceRequest, ServiceResult};
use publira_image_codec::{
    Inspected, Limits, Made, Master, Rect, Shape, Variant, VariantFormat, crop, episode_preview,
    inspect, page_variants,
};

use crate::connect::publira::image::v1::ImageVariantService;
use crate::error::Refusal;
use crate::proto::publira::image::v1::{
    self as proto, CropImageRequest, CropImageResponse, CropRect, GeneratePageVariantsRequest,
    GeneratePageVariantsResponse, ImageMaster, ImageVariant, InspectImageRequest,
    InspectImageResponse, RenderEpisodePreviewRequest, RenderEpisodePreviewResponse,
};
use crate::service::{Admitted, Service};

/// The most images one request may ask for, which bounds how long it keeps its
/// slot. A whole eye-catch is twelve.
const MAX_VARIANTS: usize = 16;

/// The most the variants of one request may take together. A PNG of 20 MiB is
/// stored at its own size and at up to three widths below it. A master may take as
/// much as an original beside them.
const MAX_VARIANT_BYTES: u64 = 64 << 20;

impl Service {
    fn variant_limits(&self) -> Limits {
        Limits {
            output_bytes: MAX_VARIANT_BYTES,
            ..self.limits
        }
    }

    async fn inspected(
        &self,
        request: ServiceRequest<'_, InspectImageRequest>,
        admitted: &Admitted,
    ) -> Result<Inspected, Refusal> {
        let limits = self.variant_limits();
        let request = request.to_owned_view();
        self.run(admitted, move |_| {
            let request = request.reborrow();
            inspect(request.image, request.content_type, &limits)
        })
        .await
    }

    async fn page_variants(
        &self,
        request: ServiceRequest<'_, GeneratePageVariantsRequest>,
        admitted: &Admitted,
    ) -> Result<Made, Refusal> {
        if request.widths.len() > MAX_VARIANTS {
            return Err(too_many("widths"));
        }
        let widths: Option<Vec<NonZeroU32>> = request
            .widths
            .iter()
            .map(|width| NonZeroU32::new(*width))
            .collect();
        let widths = widths.ok_or_else(|| Refusal::invalid_argument("a width is zero"))?;
        let limits = self.variant_limits();
        let request = request.to_owned_view();
        self.run(admitted, move |cancellation| {
            let request = request.reborrow();
            page_variants(
                request.image,
                request.content_type,
                &widths,
                request.with_master,
                &limits,
                cancellation,
            )
        })
        .await
    }

    async fn cropped(
        &self,
        request: ServiceRequest<'_, CropImageRequest>,
        admitted: &Admitted,
    ) -> Result<Made, Refusal> {
        if request.shapes.len() > MAX_VARIANTS {
            return Err(too_many("shapes"));
        }
        if request.shapes.is_empty() {
            return Err(Refusal::invalid_argument("shapes names no variant"));
        }
        let shapes = request.shapes.iter().map(shape);
        let shapes = shapes.collect::<Result<Vec<Shape>, Refusal>>()?;
        let part = request.crop.as_option().map(|part| Rect {
            x: part.x,
            y: part.y,
            width: part.width,
            height: part.height,
        });
        let limits = self.variant_limits();
        let request = request.to_owned_view();
        self.run(admitted, move |cancellation| {
            let request = request.reborrow();
            crop(
                request.image,
                request.content_type,
                part,
                &shapes,
                request.with_master,
                &limits,
                cancellation,
            )
        })
        .await
    }

    async fn preview(
        &self,
        request: ServiceRequest<'_, RenderEpisodePreviewRequest>,
        admitted: &Admitted,
    ) -> Result<Variant, Refusal> {
        let limits = self.variant_limits();
        let request = request.to_owned_view();
        self.run(admitted, move |cancellation| {
            episode_preview(request.reborrow().image, &limits, cancellation)
        })
        .await
    }
}

fn too_many(field: &str) -> Refusal {
    Refusal::invalid_argument(format!("{field} names more than {MAX_VARIANTS} variants"))
}

fn shape(shape: &proto::VariantShapeView<'_>) -> Result<Shape, Refusal> {
    let format = match shape.format.as_known() {
        Some(proto::VariantFormat::VARIANT_FORMAT_JPEG) => VariantFormat::Jpeg,
        Some(proto::VariantFormat::VARIANT_FORMAT_PNG) => VariantFormat::Png,
        Some(proto::VariantFormat::VARIANT_FORMAT_UNSPECIFIED) | None => {
            return Err(Refusal::invalid_argument("a shape names no format"));
        }
    };
    let aspect = match (
        NonZeroU32::new(shape.aspect_width),
        NonZeroU32::new(shape.aspect_height),
    ) {
        (Some(width), Some(height)) => Some((width, height)),
        (None, None) => None,
        _ => {
            return Err(Refusal::invalid_argument(
                "a shape names one side of its proportions alone",
            ));
        }
    };
    Ok(Shape {
        aspect,
        width: NonZeroU32::new(shape.max_width),
        height: NonZeroU32::new(shape.max_height),
        format,
    })
}

fn message(variant: Variant) -> ImageVariant {
    let part = CropRect {
        x: variant.part.x,
        y: variant.part.y,
        width: variant.part.width,
        height: variant.part.height,
        ..Default::default()
    };
    ImageVariant {
        image: variant.bytes,
        content_type: variant.format.content_type().into(),
        width: variant.width,
        height: variant.height,
        part: part.into(),
        ..Default::default()
    }
}

fn master_message(master: Master) -> ImageMaster {
    ImageMaster {
        image: master.bytes,
        content_type: master.format.content_type().into(),
        width: master.width,
        height: master.height,
        ..Default::default()
    }
}

#[expect(
    refining_impl_trait,
    reason = "nothing names the response types but the generated dispatcher"
)]
impl ImageVariantService for Service {
    async fn inspect_image(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, InspectImageRequest>,
    ) -> ServiceResult<InspectImageResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.inspected(request, admitted).await, |inspected| {
            InspectImageResponse {
                content_type: inspected.format.content_type().into(),
                width: inspected.width,
                height: inspected.height,
                ..Default::default()
            }
        })
    }

    async fn generate_page_variants(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GeneratePageVariantsRequest>,
    ) -> ServiceResult<GeneratePageVariantsResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.page_variants(request, admitted).await, |made| {
            GeneratePageVariantsResponse {
                variants: made.variants.into_iter().map(message).collect(),
                master: made.master.map(master_message).into(),
                ..Default::default()
            }
        })
    }

    async fn crop_image(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, CropImageRequest>,
    ) -> ServiceResult<CropImageResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.cropped(request, admitted).await, |made| {
            CropImageResponse {
                variants: made.variants.into_iter().map(message).collect(),
                master: made.master.map(master_message).into(),
                ..Default::default()
            }
        })
    }

    async fn render_episode_preview(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RenderEpisodePreviewRequest>,
    ) -> ServiceResult<RenderEpisodePreviewResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.preview(request, admitted).await, |preview| {
            RenderEpisodePreviewResponse {
                preview: message(preview).into(),
                ..Default::default()
            }
        })
    }
}
