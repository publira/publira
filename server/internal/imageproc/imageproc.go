package imageproc

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/jpeg"
	"image/png"
	_ "image/png"
	"math"
	"net/http"
	"slices"
	"strings"

	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	// MaxUploadBytes is the largest upload accepted, 20 MiB.
	MaxUploadBytes = 20 << 20
	// MaxPixels is the largest pixel count accepted in an upload.
	MaxPixels = 40_000_000
)

// The errors below name the check that refused an image before decoding it,
// so a caller and a test can tell one refusal from another with errors.Is.
var (
	// ErrNoData marks an empty upload.
	ErrNoData = errors.New("image data is required")
	// ErrTooLarge marks an upload over the byte limit of the function it was
	// given to. Each function has its own limit, which the returned error
	// states alongside it.
	ErrTooLarge = errors.New("image size exceeds the limit")
	// ErrNotImage marks an upload whose content type, declared or sniffed, is
	// not image/*.
	ErrNotImage = errors.New("content_type must be image/*")
	// ErrNotDecodable marks an upload the image decoders cannot read.
	ErrNotDecodable = errors.New("image is not decodable")
	// ErrTooManyPixels marks an image whose declared dimensions exceed
	// MaxPixels. It is returned from the image's header alone, before a single
	// pixel is decoded.
	ErrTooManyPixels = fmt.Errorf("image dimensions exceed %d pixels", MaxPixels)
)

// inspected is an upload that has passed the checks every Build function
// makes before it decodes anything, together with the dimensions and format
// its header declares.
type inspected struct {
	raw    []byte
	config image.Config
	format string
	// orientation is the EXIF orientation decode applies to the pixels, and
	// config has the dimensions they have afterwards. Zero applies none.
	orientation int
}

// CheckUpload holds raw to the checks that read nothing of the image itself:
// present, within maxBytes, and an image/* content type (sniffed when
// contentType is empty).
func CheckUpload(raw []byte, contentType string, maxBytes int) error {
	if len(raw) == 0 {
		return ErrNoData
	}
	if len(raw) > maxBytes {
		return fmt.Errorf("%w of %d bytes", ErrTooLarge, maxBytes)
	}

	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = http.DetectContentType(raw)
	}
	if !strings.HasPrefix(ct, "image/") {
		return ErrNotImage
	}
	return nil
}

// inspect holds raw to the checks every upload is held to before decoding:
// those of CheckUpload, a header image.DecodeConfig can read, positive
// dimensions, and a pixel count within MaxPixels.
//
// The pixel count is what the byte cap cannot bound. A small PNG or WebP can
// declare a canvas far larger than its file, and decoding allocates for the
// declared canvas, so the count is checked from the header and the pixels are
// only reached through the decode method of what this returns.
func inspect(raw []byte, contentType string, maxBytes int) (inspected, error) {
	if err := CheckUpload(raw, contentType, maxBytes); err != nil {
		return inspected{}, err
	}

	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return inspected{}, ErrNotDecodable
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return inspected{}, errors.New("image has invalid dimensions")
	}
	if int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return inspected{}, ErrTooManyPixels
	}
	return inspected{raw: raw, config: cfg, format: format}, nil
}

// inspectUpload is inspect for an image someone uploads, which is taken the
// way up a browser shows it: the dimensions it returns and the pixels its
// decode returns have a JPEG's EXIF orientation applied. A variant is encoded
// without EXIF, so an orientation not applied here is lost, and a crop
// rectangle was framed on the upright image.
func inspectUpload(raw []byte, contentType string, maxBytes int) (inspected, error) {
	in, err := inspect(raw, contentType, maxBytes)
	if err != nil {
		return inspected{}, err
	}
	if sourceFormatContentType(in.format) == "image/jpeg" {
		in.orientation = jpegOrientation(raw)
		if swapsSides(in.orientation) {
			in.config.Width, in.config.Height = in.config.Height, in.config.Width
		}
	}
	return in, nil
}

// decode decodes the pixels of an image inspect or inspectUpload has accepted.
func (in inspected) decode() (image.Image, error) {
	img, _, err := image.Decode(bytes.NewReader(in.raw))
	if err != nil {
		return nil, ErrNotDecodable
	}
	return applyOrientation(img, in.orientation), nil
}

