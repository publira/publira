package imageproc

import (
	"fmt"
	"image"
	"math"
)

// Header is what the header of an upload says of it.
type Header struct {
	// ContentType is the MIME type of the format the bytes are in, whichever
	// type the upload was declared with.
	ContentType string
	// Width and Height are the size a browser shows the upload at, with a JPEG's
	// EXIF orientation applied.
	Width  int
	Height int
}

// Plan is what to make of an upload: the images to store, and the part of it
// they are cut from.
//
// The sizes an upload has to have and the variants made of it are decided here,
// from its header, so that they are the same whether BuildEyeCatchVariants and
// the functions beside it carry the plan out or the image processing service
// does.
type Plan struct {
	// Crop is the part to keep, or nil for the whole upload.
	Crop   *CropRect
	Shapes []Shape
}

// Shape is one image to make of the part of an upload that is kept.
type Shape struct {
	VariantType string
	Label       string
	ContentType string
	// AspectWidth and AspectHeight are the proportions the part is cut to around
	// its centre, or zero for the ones it has.
	AspectWidth  int
	AspectHeight int
	// MaxWidth and MaxHeight are the box the cut is scaled down to, zero for a
	// side left unbounded. A cut that fits already keeps its size.
	MaxWidth  int
	MaxHeight int
}

// Variant names data, an image of this shape encoded at width x height.
func (s Shape) Variant(width, height int, data []byte) Variant {
	return Variant{
		VariantType: s.VariantType,
		Label:       s.Label,
		ContentType: s.ContentType,
		Extension:   extensionOf(s.ContentType),
		Width:       width,
		Height:      height,
		Data:        data,
	}
}

// cut returns the largest rectangle of the shape's proportions in the centre of
// a width x height image.
func (s Shape) cut(width, height int) image.Rectangle {
	if s.AspectWidth == 0 {
		return image.Rect(0, 0, width, height)
	}
	ratio := float64(s.AspectWidth) / float64(s.AspectHeight)
	cutWidth, cutHeight := width, height
	if float64(width)/float64(height) > ratio {
		cutWidth = min(width, int(math.Round(float64(height)*ratio)))
	} else {
		cutHeight = min(height, int(math.Round(float64(width)/ratio)))
	}
	return image.Rect(0, 0, cutWidth, cutHeight).Add(image.Pt((width-cutWidth)/2, (height-cutHeight)/2))
}

// fit returns the size a width x height cut is scaled down to.
func (s Shape) fit(width, height int) (int, int) {
	limitWidth, limitHeight := width, height
	if s.MaxWidth > 0 {
		limitWidth = min(width, s.MaxWidth)
	}
	if s.MaxHeight > 0 {
		limitHeight = min(height, s.MaxHeight)
	}
	if width*limitHeight >= height*limitWidth {
		return limitWidth, scaledHeight(width, height, limitWidth)
	}
	return scaledHeight(height, width, limitHeight), limitHeight
}

// check refuses a rectangle a width x height image cannot hold, with
// ErrInvalidCrop, so a caller can report the selection rather than the image
// the editor picked.
func (r CropRect) check(width, height int) error {
	if r.Width <= 0 || r.Height <= 0 {
		return fmt.Errorf("%w: crop size must be positive, got %dx%d", ErrInvalidCrop, r.Width, r.Height)
	}
	if r.X < 0 || r.Y < 0 || r.X+r.Width > width || r.Y+r.Height > height {
		return fmt.Errorf("%w: crop %dx%d at (%d,%d) falls outside the %dx%d image", ErrInvalidCrop, r.Width, r.Height, r.X, r.Y, width, height)
	}
	return nil
}

// part returns the size of what crop keeps of the upload.
func (h Header) part(crop *CropRect) (width, height int, err error) {
	if crop == nil {
		return h.Width, h.Height, nil
	}
	if err := crop.check(h.Width, h.Height); err != nil {
		return 0, 0, err
	}
	return crop.Width, crop.Height, nil
}

// photoContentType is the format of an image that is a photograph as often as
// artwork: a JPEG upload stays JPEG, and anything else is stored as PNG.
func (h Header) photoContentType() string {
	if h.ContentType == "image/jpeg" {
		return "image/jpeg"
	}
	return "image/png"
}

