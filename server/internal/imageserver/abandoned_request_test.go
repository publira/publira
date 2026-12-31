package imageserver

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/iotest"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/tenantorigin"
)

// failingStore answers every fetch with err.
type failingStore struct{ err error }

func (s failingStore) GetObject(context.Context, string) (ObjectResult, error) {
	return ObjectResult{}, s.err
}

// failingFactory refuses every tenant connection with err.
type failingFactory struct{ err error }

func (f failingFactory) ForTenant(context.Context, uuid.UUID) (TenantScopedQuerier, func(), error) {
	return nil, func() {}, f.err
}

// syncBuffer is a log sink a request's goroutine and the test may both touch.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// The image server treats a request that ended before its read did the way the
// RPC handlers do: the client went away, and the server did not fail. A read
// that failed while its request was still waiting for it is still an error.
func TestImageRequestsLogOnlyTheFailuresOfRequestsStillWaiting(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	const objectKey = "images/source.jpg"
	tenant := dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}
	queries := stubTenantQueries{
		creator:    dbmodels.GetCreatorImageByIDForTenantRow{ObjectKey: objectKey, ContentType: "image/jpeg"},
		creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		preview: dbmodels.GetEpisodePreviewImageByIDForTenantRow{
			ID:          mediaID,
			ObjectKey:   objectKey,
			ContentType: "image/jpeg",
			IsPublished: true,
		},
	}
	withPreviewErr := func(err error) stubTenantQueries {
		q := queries
		q.previewErr = err
		return q
	}
	// What the S3 client returns for a fetch whose context was canceled.
	canceledFetch := fmt.Errorf("get object from s3: operation error S3: GetObject, https response error StatusCode: 0, RequestID: , HostID: , canceled, %w", context.Canceled)
	creatorPath := "/images/creators/" + mediaID.String()
	previewPath := "/images/episodes/" + mediaID.String() + "/preview"

	tests := []struct {
		name      string
		resolver  stubResolver
		factory   TenantScopedQuerierFactory
		store     ObjectStore
		path      string
		ended     bool
		wantError string
	}{
		{
			name:     "a canceled tenant lookup",
			resolver: stubResolver{err: context.Canceled},
			path:     creatorPath,
		},
		{
			name:    "a canceled tenant connection",
			factory: failingFactory{err: fmt.Errorf("set tenant: %w", context.Canceled)},
			path:    creatorPath,
		},
		{
			name:    "a row read past its deadline",
			factory: stubFactory{q: withPreviewErr(context.DeadlineExceeded)},
			path:    previewPath,
		},
		{
			name:  "a canceled fetch of the original for a conversion",
			store: failingStore{err: canceledFetch},
			path:  creatorPath,
		},
		{
			name:  "a canceled fetch of the preview source",
			store: failingStore{err: canceledFetch},
			path:  previewPath,
		},
		{
			name:  "a fetch failing after its request ended",
			store: failingStore{err: errors.New("read: connection reset by peer")},
			path:  previewPath,
			ended: true,
		},
		{
			name:      "a failed tenant lookup",
			resolver:  stubResolver{err: errors.New("connection refused")},
			path:      creatorPath,
			wantError: "failed to resolve tenant from host",
		},
		{
			name:      "a failed row read",
			factory:   stubFactory{q: withPreviewErr(errors.New("relation does not exist"))},
			path:      previewPath,
			wantError: "failed to load episode preview source",
		},
		{
			name:      "a failed fetch of the original for a conversion",
			store:     failingStore{err: errors.New("get object from s3: AccessDenied")},
			path:      creatorPath,
			wantError: "failed to load an original",
		},
		{
			name:      "a failed fetch of the preview source",
			store:     failingStore{err: errors.New("get object from s3: AccessDenied")},
			path:      previewPath,
			wantError: "failed to load the preview source",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resolver := tt.resolver
			if resolver.err == nil {
				resolver.tenant = tenant
			}
			factory := tt.factory
			if factory == nil {
				factory = stubFactory{q: queries}
			}
			store := tt.store
			if store == nil {
				store = &countingStore{objects: map[string]storedObject{
					objectKey: {data: testJPEG(), contentType: "image/jpeg"},
				}}
			}
			logs := &syncBuffer{}
			srv := newTestServerWithLogger(t, resolver, factory, store, slog.New(slog.NewTextHandler(logs, nil)))

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req := httptest.NewRequestWithContext(ctx, http.MethodGet, tt.path, nil)
			req.Host = "example.test"
			req.Header.Set("Accept", "image/webp,image/*,*/*;q=0.8")
			if tt.ended {
				cancel()
			}
			srv.ServeHTTP(httptest.NewRecorder(), req)

			got := logs.String()
			if tt.wantError == "" {
				if strings.Contains(got, "level=ERROR") {
					t.Fatalf("an abandoned request was logged as an error:\n%s", got)
				}
				return
			}
			if !strings.Contains(got, `level=ERROR msg="`+tt.wantError+`"`) {
				t.Fatalf("the failure was not logged as %q:\n%s", tt.wantError, got)
			}
		})
	}
}

