// Package imageprocessor provides the Go client for the image processing
// service, which crates/image-processor builds.
package imageprocessor

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/imageproc"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/tracing"
)

// URLEnv names the variable that holds the service's address.
const URLEnv = "PUBLIRA_IMAGE_PROCESSOR_URL"

const (
	// RequestTimeout is the time the service itself gives a request.
	RequestTimeout = 30 * time.Second
	// MaxVariantsBytes is the most the service lets the variants of one upload
	// take together.
	MaxVariantsBytes = 64 << 20
	// dialTimeout is short because the service is on the caller's own network,
	// and a reader waits for the image while an address that answers nothing is
	// tried.
	dialTimeout = 3 * time.Second
	// MaxMasterBytes is the most a master of an upload takes.
	MaxMasterBytes = 20 << 20
	// RenditionPolicyVersion is the version of the policy [Client.ConvertMaster]
	// has a rendition made by: RENDITION_POLICY_VERSION in
	// crates/image-codec/src/render.rs. A cache of those renditions has it in its
	// keys, and a service that follows another version makes none.
	RenditionPolicyVersion = 1
	// messageOverheadBytes is what an answer may hold beside its renditions.
	messageOverheadBytes = 1 << 10
)

var (
	// ErrAnimated is an image the service makes nothing of because it is an
	// animation: an original, which is delivered as it is stored, or an upload,
	// which is refused.
	ErrAnimated = errors.New("the image is animated")
	// ErrRefused is an original the service cannot convert: malformed, in a
	// format or with a feature it does not take, or past one of its limits.
	// The same request gets the same answer again.
	ErrRefused = errors.New("the image was refused")
	// ErrUnsupportedConversion is the [ErrRefused] of an original that the service
	// makes no rendition of in the format asked for, and may in another.
	ErrUnsupportedConversion = fmt.Errorf("%w in the format asked for", ErrRefused)
	// ErrTooLarge is the [ErrRefused] of an original past a limit: in bytes, in
	// pixels, or in the memory it takes decoded.
	ErrTooLarge = fmt.Errorf("%w for its size", ErrRefused)
	// ErrOutputTooLarge is the [ErrRefused] of an original whose renditions
	// would be past a limit.
	ErrOutputTooLarge = fmt.Errorf("%w for the size of its renditions", ErrRefused)
	// ErrNotStarted is a service that did no work on the request: it could not
	// be reached, had no place left, or was stopping. A connection lost after the
	// request was sent is not one, because the image may be what ended the
	// process that held it.
	ErrNotStarted = errors.New("the image processing service did not start on the image")
)

// Format is what an image is converted into.
type Format int

const (
	FormatWebP Format = iota + 1
	FormatAVIF
	// FormatJPEGOrPNG is what every client shows. The original decides which of
	// the two is made of it, and the [Rendition] names it.
	FormatJPEGOrPNG
)

// Request is an original as it is stored, and the rendition to make of it.
type Request struct {
	Original    []byte
	ContentType string
	Format      Format
	// Width and Height are the box the original is scaled down to, zero for a
	// side left unbounded.
	Width, Height int
	// Quality is from 1 to 100, or zero for the default of the format.
	Quality int
	// PuzzleSeed asks for the rendition as a [Puzzle] whose tiles are in an order
	// that follows from it. Nil leaves the rendition whole.
	PuzzleSeed *uint64
}

// MasterRequest is a master as it is stored, and the rendition to make of it.
type MasterRequest struct {
	Master      []byte
	ContentType string
	// Part is what the rendition shows of the master.
	Part imageproc.CropRect
	// Width and Height are the size of the rendition, no larger than Part.
	Width, Height int
	// Quality is from 1 to 100, or zero for the default of the format.
	Quality int
	// PuzzleSeed is that of a [Request].
	PuzzleSeed *uint64
}

type Rendition struct {
	Data        []byte
	ContentType string
	// Puzzle is set when Data is an atlas, which it is for a request with a
	// PuzzleSeed and no other.
	Puzzle *Puzzle
}

// Variant is one image made of an upload.
type Variant struct {
	Rendition
	Width, Height int
	// Master is what it was made of, which the variants of one upload share, and
	// nil for an upload none was asked for or made of. Part is the part of it the
	// variant shows.
	Master *imageproc.Master
	Part   imageproc.CropRect
}