// variantTargetWidths lists the widths, in pixels, the derived images are
// generated at. A target width is skipped when the upload is no wider than it,
// so a variant is never enlarged beyond its source.
var variantTargetWidths = []int{480, 960, 1440}

// PageVariantWidths returns the widths an episode page is scaled down to beside
// its own.
func PageVariantWidths() []int {
	return slices.Clone(variantTargetWidths)
}

// Variant holds one derived image.
type Variant struct {
	// VariantType names the intended use: portrait / square / landscape / og.
	VariantType string
	// Label states the width, as in "w480". Object keys are built from it.
	Label string
	// ContentType is the MIME type, such as "image/jpeg" or "image/png".
	ContentType string
	// Extension is the file extension, such as ".jpg" or ".png".
	Extension string
	// Width and Height are the image size in pixels.
	Width  int
	Height int
	// Data is the encoded image.
	Data []byte
}

// NewPageVariant names data, a page encoded at width x height in contentType.
func NewPageVariant(contentType string, width, height int, data []byte) Variant {
	extension := ".jpg"
	if contentType == "image/png" {
		extension = ".png"
	}
	return Variant{
		Label:       fmt.Sprintf("w%d", width),
		ContentType: contentType,
		Extension:   extension,
		Width:       width,
		Height:      height,
		Data:        data,
	}
}

// BuildVariants derives images at several sizes from raw.
//
// A source wider than 480, 960, or 1440 px is resized down to each of those
// widths, and the returned set also includes the source size itself. Every
// variant, the source size included, is encoded from the decoded pixels, so
// none of them carries the upload's EXIF, XMP, text chunks, or trailing data.
// A JPEG's EXIF orientation is applied to the pixels first, so the sizes are
// those of the page as it is shown. It returns an error when:
//   - the data is empty or exceeds the size cap
//   - content_type is not image/*
//   - the image is undecodable, has non-positive dimensions, or exceeds the
//     pixel cap
func BuildVariants(raw []byte, contentType string) ([]Variant, error) {
	in, err := inspectUpload(raw, contentType, MaxUploadBytes)
	if err != nil {
		return nil, err
	}
	srcImg, err := in.decode()
	if err != nil {
		return nil, err
	}
	sourceWidth, sourceHeight := srcImg.Bounds().Dx(), srcImg.Bounds().Dy()

	outContentType, _ := outputFormat(in.format)
	widths := selectWidths(sourceWidth)

	variants := make([]Variant, 0, len(widths))
	for _, width := range widths {
		height := scaledHeight(sourceWidth, sourceHeight, width)

		var encoded []byte
		var encodeErr error
		if width == sourceWidth {
			encoded, encodeErr = encodeUnscaled(srcImg, outContentType)
		} else {
			encoded, encodeErr = encode(srcImg, width, height, outContentType)
		}
		if encodeErr != nil {
			return nil, fmt.Errorf("encode variant w%d: %w", width, encodeErr)
		}
		variants = append(variants, NewPageVariant(outContentType, width, height, encoded))
	}

	return variants, nil
}

// outputFormat picks the output MIME type and file extension from the source
// format. PNG and GIF stay lossless as PNG; everything else becomes JPEG.
func outputFormat(sourceFormat string) (contentType, extension string) {
	switch strings.ToLower(strings.TrimSpace(sourceFormat)) {
	case "png", "gif":
		return "image/png", ".png"
	default:
		return "image/jpeg", ".jpg"
	}
}

// sourceFormatContentType turns the format name image.DecodeConfig reports
// into a MIME type.
func sourceFormatContentType(sourceFormat string) string {
	switch strings.ToLower(strings.TrimSpace(sourceFormat)) {
	case "png":
		return "image/png"
	case "jpeg", "jpg":
		return "image/jpeg"
	case "gif":
		return "image/gif"
	default:
		return ""
	}
}

// selectWidths returns the widths to derive for a source of sourceWidth: the
// target widths below it, followed by sourceWidth itself.
func selectWidths(sourceWidth int) []int {
	if sourceWidth <= 0 {
		return []int{1}
	}
	selected := make([]int, 0, len(variantTargetWidths)+1)
	seen := make(map[int]struct{}, len(variantTargetWidths)+1)
	for _, w := range variantTargetWidths {
		if sourceWidth > w {
			if _, ok := seen[w]; !ok {
				selected = append(selected, w)
				seen[w] = struct{}{}
			}
		}
	}
	if _, ok := seen[sourceWidth]; !ok {
		selected = append(selected, sourceWidth)
	}
	return selected
}