// PlanEyeCatch plans what BuildEyeCatchVariants makes.
func PlanEyeCatch(upload Header) (Plan, error) {
	if upload.Width < EyeCatchMinWidth || upload.Height < EyeCatchMinHeight {
		return Plan{}, fmt.Errorf("eye_catch image must be at least %dx%d", EyeCatchMinWidth, EyeCatchMinHeight)
	}
	plan := Plan{}
	for _, spec := range eyeCatchAspectSpecs {
		plan.Shapes = append(plan.Shapes, spec.shapes(upload)...)
	}
	return plan, nil
}

// PlanEyeCatchAspect plans what BuildEyeCatchAspectVariants makes.
func PlanEyeCatchAspect(upload Header, variantType string, crop *CropRect) (Plan, error) {
	spec, ok := lookupEyeCatchAspectSpec(variantType)
	if !ok {
		return Plan{}, fmt.Errorf("unknown eye_catch aspect ratio %q", variantType)
	}
	width, height, err := upload.part(crop)
	if err != nil {
		return Plan{}, err
	}
	shapes, aspect := spec.shapes(upload), spec.aspect()
	cut := shapes[0].cut(width, height)
	if cut.Dx() < aspect.MinWidth || cut.Dy() < aspect.MinHeight {
		if crop != nil {
			return Plan{}, fmt.Errorf("%w: %s crop must be at least %dx%d after fitting to %d:%d", ErrInvalidCrop, spec.ratio, aspect.MinWidth, aspect.MinHeight, spec.aspectW, spec.aspectH)
		}
		return Plan{}, fmt.Errorf("%s image must be at least %dx%d after cropping to %d:%d", spec.ratio, aspect.MinWidth, aspect.MinHeight, spec.aspectW, spec.aspectH)
	}
	return Plan{Crop: crop, Shapes: shapes}, nil
}

// shapes are the ratio's delivery sizes. An upload is refused unless it holds
// the largest of them, so each comes out at the width its label states.
func (s eyeCatchAspectSpec) shapes(upload Header) []Shape {
	shapes := make([]Shape, 0, len(s.widthSteps))
	for _, width := range s.widthSteps {
		shapes = append(shapes, Shape{
			VariantType:  s.ratio,
			Label:        fmt.Sprintf("%s_%dw", s.ratio, width),
			ContentType:  outputContentType(upload.ContentType),
			AspectWidth:  s.aspectW,
			AspectHeight: s.aspectH,
			MaxWidth:     width,
		})
	}
	return shapes
}

// PlanIcon plans what BuildIcon makes.
func PlanIcon(upload Header) (Plan, error) {
	return planSquare(upload, nil, IconMinDimension, Shape{
		VariantType: TenantVariantTypeIcon,
		ContentType: "image/png",
		MaxWidth:    IconMaxDimension,
	})
}

// PlanUserIcon plans what BuildUserIcon makes.
func PlanUserIcon(upload Header, crop *CropRect) (Plan, error) {
	return planSquare(upload, crop, UserIconMinDimension, Shape{
		ContentType: upload.photoContentType(),
		MaxWidth:    UserIconMaxDimension,
	})
}

// PlanCreatorIcon plans what BuildCreatorIcon makes.
func PlanCreatorIcon(upload Header, crop *CropRect) (Plan, error) {
	return planSquare(upload, crop, CreatorIconMinDimension, Shape{
		ContentType: upload.photoContentType(),
		MaxWidth:    CreatorIconMaxDimension,
	})
}

// planSquare plans an icon: shape, made square, of an upload that is at least
// minDimension on a side once it is.
func planSquare(upload Header, crop *CropRect, minDimension int, shape Shape) (Plan, error) {
	width, height, err := upload.part(crop)
	if err != nil {
		return Plan{}, err
	}
	shape.Label = originalLabel
	shape.AspectWidth, shape.AspectHeight, shape.MaxHeight = 1, 1, shape.MaxWidth
	if shape.cut(width, height).Dx() < minDimension {
		if crop != nil {
			return Plan{}, fmt.Errorf("%w: icon crop must be at least %dx%d after fitting to a square", ErrInvalidCrop, minDimension, minDimension)
		}
		return Plan{}, fmt.Errorf("icon image must be at least %dx%d", minDimension, minDimension)
	}
	return Plan{Crop: crop, Shapes: []Shape{shape}}, nil
}