type Client struct {
	converter publiraimagev1connect.ImageConverterServiceClient
	variants  publiraimagev1connect.ImageVariantServiceClient
}

// URLFromEnv reads the address of the service, which is empty when the
// variable is unset.
func URLFromEnv() (string, error) {
	raw := strings.TrimSpace(os.Getenv(URLEnv))
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("%s must be an absolute http or https URL without credentials, a query, or a fragment", URLEnv)
	}
	return raw, nil
}

// NewClient answers a client of the service at baseURL that keeps a connection
// open for each of connections requests at once and reads no answer whose
// images take more than maxImages bytes together.
func NewClient(baseURL string, connections, maxImages int) *Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DialContext = (&net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}).DialContext
	transport.MaxIdleConnsPerHost = connections
	client := connect.NewClient(connecthttp.NewTransport(
		&http.Client{Transport: tracing.Transport(transport)},
		strings.TrimRight(baseURL, "/"),
		connecthttp.WithReadMaxBytes(maxImages+messageOverheadBytes),
	))
	return &Client{
		converter: publiraimagev1connect.NewImageConverterServiceClient(client),
		variants:  publiraimagev1connect.NewImageVariantServiceClient(client),
	}
}

// Convert asks the service for the rendition input names. The error wraps
// [ErrAnimated], [imageproc.ErrDeliverAsStored], or [ErrRefused] when the image is
// why there is none; any other error, [ErrNotStarted] among them, says nothing
// about the image. The request takes as long as ctx lets it.
func (c *Client) Convert(ctx context.Context, input Request) (Rendition, error) {
	response, err := c.converter.ConvertImage(ctx, &publiraimagev1.ConvertImageRequest{
		Original:    input.Original,
		ContentType: input.ContentType,
		Format:      input.Format.proto(),
		Width:       uint32(input.Width),
		Height:      uint32(input.Height),
		Quality:     uint32(input.Quality),
		Puzzle:      puzzleRequest(input.PuzzleSeed),
	})
	if err != nil {
		// A service of the previous release does not know the format, and says so
		// without a reason. It gives every such request the same answer.
		if input.Format == FormatJPEGOrPNG && connect.CodeOf(err) == connect.CodeInvalidArgument && reasonOf(err) == "" {
			return Rendition{}, fmt.Errorf("%w: %w", ErrRefused, err)
		}
		return Rendition{}, classify(err)
	}
	return puzzledRendition(response, input.PuzzleSeed != nil)
}

// ConvertMaster asks the service for the rendition input names, an AVIF that keeps
// the range and the colours of the master, by the policy of
// [RenditionPolicyVersion]. Its errors are those of [Client.Convert].
func (c *Client) ConvertMaster(ctx context.Context, input MasterRequest) (Rendition, error) {
	response, err := c.converter.ConvertMaster(ctx, &publiraimagev1.ConvertMasterRequest{
		Master:        input.Master,
		ContentType:   input.ContentType,
		Part:          cropRect(input.Part),
		Width:         uint32(input.Width),
		Height:        uint32(input.Height),
		Quality:       uint32(input.Quality),
		PolicyVersion: RenditionPolicyVersion,
		Puzzle:        puzzleRequest(input.PuzzleSeed),
	})
	if err != nil {
		return Rendition{}, classify(err)
	}
	return puzzledRendition(response, input.PuzzleSeed != nil)
}

// RenderEpisodePreview asks the service for the preview of page, a stored page
// of an episode. Its errors are those of [Client.Convert].
func (c *Client) RenderEpisodePreview(ctx context.Context, page []byte) (Rendition, error) {
	response, err := c.variants.RenderEpisodePreview(ctx, &publiraimagev1.RenderEpisodePreviewRequest{Image: page})
	if err != nil {
		return Rendition{}, classify(err)
	}
	return renditionOf(response.GetPreview())
}

// GeneratePageVariants asks the service for the variants of page, an uploaded
// page of an episode: one at each of widths the page is wider than, and last one
// at its own size. They come with the master of a page whose colours they do not
// hold. contentType is the type page was uploaded with, or empty. The errors are
// those of [Client.Convert].
func (c *Client) GeneratePageVariants(ctx context.Context, page []byte, contentType string, widths []int) ([]Variant, error) {
	request := &publiraimagev1.GeneratePageVariantsRequest{Image: page, ContentType: contentType, WithMaster: true}
	for _, width := range widths {
		request.Widths = append(request.Widths, uint32(width))
	}
	response, err := c.variants.GeneratePageVariants(ctx, request)
	if err != nil {
		return nil, classify(err)
	}
	return variantsOf(response.GetVariants(), response.GetMaster())
}