// scaledHeight computes the height that keeps the aspect ratio at targetWidth.
func scaledHeight(sourceWidth, sourceHeight, targetWidth int) int {
	if sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 {
		return 1
	}
	h := int(math.Round(float64(sourceHeight) * float64(targetWidth) / float64(sourceWidth)))
	if h < 1 {
		return 1
	}
	return h
}

const jpegQuality = 82

// encode resizes src to width x height and encodes it in the given format,
// downscaling through the Catmull-Rom kernel for quality.
func encode(src image.Image, width, height int, contentType string) ([]byte, error) {
	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), src, src.Bounds(), xdraw.Over, nil)

	var buf bytes.Buffer
	switch contentType {
	case "image/png":
		if err := png.Encode(&buf, dst); err != nil {
			return nil, err
		}
	default:
		if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: jpegQuality}); err != nil {
			return nil, err
		}
	}
	return buf.Bytes(), nil
}

// encodeUnscaled encodes src at its own size in the given format, keeping the
// pixel layout it was decoded into rather than drawing it onto RGBA as encode
// does. A palette or grayscale PNG therefore stays one, so the variant at the
// source width stays about as compact as the upload, within the MaxUploadBytes
// that BuildEpisodePreview reads a stored page with.
func encodeUnscaled(src image.Image, contentType string) ([]byte, error) {
	var buf bytes.Buffer
	switch contentType {
	case "image/png":
		if err := png.Encode(&buf, src); err != nil {
			return nil, err
		}
	default:
		if err := jpeg.Encode(&buf, src, &jpeg.Options{Quality: jpegQuality}); err != nil {
			return nil, err
		}
	}
	return buf.Bytes(), nil
}

// EyeCatchMinWidth and EyeCatchMinHeight are the smallest upload accepted for
// a whole eye-catch, stated against the 3:4 ratio.
const (
	EyeCatchMinWidth  = 2400
	EyeCatchMinHeight = 3200
	EyeCatchMaxBytes  = 10 << 20
)

// eyeCatchAspectSpec describes the sizes derived for one eye-catch ratio.
type eyeCatchAspectSpec struct {
	ratio      string // "portrait" / "square" / "landscape" / "og"
	aspectW    int    // aspect width
	aspectH    int    // aspect height
	widthSteps []int  // widths to generate, in pixels
}

// eyeCatchAspectSpecs is the set of ratios and widths an eye-catch is
// delivered in.
var eyeCatchAspectSpecs = []eyeCatchAspectSpec{
	{"portrait", 3, 4, []int{600, 900, 1200}},
	{"square", 1, 1, []int{600, 900, 1200}},
	{"landscape", 16, 9, []int{800, 1200, 1600}},
	{"og", 1200, 630, []int{600, 900, 1200}},
}

// EyeCatchAspect is one aspect ratio an eye-catch is delivered in, together
// with the smallest image that can be uploaded for it. Callers outside this
// package use it to enumerate the ratios and to tell an editor what a given
// slot expects.
type EyeCatchAspect struct {
	// VariantType names the ratio: portrait / square / landscape / og.
	VariantType string
	// AspectWidth / AspectHeight are the ratio itself, not pixel sizes.
	AspectWidth  int
	AspectHeight int
	// MinWidth / MinHeight are the smallest source accepted for this ratio.
	// They equal the largest size generated for it, so every delivered width
	// comes from downscaling rather than from enlarging.
	MinWidth  int
	MinHeight int
}

func (s eyeCatchAspectSpec) aspect() EyeCatchAspect {
	minWidth := slices.Max(s.widthSteps)
	return EyeCatchAspect{
		VariantType:  s.ratio,
		AspectWidth:  s.aspectW,
		AspectHeight: s.aspectH,
		MinWidth:     minWidth,
		MinHeight:    scaledHeight(s.aspectW, s.aspectH, minWidth),
	}
}

// EyeCatchAspects returns every aspect ratio an eye-catch is delivered in, in
// the order the console shows them.
func EyeCatchAspects() []EyeCatchAspect {
	aspects := make([]EyeCatchAspect, 0, len(eyeCatchAspectSpecs))
	for _, spec := range eyeCatchAspectSpecs {
		aspects = append(aspects, spec.aspect())
	}
	return aspects
}

