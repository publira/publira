package ownerimages

import (
	"context"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// maxUploadsInFlight bounds the requests about uploaded images with the image
	// processing service at once, whatever number of people they are from.
	maxUploadsInFlight = 4
	// uploadTries sends an image the service did not start on again for about 4
	// seconds, which outlasts a burst of conversions. A request holds a database
	// connection all the while, and whoever sent one image can send it again.
	uploadTries = 4
)

// Processor makes the variants [Store] and [ReplaceType] store of an upload:
// through the image processing service, or in this process with imageproc when
// it is nil. Either way a method makes what the function of imageproc it is
// named after makes.
//
// An upload that is refused gets the error it gets from imageproc, and a
// failure that says nothing about the upload wraps
// [imageprocessor.ErrNoRenditions].
type Processor struct {
	uploads *imageprocessor.Uploader
}

// NewProcessor answers a Processor for the service at url, as
// imageprocessor.URLFromEnv reads it, and nil when url is empty. The bound on
// the requests in flight is the Processor's, so an API builds one.
func NewProcessor(url string) *Processor {
	if url == "" {
		return nil
	}
	return &Processor{uploads: imageprocessor.NewUploader(url, maxUploadsInFlight, uploadTries)}
}

// EyeCatch is [imageproc.BuildEyeCatchVariants].
func (p *Processor) EyeCatch(ctx context.Context, data []byte, contentType string) ([]imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildEyeCatchVariants(data, contentType)
	}
	return p.build(ctx, data, contentType, imageproc.EyeCatchMaxBytes, imageproc.PlanEyeCatch)
}

// EyeCatchAspect is [imageproc.BuildEyeCatchAspectVariants].
func (p *Processor) EyeCatchAspect(ctx context.Context, data []byte, contentType, variantType string, crop *imageproc.CropRect) ([]imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildEyeCatchAspectVariants(data, contentType, variantType, crop)
	}
	return p.build(ctx, data, contentType, imageproc.EyeCatchMaxBytes, func(upload imageproc.Header) (imageproc.Plan, error) {
		return imageproc.PlanEyeCatchAspect(upload, variantType, crop)
	})
}

// Icon is [imageproc.BuildIcon].
func (p *Processor) Icon(ctx context.Context, data []byte, contentType string) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildIcon(data, contentType)
	}
	return p.buildOne(ctx, data, contentType, imageproc.IconMaxBytes, imageproc.PlanIcon)
}

// UserIcon is [imageproc.BuildUserIcon].
func (p *Processor) UserIcon(ctx context.Context, data []byte, contentType string, crop *imageproc.CropRect) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildUserIcon(data, contentType, crop)
	}
	return p.buildOne(ctx, data, contentType, imageproc.UserIconMaxBytes, func(upload imageproc.Header) (imageproc.Plan, error) {
		return imageproc.PlanUserIcon(upload, crop)
	})
}

// CreatorIcon is [imageproc.BuildCreatorIcon].
func (p *Processor) CreatorIcon(ctx context.Context, data []byte, contentType string, crop *imageproc.CropRect) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildCreatorIcon(data, contentType, crop)
	}
	return p.buildOne(ctx, data, contentType, imageproc.CreatorIconMaxBytes, func(upload imageproc.Header) (imageproc.Plan, error) {
		return imageproc.PlanCreatorIcon(upload, crop)
	})
}

// Logo is [imageproc.BuildLogo].
func (p *Processor) Logo(ctx context.Context, data []byte, contentType string) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildLogo(data, contentType)
	}
	return p.buildOne(ctx, data, contentType, imageproc.LogoMaxBytes, imageproc.PlanLogo)
}

// BrandMark is [imageproc.BuildBrandMark].
func (p *Processor) BrandMark(ctx context.Context, data []byte, contentType, variantType string) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildBrandMark(data, contentType, variantType)
	}
	return p.buildOne(ctx, data, contentType, imageproc.LogoMaxBytes, func(upload imageproc.Header) (imageproc.Plan, error) {
		return imageproc.PlanBrandMark(upload, variantType)
	})
}

// SignInImage is [imageproc.BuildSignInImage].
func (p *Processor) SignInImage(ctx context.Context, data []byte, contentType string) (imageproc.Variant, error) {
	if p == nil {
		return imageproc.BuildSignInImage(data, contentType)
	}
	return p.buildOne(ctx, data, contentType, imageproc.SignInImageMaxBytes, imageproc.PlanSignInImage)
}

// build has the service carry out the plan made of an upload's header.
func (p *Processor) build(ctx context.Context, data []byte, contentType string, maxBytes int, plan func(imageproc.Header) (imageproc.Plan, error)) ([]imageproc.Variant, error) {
	if err := imageproc.CheckUpload(data, contentType, maxBytes); err != nil {
		return nil, err
	}
	header, err := p.uploads.Inspect(ctx, data, contentType)
	if err != nil {
		return nil, err
	}
	planned, err := plan(header)
	if err != nil {
		return nil, err
	}
	made, err := p.uploads.Crop(ctx, data, contentType, planned)
	if err != nil {
		return nil, err
	}
	variants := make([]imageproc.Variant, 0, len(made))
	for i, variant := range made {
		variants = append(variants, planned.Shapes[i].Variant(variant.Width, variant.Height, variant.Data))
	}
	return variants, nil
}

func (p *Processor) buildOne(ctx context.Context, data []byte, contentType string, maxBytes int, plan func(imageproc.Header) (imageproc.Plan, error)) (imageproc.Variant, error) {
	variants, err := p.build(ctx, data, contentType, maxBytes, plan)
	if err != nil {
		return imageproc.Variant{}, err
	}
	return variants[0], nil
}