func newTestServerWithLogger(t *testing.T, resolver ResolverQuerier, factory TenantScopedQuerierFactory, store ObjectStore, logger *slog.Logger) *Server {
	t.Helper()
	return newTestServerWithProcessor(t, resolver, factory, store, logger, "")
}

// newTestServerWithProcessor converts through the image processing service at
// processorURL, or in this process when it is empty.
func newTestServerWithProcessor(t *testing.T, resolver ResolverQuerier, factory TenantScopedQuerierFactory, store ObjectStore, logger *slog.Logger, processorURL string) *Server {
	t.Helper()
	t.Setenv("PUBLIRA_REDIS_URL", "disabled")
	site := SiteDB{Resolver: resolver, Tenants: factory, Objects: store}
	return NewHandler(site, site, logger, auth.NewTokenManager([]byte(testMediaJWTSecret)), nil, 0, processorURL, tenantorigin.HTTPS)
}

// streamStore answers every fetch with a body whose read fails with err once
// data has been read.
type streamStore struct {
	data []byte
	err  error
}

func (s streamStore) GetObject(context.Context, string) (ObjectResult, error) {
	body := io.MultiReader(bytes.NewReader(s.data), iotest.ErrReader(s.err))
	return ObjectResult{Body: io.NopCloser(body), ContentType: "image/jpeg"}, nil
}

// stallingStore answers every fetch with head, and then holds the rest of an
// object twice its length back until the fetch's request has ended. stalled is
// called, when there is one, once head has been read.
type stallingStore struct {
	head    []byte
	stalled func()
}

func (s stallingStore) GetObject(ctx context.Context, _ string) (ObjectResult, error) {
	rest := readerFunc(func([]byte) (int, error) {
		if s.stalled != nil {
			s.stalled()
		}
		<-ctx.Done()
		return 0, ctx.Err()
	})
	return ObjectResult{
		Body:          io.NopCloser(io.MultiReader(bytes.NewReader(s.head), rest)),
		ContentType:   "image/jpeg",
		ContentLength: int64(2 * len(s.head)),
	}, nil
}

type readerFunc func([]byte) (int, error)

func (f readerFunc) Read(p []byte) (int, error) { return f(p) }

// A conversion that fails because the request it serves was abandoned while the
// original was still being read is not a failure of the server; one that fails
// on a request still waiting for it is.
func TestConversionLogsOnlyTheFailuresOfRequestsStillWaiting(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	const objectKey = "images/source.jpg"
	tenant := dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}
	queries := stubTenantQueries{
		creator:    dbmodels.GetCreatorImageByIDForTenantRow{ObjectKey: objectKey, ContentType: "image/jpeg"},
		creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
	}

	serve := func(t *testing.T, ctx context.Context, store ObjectStore) string {
		t.Helper()
		logs := &syncBuffer{}
		logger := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
		srv := newTestServerWithLogger(t, stubResolver{tenant: tenant}, stubFactory{q: queries}, store, logger)
		req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/images/creators/"+mediaID.String()+"?w=16", nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/webp,image/*,*/*;q=0.8")
		srv.ServeHTTP(httptest.NewRecorder(), req)
		return logs.String()
	}

	t.Run("a request canceled while the original is read", func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		stalled := false
		got := serve(t, ctx, stallingStore{head: testJPEG(), stalled: func() {
			stalled = true
			cancel()
		}})
		if !stalled {
			t.Fatal("the original was not read")
		}
		if got != "" {
			t.Fatalf("an abandoned conversion was logged:\n%s", got)
		}
	})

	t.Run("a conversion that fails on a request still waiting", func(t *testing.T) {
		store := &countingStore{objects: map[string]storedObject{
			objectKey: {data: testJPEG()[:200], contentType: "image/jpeg"},
		}}

		got := serve(t, t.Context(), store)
		if !strings.Contains(got, `level=ERROR msg="failed to scale an image"`) {
			t.Fatalf("the failed conversion was not logged as an error:\n%s", got)
		}
	})
}