// PlanLogo plans what BuildLogo makes.
func PlanLogo(upload Header) (Plan, error) {
	return planLogoLike(upload, TenantVariantTypeLogo, "logo", LogoMinDimension)
}

// PlanBrandMark plans what BuildBrandMark makes.
func PlanBrandMark(upload Header, variantType string) (Plan, error) {
	return planLogoLike(upload, variantType, "brand mark", 0)
}

// planLogoLike plans an image that keeps its proportions, holding its shortest
// edge to minShortEdge, both on upload and after scaling. name says which image
// an error is about.
func planLogoLike(upload Header, variantType, name string, minShortEdge int) (Plan, error) {
	if upload.Width < minShortEdge || upload.Height < minShortEdge {
		return Plan{}, fmt.Errorf("%s image must be at least %dx%d", name, minShortEdge, minShortEdge)
	}
	shape := Shape{
		VariantType: variantType,
		Label:       originalLabel,
		ContentType: "image/png",
		MaxWidth:    LogoMaxDimension,
		MaxHeight:   LogoMaxDimension,
	}
	// The floor on the shortest edge applies after scaling too. Both edges can
	// clear 32 px on upload and still fail here: bringing the longest edge of
	// something like 20000x40 within 1024 px crushes the short edge to a few
	// pixels, storing an image no longer usable as a logo.
	width, height := shape.fit(upload.Width, upload.Height)
	if width < minShortEdge || height < minShortEdge {
		return Plan{}, fmt.Errorf("%s image aspect ratio is too extreme: %dx%d after scaling is below %dpx", name, width, height, minShortEdge)
	}
	return Plan{Shapes: []Shape{shape}}, nil
}

// PlanSignInImage plans what BuildSignInImage makes.
func PlanSignInImage(upload Header) (Plan, error) {
	shape := Shape{
		VariantType: TenantVariantTypeSignIn,
		Label:       originalLabel,
		ContentType: upload.photoContentType(),
		MaxWidth:    SignInImageMaxDimension,
		MaxHeight:   SignInImageMaxDimension,
	}
	width, height := shape.fit(upload.Width, upload.Height)
	if width < SignInImageMinDimension || height < SignInImageMinDimension {
		return Plan{}, fmt.Errorf("sign-in image must be at least %dx%d after scaling to %dpx on its longest edge, got %dx%d", SignInImageMinDimension, SignInImageMinDimension, SignInImageMaxDimension, width, height)
	}
	return Plan{Shapes: []Shape{shape}}, nil
}

// build carries out the plan made of an upload's header in this process.
func build(raw []byte, contentType string, maxBytes int, plan func(Header) (Plan, error)) ([]Variant, error) {
	in, err := inspectUpload(raw, contentType, maxBytes)
	if err != nil {
		return nil, err
	}
	planned, err := plan(in.header())
	if err != nil {
		return nil, err
	}
	src, err := in.decode()
	if err != nil {
		return nil, err
	}
	if crop := planned.Crop; crop != nil {
		src = subImage(src, image.Rect(crop.X, crop.Y, crop.X+crop.Width, crop.Y+crop.Height).Add(src.Bounds().Min))
	}

	variants := make([]Variant, 0, len(planned.Shapes))
	for _, shape := range planned.Shapes {
		bounds := src.Bounds()
		cut := subImage(src, shape.cut(bounds.Dx(), bounds.Dy()).Add(bounds.Min))
		width, height := shape.fit(cut.Bounds().Dx(), cut.Bounds().Dy())
		encoded, err := encode(cut, width, height, shape.ContentType)
		if err != nil {
			return nil, fmt.Errorf("encode %s %s: %w", shape.VariantType, shape.Label, err)
		}
		variants = append(variants, shape.Variant(width, height, encoded))
	}
	return variants, nil
}

// buildOne is build for a plan of one image.
func buildOne(raw []byte, contentType string, maxBytes int, plan func(Header) (Plan, error)) (Variant, error) {
	variants, err := build(raw, contentType, maxBytes, plan)
	if err != nil {
		return Variant{}, err
	}
	return variants[0], nil
}
