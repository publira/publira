package episodeimages

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const (
	// maxPagesInFlight bounds the pages held for the image processing service at
	// once, whatever number of uploads they are from. One upload sends its pages
	// one after another, so this many go on at once before one waits for another.
	maxPagesInFlight = 4
	// pageTries sends a page the service did not start on again for about 15
	// seconds, which outlasts a burst of conversions and a restart of the
	// service. Giving up sooner would end an upload of a hundred pages part way.
	pageTries = 6
)

// Processor makes the renditions of a page through the image processing
// service.
type Processor struct {
	uploads *imageprocessor.Uploader
}

// NewProcessor answers a Processor for the service at url, as
// imageprocessor.URLFromEnv reads it, and nil when url is empty. The bound on
// the pages in flight is the Processor's, so a process builds one.
func NewProcessor(url string) *Processor {
	if url == "" {
		return nil
	}
	return &Processor{uploads: imageprocessor.NewUploader(url, maxPagesInFlight, pageTries)}
}

// checkReadHere refuses a page in a format only the image processing service
// reads, laying it on field, which names the page's content type. The bytes
// decide, since a page is decoded whatever type it is declared as, and the
// declared type only where they say no image format.
func checkReadHere(data []byte, contentType, field string) error {
	format := imageproc.DetectContentType(data)
	if !strings.HasPrefix(format, "image/") {
		format = strings.ToLower(strings.TrimSpace(contentType))
	}
	if !imageproc.NeedsService(format) {
		return nil
	}
	return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s must be image/jpeg, image/png, image/gif, or image/webp", field), field)
}

// buildVariants makes the renditions of a page, and lays a page none are made
// of on field.
func (s Service) buildVariants(ctx context.Context, field, contentType string, data []byte) ([]imageproc.Variant, error) {
	build := imageproc.BuildVariants
	if s.Processor != nil {
		build = func(data []byte, contentType string) ([]imageproc.Variant, error) {
			return s.Processor.buildVariants(ctx, data, contentType)
		}
	}
	variants, err := build(data, contentType)
	if err == nil {
		return variants, nil
	}
	err = fmt.Errorf("%s: %w", field, err)
	if errors.Is(err, imageprocessor.ErrNoRenditions) {
		return nil, err
	}
	if errors.Is(err, imageproc.ErrAnimated) {
		return nil, rpcerrors.NewUploadedImageError(err, field)
	}
	return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
}

// buildVariants is imageproc.BuildVariants through the service, with the master
// of a page whose colours the renditions do not hold, and with the errors of
// [imageprocessor.Uploader].
func (p *Processor) buildVariants(ctx context.Context, data []byte, contentType string) ([]imageproc.Variant, error) {
	if err := imageproc.CheckUpload(data, contentType, imageproc.MaxUploadBytes); err != nil {
		return nil, err
	}
	made, err := p.uploads.GeneratePageVariants(ctx, data, contentType, imageproc.PageVariantWidths())
	if err != nil {
		return nil, err
	}
	variants := make([]imageproc.Variant, 0, len(made))
	for _, variant := range made {
		named := imageproc.NewPageVariant(variant.ContentType, variant.Width, variant.Height, variant.Data)
		named.Master, named.MasterPart = variant.Master, variant.Part
		variants = append(variants, named)
	}
	return variants, nil
}