// LookupEyeCatchAspect returns the aspect ratio named by variantType.
func LookupEyeCatchAspect(variantType string) (EyeCatchAspect, bool) {
	for _, spec := range eyeCatchAspectSpecs {
		if spec.ratio == variantType {
			return spec.aspect(), true
		}
	}
	return EyeCatchAspect{}, false
}

// CropRect names the part of an uploaded image to keep, in pixels of that
// upload as a browser shows it, with a JPEG's EXIF orientation applied, and
// with the origin at its top-left corner. It says where the cut is taken and
// not what shape comes out: the region is still fitted to the target ratio
// afterwards, the way a whole image is.
type CropRect struct {
	X      int
	Y      int
	Width  int
	Height int
}

// ErrInvalidCrop marks a failure the crop rectangle caused rather than the
// upload itself: a rectangle outside the image, or one too small to cover the
// ratio's delivered sizes once it is fitted. A caller reporting a field
// violation names the rectangle's field for it, so an editor is pointed at
// the selection it made instead of at an image that is perfectly usable.
var ErrInvalidCrop = errors.New("invalid crop rectangle")

// BuildEyeCatchAspectVariants builds the delivery sizes of a single aspect
// ratio from an image uploaded for that ratio alone.
//
// Unlike BuildEyeCatchVariants, which fills a whole eye-catch by cropping all
// four ratios out of one image, this validates and crops against the named
// ratio only. A nil crop takes the cut from the centre of the upload; a crop
// takes it from the named rectangle instead. Either way the region is fitted
// to the ratio: an upload, or a selection, that is a few pixels off the ratio
// must not change the shape delivery relies on.
//
// Input validation:
//   - within EyeCatchMaxBytes, image/* content_type
//   - variantType names one of the delivered ratios
//   - crop, when given, lies within the upload
//   - at least the ratio's MinWidth x MinHeight after cropping
func BuildEyeCatchAspectVariants(raw []byte, contentType string, variantType string, crop *CropRect) ([]Variant, error) {
	spec, ok := lookupEyeCatchAspectSpec(variantType)
	if !ok {
		return nil, fmt.Errorf("unknown eye_catch aspect ratio %q", variantType)
	}
	in, err := inspectUpload(raw, contentType, EyeCatchMaxBytes)
	if err != nil {
		return nil, err
	}
	src, err := in.decode()
	if err != nil {
		return nil, err
	}

	region := src
	if crop != nil {
		region, err = CropImage(src, *crop)
		if err != nil {
			return nil, err
		}
	}

	aspect := spec.aspect()
	cropped := centerCropToAspect(region, spec.aspectW, spec.aspectH)
	cropBounds := cropped.Bounds()
	cropW := cropBounds.Dx()
	cropH := cropBounds.Dy()
	if cropW < aspect.MinWidth || cropH < aspect.MinHeight {
		if crop != nil {
			return nil, fmt.Errorf("%w: %s crop must be at least %dx%d after fitting to %d:%d", ErrInvalidCrop, spec.ratio, aspect.MinWidth, aspect.MinHeight, spec.aspectW, spec.aspectH)
		}
		return nil, fmt.Errorf("%s image must be at least %dx%d after cropping to %d:%d", spec.ratio, aspect.MinWidth, aspect.MinHeight, spec.aspectW, spec.aspectH)
	}

	outContentType, outExt := outputFormat(in.format)

	variants := make([]Variant, 0, len(spec.widthSteps))
	for _, targetW := range spec.widthSteps {
		w := targetW
		if w > cropW {
			w = cropW
		}
		h := scaledHeight(cropW, cropH, w)
		label := fmt.Sprintf("%s_%dw", spec.ratio, w)

		encoded, encErr := encode(cropped, w, h, outContentType)
		if encErr != nil {
			return nil, fmt.Errorf("encode %s: %w", label, encErr)
		}
		variants = append(variants, Variant{
			VariantType: spec.ratio,
			Label:       label,
			ContentType: outContentType,
			Extension:   outExt,
			Width:       w,
			Height:      h,
			Data:        encoded,
		})
	}
	return variants, nil
}

func lookupEyeCatchAspectSpec(variantType string) (eyeCatchAspectSpec, bool) {
	for _, spec := range eyeCatchAspectSpecs {
		if spec.ratio == variantType {
			return spec, true
		}
	}
	return eyeCatchAspectSpec{}, false
}

