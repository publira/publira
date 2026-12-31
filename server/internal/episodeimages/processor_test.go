package episodeimages

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/storage/storagetest"
)

// stubService stands in for the image processing service.
type stubService struct {
	publiraimagev1connect.UnimplementedImageVariantServiceHandler
	page func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error)
}

func (s stubService) GeneratePageVariants(ctx context.Context, req *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
	return s.page(ctx, req)
}

func newStubProcessor(t *testing.T, page func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error)) *Processor {
	t.Helper()
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, stubService{page: page})
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	processor := NewProcessor(server.URL)
	processor.uploads.RetryBackoff = time.Millisecond
	return processor
}

func onePageVariant() *publiraimagev1.GeneratePageVariantsResponse {
	return &publiraimagev1.GeneratePageVariantsResponse{Variants: []*publiraimagev1.ImageVariant{
		{Image: []byte("made by the service"), ContentType: "image/png", Width: 8, Height: 12},
	}}
}

func stagePage(ctx context.Context, processor *Processor, bucket *storagetest.Memory, contentType string, data []byte) error {
	_, err := Service{Storage: bucket, Processor: processor}.Stage(ctx, dbmodels.Tenant{PublicID: "TENANT"}, "EPISODE", contentType, data)
	return err
}

// A page the service had no place for, or was stopping under, is sent again.
func TestProcessorSendsAPageAgainThatTheServiceDidNotStartOn(t *testing.T) {
	var requests atomic.Int32
	processor := newStubProcessor(t, func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		switch requests.Add(1) {
		case 1:
			return nil, rpcerrors.NewErrorInfoError(connect.CodeUnavailable, errors.New("full"), "OVERLOADED")
		case 2:
			return nil, rpcerrors.NewErrorInfoError(connect.CodeUnavailable, errors.New("stopping"), "SHUTTING_DOWN")
		}
		return onePageVariant(), nil
	})
	bucket := storagetest.NewMemory()
	if err := stagePage(t.Context(), processor, bucket, "image/png", pageImage(t)); err != nil {
		t.Fatalf("Stage: %v", err)
	}
	if requests.Load() != 3 {
		t.Fatalf("requests = %d, want 3", requests.Load())
	}
	keys := bucket.Keys()
	if len(keys) != 1 || !strings.HasSuffix(keys[0], "-w8.png") {
		t.Fatalf("stored %v, want the one rendition the service made", keys)
	}
}

// A failure that says nothing about the page is the server's: it carries no
// code, so the handler logs it, and nothing the service said is passed on.
func TestProcessorFailureIsNotLaidOnThePage(t *testing.T) {
	for _, tc := range []struct {
		name     string
		err      error
		requests int32
	}{
		{"overloaded throughout", rpcerrors.NewErrorInfoError(connect.CodeUnavailable, errors.New("full"), "OVERLOADED"), pageTries},
		{"lost with the page", connect.NewError(connect.CodeUnavailable, "gone"), 1},
		{"too slow", connect.NewError(connect.CodeDeadlineExceeded, "too slow"), 1},
		{"internal", connect.NewError(connect.CodeInternal, "panicked"), 1},
		{"a request that makes no sense", connect.NewError(connect.CodeInvalidArgument, "a width is zero"), 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var requests atomic.Int32
			processor := newStubProcessor(t, func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
				requests.Add(1)
				return nil, tc.err
			})
			bucket := storagetest.NewMemory()
			err := stagePage(t.Context(), processor, bucket, "image/png", pageImage(t))
			if !errors.Is(err, imageprocessor.ErrNoRenditions) {
				t.Fatalf("error = %v, want ErrNoRenditions", err)
			}
			if _, ok := errors.AsType[*connect.Error](err); ok || errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("error = %#v carries the answer of the service", err)
			}
			if requests.Load() != tc.requests {
				t.Fatalf("requests = %d, want %d", requests.Load(), tc.requests)
			}
			if keys := bucket.Keys(); len(keys) != 0 {
				t.Fatalf("stored %v, want nothing", keys)
			}
		})
	}
}