// Inspect asks the service for what the header of image, an upload, says of it.
// Its errors are those of [Client.Convert].
func (c *Client) Inspect(ctx context.Context, image []byte, contentType string) (imageproc.Header, error) {
	response, err := c.variants.InspectImage(ctx, &publiraimagev1.InspectImageRequest{Image: image, ContentType: contentType})
	if err != nil {
		return imageproc.Header{}, classify(err)
	}
	if response.GetContentType() == "" || response.GetWidth() == 0 || response.GetHeight() == 0 {
		return imageproc.Header{}, errors.New("the image processing service answered without the format or the size of the image")
	}
	return imageproc.Header{
		ContentType: response.GetContentType(),
		Width:       int(response.GetWidth()),
		Height:      int(response.GetHeight()),
	}, nil
}

// Crop asks the service for the images plan makes of image, an upload, one for
// each of its shapes and in their order. withMaster has them come with the
// master of an upload whose colours they do not hold. Its errors are those of
// [Client.Convert].
func (c *Client) Crop(ctx context.Context, image []byte, contentType string, plan imageproc.Plan, withMaster bool) ([]Variant, error) {
	request := &publiraimagev1.CropImageRequest{Image: image, ContentType: contentType, WithMaster: withMaster}
	if crop := plan.Crop; crop != nil {
		request.Crop = cropRect(*crop)
	}
	for _, shape := range plan.Shapes {
		request.Shapes = append(request.Shapes, &publiraimagev1.VariantShape{
			AspectWidth:  uint32(shape.AspectWidth),
			AspectHeight: uint32(shape.AspectHeight),
			MaxWidth:     uint32(shape.MaxWidth),
			MaxHeight:    uint32(shape.MaxHeight),
			Format:       variantFormat(shape.ContentType),
		})
	}
	response, err := c.variants.CropImage(ctx, request)
	if err != nil {
		return nil, classify(err)
	}
	variants, err := variantsOf(response.GetVariants(), response.GetMaster())
	if err != nil {
		return nil, err
	}
	if len(variants) != len(plan.Shapes) {
		return nil, fmt.Errorf("the image processing service answered with %d variants of %d", len(variants), len(plan.Shapes))
	}
	for i, shape := range plan.Shapes {
		if variants[i].ContentType != shape.ContentType {
			return nil, fmt.Errorf("the image processing service answered with a variant in %q for one in %q", variants[i].ContentType, shape.ContentType)
		}
	}
	return variants, nil
}

func cropRect(rect imageproc.CropRect) *publiraimagev1.CropRect {
	return &publiraimagev1.CropRect{
		X:      uint32(rect.X),
		Y:      uint32(rect.Y),
		Width:  uint32(rect.Width),
		Height: uint32(rect.Height),
	}
}

func variantFormat(contentType string) publiraimagev1.VariantFormat {
	switch contentType {
	case "image/jpeg":
		return publiraimagev1.VariantFormat_VARIANT_FORMAT_JPEG
	case "image/png":
		return publiraimagev1.VariantFormat_VARIANT_FORMAT_PNG
	default:
		return publiraimagev1.VariantFormat_VARIANT_FORMAT_UNSPECIFIED
	}
}

func variantsOf(answers []*publiraimagev1.ImageVariant, answeredMaster *publiraimagev1.ImageMaster) ([]Variant, error) {
	if len(answers) == 0 {
		return nil, errNoImage
	}
	master, err := masterOf(answeredMaster)
	if err != nil {
		return nil, err
	}
	variants := make([]Variant, 0, len(answers))
	for _, answer := range answers {
		variant, err := variantOf(answer)
		if err != nil {
			return nil, err
		}
		if master != nil {
			part, ok := partOf(answer.GetPart(), answeredMaster)
			if !ok {
				return nil, errors.New("the image processing service answered with a variant of no part of its master")
			}
			variant.Master, variant.Part = master, part
		}
		variants = append(variants, variant)
	}
	return variants, nil
}