func centerCropToAspect(src image.Image, aspectW, aspectH int) image.Image {
	bounds := src.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()

	targetRatio := float64(aspectW) / float64(aspectH)
	srcRatio := float64(srcW) / float64(srcH)

	var cropW, cropH int
	if srcRatio > targetRatio {
		cropH = srcH
		cropW = int(math.Round(float64(srcH) * targetRatio))
	} else {
		cropW = srcW
		cropH = int(math.Round(float64(srcW) / targetRatio))
	}
	if cropW > srcW {
		cropW = srcW
	}
	if cropH > srcH {
		cropH = srcH
	}

	offsetX := (srcW - cropW) / 2
	offsetY := (srcH - cropH) / 2

	return subImage(src, image.Rect(
		bounds.Min.X+offsetX,
		bounds.Min.Y+offsetY,
		bounds.Min.X+offsetX+cropW,
		bounds.Min.Y+offsetY+cropH,
	))
}

// CropImage cuts rect out of src. rect is stated in pixels of the upright
// image, so it is offset by the source bounds rather than taken as it stands:
// src can be a sub-image whose bounds do not start at the origin.
//
// A rectangle the image cannot hold fails with ErrInvalidCrop, so a caller can
// report the selection rather than the image the editor picked.
func CropImage(src image.Image, rect CropRect) (image.Image, error) {
	bounds := src.Bounds()
	if rect.Width <= 0 || rect.Height <= 0 {
		return nil, fmt.Errorf("%w: crop size must be positive, got %dx%d", ErrInvalidCrop, rect.Width, rect.Height)
	}
	if rect.X < 0 || rect.Y < 0 || rect.X+rect.Width > bounds.Dx() || rect.Y+rect.Height > bounds.Dy() {
		return nil, fmt.Errorf("%w: crop %dx%d at (%d,%d) falls outside the %dx%d image", ErrInvalidCrop, rect.Width, rect.Height, rect.X, rect.Y, bounds.Dx(), bounds.Dy())
	}
	return subImage(src, image.Rect(
		bounds.Min.X+rect.X,
		bounds.Min.Y+rect.Y,
		bounds.Min.X+rect.X+rect.Width,
		bounds.Min.Y+rect.Y+rect.Height,
	)), nil
}

// subImage returns the part of src inside rect, sharing its pixels when the
// concrete image type allows it and copying them when it does not.
func subImage(src image.Image, rect image.Rectangle) image.Image {
	type subImager interface {
		SubImage(r image.Rectangle) image.Image
	}
	if si, ok := src.(subImager); ok {
		return si.SubImage(rect)
	}

	dst := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
	for y := range rect.Dy() {
		for x := range rect.Dx() {
			dst.Set(x, y, src.At(rect.Min.X+x, rect.Min.Y+y))
		}
	}
	return dst
}

// BuildEyeCatchVariants derives every eye-catch variant from a single upload.
//
// Input validation:
//   - within EyeCatchMaxBytes, image/* content_type
//   - pixel count within MaxPixels
//   - at least 2400x3200 px, the minimum stated against the 3:4 ratio
//
// It returns the portrait, square, landscape, and og ratios, each at several
// widths, labelled "{ratio}_{width}w" (for example "portrait_1200w").
func BuildEyeCatchVariants(raw []byte, contentType string) ([]Variant, error) {
	in, err := inspectUpload(raw, contentType, EyeCatchMaxBytes)
	if err != nil {
		return nil, err
	}
	if in.config.Width < EyeCatchMinWidth || in.config.Height < EyeCatchMinHeight {
		return nil, fmt.Errorf("eye_catch image must be at least %dx%d", EyeCatchMinWidth, EyeCatchMinHeight)
	}
	src, err := in.decode()
	if err != nil {
		return nil, err
	}

	outContentType, outExt := outputFormat(in.format)

	variants := make([]Variant, 0, 12)
	for _, spec := range eyeCatchAspectSpecs {
		cropped := centerCropToAspect(src, spec.aspectW, spec.aspectH)
		cropBounds := cropped.Bounds()
		cropW := cropBounds.Dx()
		cropH := cropBounds.Dy()

		for _, targetW := range spec.widthSteps {
			w := targetW
			if w > cropW {
				w = cropW
			}
			h := scaledHeight(cropW, cropH, w)
			label := fmt.Sprintf("%s_%dw", spec.ratio, w)

			encoded, encErr := encode(cropped, w, h, outContentType)
			if encErr != nil {
				return nil, fmt.Errorf("encode %s: %w", label, encErr)
			}
			variants = append(variants, Variant{
				VariantType: spec.ratio,
				Label:       label,
				ContentType: outContentType,
				Extension:   outExt,
				Width:       w,
				Height:      h,
				Data:        encoded,
			})
		}
	}
	return variants, nil
}

