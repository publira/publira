package episodeimages

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/cenkalti/backoff/v7"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// maxPagesInFlight bounds the pages held for the image processing service at
	// once, whatever number of uploads they are from: each may take 20 MiB on its
	// way there and 64 MiB on its way back, beside the upload it came in. One
	// upload sends its pages one after another, so this many go on at once before
	// one waits for another.
	maxPagesInFlight = 4
	// A page the service did not start on is sent again for about 15 seconds,
	// which outlasts a burst of conversions and a restart of the service. Giving
	// up sooner would end an upload of a hundred pages part way.
	pageRetryMax        = 6
	pageRetryBackoff    = 500 * time.Millisecond
	pageRetryMultiplier = 2
)

// errNoRenditions marks a failure that says nothing about the page.
var errNoRenditions = errors.New("the image processing service made no renditions of the page")

// errRenditionsTooLarge is a page the service takes and whose renditions it
// does not answer with.
var errRenditionsTooLarge = errors.New("the renditions of the image exceed the size limit")

// Processor makes the renditions of a page through the image processing
// service.
type Processor struct {
	client *imageprocessor.Client
	// slots is held by a page for as long as its request takes.
	slots        chan struct{}
	retryBackoff time.Duration
}

// NewProcessor answers a Processor for the service at url, as
// imageprocessor.URLFromEnv reads it, and nil when url is empty. The bound on
// the pages in flight is the Processor's, so a process builds one.
func NewProcessor(url string) *Processor {
	if url == "" {
		return nil
	}
	return &Processor{
		client:       imageprocessor.NewClient(url, maxPagesInFlight, imageprocessor.MaxVariantsBytes),
		slots:        make(chan struct{}, maxPagesInFlight),
		retryBackoff: pageRetryBackoff,
	}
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
	if errors.Is(err, errNoRenditions) {
		return nil, err
	}
	return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
}

// buildVariants is imageproc.BuildVariants through the service. A page that is
// refused gets the error it gets there, and any other failure wraps
// errNoRenditions.
func (p *Processor) buildVariants(ctx context.Context, data []byte, contentType string) ([]imageproc.Variant, error) {
	if err := imageproc.CheckUpload(data, contentType, imageproc.MaxUploadBytes); err != nil {
		return nil, err
	}
	schedule := backoff.NewExponentialBackOff()
	schedule.InitialInterval = p.retryBackoff
	schedule.Multiplier = pageRetryMultiplier
	made, err := backoff.Retry(
		ctx,
		func() ([]imageprocessor.Variant, error) {
			made, err := p.request(ctx, data, contentType)
			if err != nil && !errors.Is(err, imageprocessor.ErrNotStarted) {
				return nil, backoff.Permanent(err)
			}
			return made, err
		},
		backoff.WithBackOff(schedule),
		backoff.WithMaxTries(pageRetryMax),
	)
	if err != nil {
		return nil, pageError(ctx, err)
	}
	variants := make([]imageproc.Variant, 0, len(made))
	for _, variant := range made {
		variants = append(variants, imageproc.NewPageVariant(variant.ContentType, variant.Width, variant.Height, variant.Data))
	}
	return variants, nil
}

func (p *Processor) request(ctx context.Context, data []byte, contentType string) ([]imageprocessor.Variant, error) {
	select {
	case p.slots <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-p.slots }()

	ctx, cancel := context.WithTimeout(ctx, imageprocessor.RequestTimeout)
	defer cancel()
	return p.client.GeneratePageVariants(ctx, data, contentType, imageproc.PageVariantWidths())
}

// pageError answers err, a failure of the service, as imageproc would have
// answered the page.
func pageError(ctx context.Context, err error) error {
	switch {
	case ctx.Err() != nil:
		return fmt.Errorf("%w: %w", errNoRenditions, ctx.Err())
	case errors.Is(err, imageprocessor.ErrTooLarge):
		// The service bounds the sides of an image too, and does not say which
		// of its limits an image is past.
		return fmt.Errorf("%w, or 65535 on a side", imageproc.ErrTooManyPixels)
	case errors.Is(err, imageprocessor.ErrOutputTooLarge):
		return errRenditionsTooLarge
	case errors.Is(err, imageprocessor.ErrRefused), errors.Is(err, imageprocessor.ErrAnimated):
		return imageproc.ErrNotDecodable
	default:
		// The error is not wrapped: a caller passes a *connect.Error on as its
		// own answer, and takes a deadline for the one of its request.
		return fmt.Errorf("%w: %v", errNoRenditions, err)
	}
}