// masterOf reads the master of an answer, which is nil without one.
func masterOf(answer *publiraimagev1.ImageMaster) (*imageproc.Master, error) {
	if answer == nil {
		return nil, nil
	}
	rendition, err := renditionOf(answer)
	if err != nil {
		return nil, err
	}
	master, ok := imageproc.NewMaster(rendition.ContentType, rendition.Data)
	if !ok {
		return nil, fmt.Errorf("the image processing service answered with a master in %q", rendition.ContentType)
	}
	return master, nil
}

// partOf reads part, and answers false when it is empty or reaches outside
// master.
func partOf(part *publiraimagev1.CropRect, master *publiraimagev1.ImageMaster) (imageproc.CropRect, bool) {
	x, y := uint64(part.GetX()), uint64(part.GetY())
	width, height := uint64(part.GetWidth()), uint64(part.GetHeight())
	if width == 0 || height == 0 || x+width > uint64(master.GetWidth()) || y+height > uint64(master.GetHeight()) {
		return imageproc.CropRect{}, false
	}
	return imageproc.CropRect{X: int(x), Y: int(y), Width: int(width), Height: int(height)}, true
}

func variantOf(answer *publiraimagev1.ImageVariant) (Variant, error) {
	rendition, err := renditionOf(answer)
	if err != nil {
		return Variant{}, err
	}
	if rendition.ContentType != "image/jpeg" && rendition.ContentType != "image/png" {
		return Variant{}, fmt.Errorf("the image processing service answered with a variant in %q", rendition.ContentType)
	}
	if answer.GetWidth() == 0 || answer.GetHeight() == 0 {
		return Variant{}, errors.New("the image processing service answered with a variant of no size")
	}
	return Variant{Rendition: rendition, Width: int(answer.GetWidth()), Height: int(answer.GetHeight())}, nil
}

var errNoImage = errors.New("the image processing service answered without an image")

func renditionOf(answer interface {
	GetImage() []byte
	GetContentType() string
}) (Rendition, error) {
	if len(answer.GetImage()) == 0 || answer.GetContentType() == "" {
		return Rendition{}, errNoImage
	}
	return Rendition{Data: answer.GetImage(), ContentType: answer.GetContentType()}, nil
}

func (f Format) proto() publiraimagev1.OutputFormat {
	switch f {
	case FormatWebP:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP
	case FormatAVIF:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF
	case FormatJPEGOrPNG:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG
	default:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_UNSPECIFIED
	}
}

// classify marks the errors the contract in proto/publira/image/v1 lays on the
// image. An invalid_argument without a reason is a request that makes no
// sense, whatever image it carries.
func classify(err error) error {
	if op, ok := errors.AsType[*net.OpError](err); ok && op.Op == "dial" {
		return fmt.Errorf("%w: %w", ErrNotStarted, err)
	}
	switch connect.CodeOf(err) {
	case connect.CodeUnavailable:
		switch reasonOf(err) {
		case "OVERLOADED", "SHUTTING_DOWN":
			return fmt.Errorf("%w: %w", ErrNotStarted, err)
		}
	case connect.CodeResourceExhausted:
		if reasonOf(err) == "IMAGE_TOO_LARGE" {
			return fmt.Errorf("%w: %w", ErrTooLarge, err)
		}
		return fmt.Errorf("%w: %w", ErrOutputTooLarge, err)
	case connect.CodeInvalidArgument:
		switch reasonOf(err) {
		case "ANIMATED_IMAGE":
			return fmt.Errorf("%w: %w", ErrAnimated, err)
		case "DELIVER_AS_STORED":
			return fmt.Errorf("%w: %w", imageproc.ErrDeliverAsStored, err)
		case "UNSUPPORTED_CONVERSION":
			return fmt.Errorf("%w: %w", ErrUnsupportedConversion, err)
		case "UNSUPPORTED_FORMAT", "UNSUPPORTED_FEATURE", "MALFORMED_IMAGE":
			return fmt.Errorf("%w: %w", ErrRefused, err)
		}
	}
	return err
}

func reasonOf(err error) string {
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		return ""
	}
	for _, detail := range connectErr.Details() {
		value, err := connectproto.UnmarshalErrorDetail(detail)
		if err != nil {
			continue
		}
		if info, ok := value.(*errdetails.ErrorInfo); ok {
			return info.GetReason()
		}
	}
	return ""
}