// TenantVariantTypeLogo, TenantVariantTypeIcon, and TenantVariantTypeSignIn
// name what a tenant branding image is for. They sit where a series
// variant_type does (portrait / square / …) and say nothing about size:
// image-server downscales the stored image to the requested size when it is
// asked for.
const (
	TenantVariantTypeLogo   = "logo"
	TenantVariantTypeIcon   = "icon"
	TenantVariantTypeSignIn = "sign_in"
)

// IconMaxBytes, IconMinDimension, and IconMaxDimension constrain a tenant icon
// upload. The 32 px floor is what a 32x32 rendering needs; the 512 px ceiling
// covers apple-touch-icon, and anything larger is scaled down to it.
const (
	IconMaxBytes     = 10 << 20
	IconMinDimension = 32
	IconMaxDimension = 512
)

// BuildIcon derives the single tenant icon variant from an upload.
//
// Input validation:
//   - within IconMaxBytes, image/* content_type
//   - pixel count within MaxPixels
//   - at least 32 px on a side after centre-cropping
//
// The output is always PNG. An icon is drawn small with its transparency
// intact, and encoding it as JPEG would fill that transparency with a
// background.
func BuildIcon(raw []byte, contentType string) (Variant, error) {
	in, err := inspectUpload(raw, contentType, IconMaxBytes)
	if err != nil {
		return Variant{}, err
	}
	src, err := in.decode()
	if err != nil {
		return Variant{}, err
	}

	cropped := centerCropToAspect(src, 1, 1)
	size := cropped.Bounds().Dx()
	if size < IconMinDimension {
		return Variant{}, fmt.Errorf("icon image must be at least %dx%d", IconMinDimension, IconMinDimension)
	}
	if size > IconMaxDimension {
		size = IconMaxDimension
	}

	encoded, err := encode(cropped, size, size, "image/png")
	if err != nil {
		return Variant{}, fmt.Errorf("encode icon: %w", err)
	}

	return Variant{
		VariantType: TenantVariantTypeIcon,
		Label:       "original",
		ContentType: "image/png",
		Extension:   ".png",
		Width:       size,
		Height:      size,
		Data:        encoded,
	}, nil
}

// UserIconMaxBytes, UserIconMinDimension, and UserIconMaxDimension constrain
// a reader's icon upload. The floor keeps an icon from being stored smaller
// than a high-density screen draws it, and the ceiling bounds what one account
// stores: anything larger is scaled down to it, and image-server scales it
// further for each size a page asks for.
const (
	UserIconMaxBytes     = 10 << 20
	UserIconMinDimension = 128
	UserIconMaxDimension = 512
)

// BuildUserIcon derives the single variant a reader's icon is stored as.
//
// A nil crop takes the square from the centre of the upload; a crop takes it
// from the named rectangle instead, and the square is then fitted inside that
// rectangle, so a selection a few pixels off square still stores a square.
//
// Input validation:
//   - within UserIconMaxBytes, image/* content_type
//   - pixel count within MaxPixels
//   - crop, when given, lies within the upload
//   - at least UserIconMinDimension on a side after cropping
//
// A JPEG upload stays JPEG and anything else is stored as PNG, so an icon
// with transparency keeps it and a photograph is not stored losslessly.
func BuildUserIcon(raw []byte, contentType string, crop *CropRect) (Variant, error) {
	return buildSquareIcon(raw, contentType, crop, UserIconMaxBytes, UserIconMinDimension, UserIconMaxDimension, "user icon")
}

// CreatorIconMaxBytes, CreatorIconMinDimension, and CreatorIconMaxDimension
// constrain the icon of an Author. The floor is the size the console asks
// editors for; the ceiling bounds what one Author stores, as a reader's icon
// is bounded, and image-server scales it further for each size a page asks
// for.
const (
	CreatorIconMaxBytes     = 10 << 20
	CreatorIconMinDimension = 256
	CreatorIconMaxDimension = 512
)