// A page the service refuses is answered as imageproc answers it.
func TestProcessorRefusalIsLaidOnThePage(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		want error
	}{
		{"unsupported format", rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "UNSUPPORTED_FORMAT"), imageproc.ErrNotDecodable},
		{"unsupported feature", rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "UNSUPPORTED_FEATURE"), imageproc.ErrNotDecodable},
		{"malformed", rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "MALFORMED_IMAGE"), imageproc.ErrNotDecodable},
		{"animated", rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "ANIMATED_IMAGE"), imageproc.ErrAnimated},
		{"too large", rpcerrors.NewErrorInfoError(connect.CodeResourceExhausted, errors.New("refused"), "IMAGE_TOO_LARGE"), imageproc.ErrTooManyPixels},
		{"renditions too large", connect.NewError(connect.CodeResourceExhausted, "refused"), imageprocessor.ErrRenditionsTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := newStubProcessor(t, func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
				return nil, tc.err
			})
			err := stagePage(t.Context(), processor, storagetest.NewMemory(), "image/png", pageImage(t))
			if !errors.Is(err, tc.want) || connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("error = %v, want invalid_argument for %v", err, tc.want)
			}
		})
	}
}

// What this process finds wrong with an upload on its own costs no request.
func TestProcessorIsNotAskedForWhatThisProcessRefuses(t *testing.T) {
	processor := newStubProcessor(t, func(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		t.Error("the service was asked")
		return onePageVariant(), nil
	})
	for _, tc := range []struct {
		name, contentType string
		data              []byte
		want              error
	}{
		{"no data", "image/png", nil, imageproc.ErrNoData},
		{"another type", "text/plain", pageImage(t), imageproc.ErrNotImage},
		{"no type and no image", "", []byte("plain text"), imageproc.ErrNotImage},
		{"too large", "image/png", make([]byte, imageproc.MaxUploadBytes+1), imageproc.ErrTooLarge},
		// The service of the release before takes the first image of these.
		{"animated GIF", "image/gif", originalFixture(t, "animation.gif"), imageproc.ErrAnimated},
		{"animated PNG", "image/png", originalFixture(t, "animation.png"), imageproc.ErrAnimated},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := stagePage(t.Context(), processor, storagetest.NewMemory(), tc.contentType, tc.data)
			if !errors.Is(err, tc.want) || connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("error = %v, want invalid_argument for %v", err, tc.want)
			}
		})
	}
}

func TestProcessorBoundsThePagesInFlight(t *testing.T) {
	var (
		mu            sync.Mutex
		running, most int
	)
	full := make(chan struct{})
	processor := newStubProcessor(t, func(ctx context.Context, _ *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		mu.Lock()
		running++
		most = max(most, running)
		if most == maxPagesInFlight {
			select {
			case <-full:
			default:
				close(full)
			}
		}
		mu.Unlock()
		// Every request stays until as many as may be are here, so the bound is
		// reached before anything leaves room below it.
		select {
		case <-full:
		case <-ctx.Done():
		}
		time.Sleep(10 * time.Millisecond)
		mu.Lock()
		running--
		mu.Unlock()
		return onePageVariant(), nil
	})

	var uploads sync.WaitGroup
	for range 3 * maxPagesInFlight {
		uploads.Go(func() {
			episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "EPISODE"}
			page := &publiraadminv1.EpisodeImageUpload{ContentType: "image/png", Data: pageImage(t)}
			if _, _, err := (Service{Queries: pageQuerier{episode: episode}, Storage: storagetest.NewMemory(), Processor: processor}).Upload(t.Context(), UploadRequest{
				EpisodeID: episode.ID,
				Images:    []*publiraadminv1.EpisodeImageUpload{page, page},
			}); err != nil {
				t.Errorf("Upload: %v", err)
			}
		})
	}
	uploads.Wait()
	if most != maxPagesInFlight {
		t.Fatalf("pages in flight = %d at most, want %d", most, maxPagesInFlight)
	}
}

// An upload whose caller hung up stops its conversion, and ends on the
// caller's error.
func TestProcessorStopsWithItsUpload(t *testing.T) {
	started := make(chan struct{})
	processor := newStubProcessor(t, func(ctx context.Context, _ *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go func() {
		<-started
		cancel()
	}()
	if err := stagePage(ctx, processor, storagetest.NewMemory(), "image/png", pageImage(t)); !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
}
