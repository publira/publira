package imageprocessor

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/cenkalti/backoff/v7"

	"github.com/publira/publira/server/internal/imageproc"
)

const (
	uploadRetryBackoff    = 500 * time.Millisecond
	uploadRetryMultiplier = 2
)

var (
	// ErrNoRenditions marks a failure that says nothing about the upload.
	ErrNoRenditions = errors.New("the image processing service made no renditions of the upload")
	// ErrRenditionsTooLarge is an upload the service takes and whose renditions
	// it does not answer with.
	ErrRenditionsTooLarge = errors.New("the renditions of the image exceed the size limit")
)

// Uploader has the service make what is stored of an upload. An upload that is
// refused gets the error imageproc gives it, and any other failure wraps
// [ErrNoRenditions].
type Uploader struct {
	client *Client
	// slots is held by a request for as long as it takes.
	slots    chan struct{}
	maxTries uint
	// RetryBackoff is how long the first request the service did not start on
	// waits before it is sent again. Each one after it waits twice as long.
	RetryBackoff time.Duration
}

// NewUploader answers an Uploader for the service at url that has at most
// inFlight requests with the service at once, and sends one the service did not
// start on at most maxTries times.
//
// Each request may take 20 MiB on its way there and [MaxVariantsBytes] with
// [MaxMasterBytes] on its way back, beside the upload it is made of. The bound on that is the
// Uploader's, so a process builds one for each kind of upload it bounds.
func NewUploader(url string, inFlight int, maxTries uint) *Uploader {
	return &Uploader{
		client:       NewClient(url, inFlight, MaxVariantsBytes+MaxMasterBytes),
		slots:        make(chan struct{}, inFlight),
		maxTries:     maxTries,
		RetryBackoff: uploadRetryBackoff,
	}
}

// GeneratePageVariants is [Client.GeneratePageVariants].
func (u *Uploader) GeneratePageVariants(ctx context.Context, page []byte, contentType string, widths []int) ([]Variant, error) {
	return send(ctx, u, func(ctx context.Context) ([]Variant, error) {
		return u.client.GeneratePageVariants(ctx, page, contentType, widths)
	})
}

// Inspect is [Client.Inspect].
func (u *Uploader) Inspect(ctx context.Context, image []byte, contentType string) (imageproc.Header, error) {
	return send(ctx, u, func(ctx context.Context) (imageproc.Header, error) {
		return u.client.Inspect(ctx, image, contentType)
	})
}

// Crop is [Client.Crop].
func (u *Uploader) Crop(ctx context.Context, image []byte, contentType string, plan imageproc.Plan, withMaster bool) ([]Variant, error) {
	return send(ctx, u, func(ctx context.Context) ([]Variant, error) {
		return u.client.Crop(ctx, image, contentType, plan, withMaster)
	})
}

func send[T any](ctx context.Context, u *Uploader, request func(context.Context) (T, error)) (T, error) {
	schedule := backoff.NewExponentialBackOff()
	schedule.InitialInterval = u.RetryBackoff
	schedule.Multiplier = uploadRetryMultiplier
	answer, err := backoff.Retry(
		ctx,
		func() (T, error) {
			answer, err := inSlot(ctx, u, request)
			if err != nil && !errors.Is(err, ErrNotStarted) {
				return answer, backoff.Permanent(err)
			}
			return answer, err
		},
		backoff.WithBackOff(schedule),
		backoff.WithMaxTries(u.maxTries),
	)
	if err != nil {
		return answer, uploadError(ctx, err)
	}
	return answer, nil
}

func inSlot[T any](ctx context.Context, u *Uploader, request func(context.Context) (T, error)) (T, error) {
	select {
	case u.slots <- struct{}{}:
	case <-ctx.Done():
		var none T
		return none, ctx.Err()
	}
	defer func() { <-u.slots }()

	ctx, cancel := context.WithTimeout(ctx, RequestTimeout)
	defer cancel()
	return request(ctx)
}

// uploadError answers err, a failure of the service, as imageproc would have
// answered the upload.
func uploadError(ctx context.Context, err error) error {
	switch {
	case ctx.Err() != nil:
		return fmt.Errorf("%w: %w", ErrNoRenditions, ctx.Err())
	case errors.Is(err, ErrTooLarge):
		// The service bounds the sides of an image too, and does not say which
		// of its limits an image is past.
		return fmt.Errorf("%w, or 65535 on a side", imageproc.ErrTooManyPixels)
	case errors.Is(err, ErrOutputTooLarge):
		return ErrRenditionsTooLarge
	case errors.Is(err, ErrAnimated):
		return imageproc.ErrAnimated
	case errors.Is(err, ErrRefused):
		return imageproc.ErrNotDecodable
	default:
		// The error is not wrapped: a caller passes a *connect.Error on as its
		// own answer, and takes a deadline for the one of its request.
		return fmt.Errorf("%w: %v", ErrNoRenditions, err)
	}
}