// BuildCreatorIcon derives the single variant an Author's icon is stored as.
//
// It cuts the square the way BuildUserIcon does, from the centre or from the
// named rectangle, and holds the upload to the same checks against the
// CreatorIcon limits. A JPEG upload stays JPEG and anything else is stored as
// PNG.
func BuildCreatorIcon(raw []byte, contentType string, crop *CropRect) (Variant, error) {
	return buildSquareIcon(raw, contentType, crop, CreatorIconMaxBytes, CreatorIconMinDimension, CreatorIconMaxDimension, "creator icon")
}

// buildSquareIcon cuts and encodes a square icon the way BuildUserIcon
// describes, against the given limits. name says which icon an encoding
// error is about.
func buildSquareIcon(raw []byte, contentType string, crop *CropRect, maxBytes, minDimension, maxDimension int, name string) (Variant, error) {
	in, err := inspectUpload(raw, contentType, maxBytes)
	if err != nil {
		return Variant{}, err
	}
	src, err := in.decode()
	if err != nil {
		return Variant{}, err
	}
	region := src
	if crop != nil {
		region, err = CropImage(src, *crop)
		if err != nil {
			return Variant{}, err
		}
	}

	square := centerCropToAspect(region, 1, 1)
	size := min(square.Bounds().Dx(), square.Bounds().Dy())
	if size < minDimension {
		if crop != nil {
			return Variant{}, fmt.Errorf("%w: icon crop must be at least %dx%d after fitting to a square", ErrInvalidCrop, minDimension, minDimension)
		}
		return Variant{}, fmt.Errorf("icon image must be at least %dx%d", minDimension, minDimension)
	}
	size = min(size, maxDimension)

	outContentType, outExt := "image/png", ".png"
	if sourceFormatContentType(in.format) == "image/jpeg" {
		outContentType, outExt = "image/jpeg", ".jpg"
	}
	encoded, err := encode(square, size, size, outContentType)
	if err != nil {
		return Variant{}, fmt.Errorf("encode %s: %w", name, err)
	}

	return Variant{
		Label:       "original",
		ContentType: outContentType,
		Extension:   outExt,
		Width:       size,
		Height:      size,
		Data:        encoded,
	}, nil
}

// LogoMaxBytes, LogoMinDimension, and LogoMaxDimension constrain a tenant logo
// upload.
//
// Unlike an icon, a logo keeps its aspect ratio: most logos are wordmarks, and
// cropping one to a square cuts letters off. Only the longest edge is brought
// within LogoMaxDimension.
const (
	LogoMaxBytes     = 10 << 20
	LogoMinDimension = 32
	LogoMaxDimension = 1024
)

// BuildLogo derives the single tenant logo variant from an upload.
//
// Input validation:
//   - within LogoMaxBytes, image/* content_type
//   - pixel count within MaxPixels
//   - at least 32 px on the shortest edge, measured after the longest edge is
//     scaled down as well
//
// The output is always PNG. A logo is placed over headers of differing
// background colors, so encoding it as JPEG would drop its transparency and
// leave a rectangle around it.
func BuildLogo(raw []byte, contentType string) (Variant, error) {
	return buildLogoLike(raw, contentType, TenantVariantTypeLogo, "logo", LogoMinDimension)
}

// BuildBrandMark derives the single variant of a tenant's brand mark from an
// upload, with variantType naming the mark's kind.
//
// A mark is held to everything a logo is but the floor on its shortest edge.
// The owner decides the size of the master it hands out, and a wide badge cut
// to the height it is drawn at leaves its short edge below LogoMinDimension.
// The output is PNG for the logo's reason: a mark sits on backgrounds of the
// tenant's colors.
func BuildBrandMark(raw []byte, contentType string, variantType string) (Variant, error) {
	return buildLogoLike(raw, contentType, variantType, "brand mark", 0)
}

// buildLogoLike validates and encodes an upload the way BuildLogo describes,
// holding its shortest edge to minShortEdge, both on upload and after
// scaling. name says which image an error is about.
func buildLogoLike(raw []byte, contentType string, variantType string, name string, minShortEdge int) (Variant, error) {
	in, err := inspectUpload(raw, contentType, LogoMaxBytes)
	if err != nil {
		return Variant{}, err
	}
	cfg := in.config
	if cfg.Width < minShortEdge || cfg.Height < minShortEdge {
		return Variant{}, fmt.Errorf("%s image must be at least %dx%d", name, minShortEdge, minShortEdge)
	}

	src, err := in.decode()
	if err != nil {
		return Variant{}, err
	}

	// The floor on the shortest edge applies after scaling too. Both edges can
	// clear 32 px on upload and still fail here: bringing the longest edge of
	// something like 20000x40 within 1024 px crushes the short edge to a few
	// pixels, storing an image no longer usable as a logo.
	width, height := fitWithinLongestEdge(cfg.Width, cfg.Height, LogoMaxDimension)
	if width < minShortEdge || height < minShortEdge {
		return Variant{}, fmt.Errorf("%s image aspect ratio is too extreme: %dx%d after scaling is below %dpx", name, width, height, minShortEdge)
	}

	encoded, err := encode(src, width, height, "image/png")
	if err != nil {
		return Variant{}, fmt.Errorf("encode %s: %w", name, err)
	}

	return Variant{
		VariantType: variantType,
		Label:       "original",
		ContentType: "image/png",
		Extension:   ".png",
		Width:       width,
		Height:      height,
		Data:        encoded,
	}, nil
}

// SignInImageMaxBytes, SignInImageMinDimension, and SignInImageMaxDimension
// constrain the image beside the storefront's sign-in and sign-up forms.
//
// The panel it fills is half of a screen at least 1024 px wide, so its shortest
// edge is held to 512 px, below which even a 1x screen draws it enlarged. The
// longest edge is brought within 2560 px, which covers the panel on a 2x
// screen; image-server scales it down further for each size a page asks for.
// The aspect ratio is kept: the panel's own proportions change with the
// window, so the storefront decides the crop, not the upload.
const (
	SignInImageMaxBytes     = 10 << 20
	SignInImageMinDimension = 512
	SignInImageMaxDimension = 2560
)

// BuildSignInImage derives the single sign-in image variant from an upload.
//
// Input validation:
//   - within SignInImageMaxBytes, image/* content_type
//   - pixel count within MaxPixels
//   - at least SignInImageMinDimension on the shortest edge, measured after
//     the longest edge is scaled down as well
//
// A JPEG upload stays JPEG and anything else is stored as PNG, so artwork with
// transparency keeps it and a photograph is not stored losslessly.
func BuildSignInImage(raw []byte, contentType string) (Variant, error) {
	in, err := inspectUpload(raw, contentType, SignInImageMaxBytes)
	if err != nil {
		return Variant{}, err
	}
	width, height := fitWithinLongestEdge(in.config.Width, in.config.Height, SignInImageMaxDimension)
	if width < SignInImageMinDimension || height < SignInImageMinDimension {
		return Variant{}, fmt.Errorf("sign-in image must be at least %dx%d after scaling to %dpx on its longest edge, got %dx%d", SignInImageMinDimension, SignInImageMinDimension, SignInImageMaxDimension, width, height)
	}

	src, err := in.decode()
	if err != nil {
		return Variant{}, err
	}

	outContentType, outExt := "image/png", ".png"
	if sourceFormatContentType(in.format) == "image/jpeg" {
		outContentType, outExt = "image/jpeg", ".jpg"
	}
	encoded, err := encode(src, width, height, outContentType)
	if err != nil {
		return Variant{}, fmt.Errorf("encode sign-in image: %w", err)
	}

	return Variant{
		VariantType: TenantVariantTypeSignIn,
		Label:       "original",
		ContentType: outContentType,
		Extension:   outExt,
		Width:       width,
		Height:      height,
		Data:        encoded,
	}, nil
}

// fitWithinLongestEdge returns the dimensions that bring the longest edge
// within maxEdge while keeping the aspect ratio. A source already within
// maxEdge is returned unchanged; nothing is ever enlarged.
func fitWithinLongestEdge(sourceWidth, sourceHeight, maxEdge int) (width, height int) {
	if sourceWidth <= maxEdge && sourceHeight <= maxEdge {
		return sourceWidth, sourceHeight
	}
	if sourceWidth >= sourceHeight {
		return maxEdge, scaledHeight(sourceWidth, sourceHeight, maxEdge)
	}
	return scaledHeight(sourceHeight, sourceWidth, maxEdge), maxEdge
}
