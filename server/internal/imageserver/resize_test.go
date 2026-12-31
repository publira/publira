package imageserver

import (
	"bytes"
	"context"
	"image/jpeg"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// newCreatorImageServer serves testJPEG (32×24) as a creator image, which
// anyone may fetch and which is never encrypted, so a test reads the
// converted bytes as they are.
func newCreatorImageServer(t *testing.T) (*Server, *countingStore, string) {
	t.Helper()
	return newCreatorImageServerThrough(t, "")
}

// newCreatorImageServerThrough converts through the image processing service
// at processorURL, or in this process when it is empty.
func newCreatorImageServerThrough(t *testing.T, processorURL string) (*Server, *countingStore, string) {
	t.Helper()
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	store := &countingStore{
		objects: map[string]storedObject{
			"creators/avatar.jpg": {data: testJPEG(), contentType: "image/jpeg"},
		},
	}
	srv := newTestServerWithProcessor(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			creator: dbmodels.GetCreatorImageByIDForTenantRow{
				ObjectKey:   "creators/avatar.jpg",
				ContentType: "image/jpeg",
			},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}},
		store,
		nil,
		processorURL,
	)
	return srv, store, "/images/creators/" + mediaID.String()
}

func getImage(srv *Server, target string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, target, nil)
	req.Host = "example.test"
	req.Header.Set("Accept", "image/webp")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func TestResizeAboveTheLimitIsRefusedBeforeTheOriginalIsRead(t *testing.T) {
	over := strconv.Itoa(maxResizeDimension + 1)
	for _, query := range []string{"w=" + over, "h=" + over, "w=" + over + "&fit=scale-down"} {
		t.Run(query, func(t *testing.T) {
			srv, store, path := newCreatorImageServer(t)
			rec := getImage(srv, path+"?"+query)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
			}
			if got := store.getCount(); got != 0 {
				t.Fatalf("origin gets = %d, want 0", got)
			}
		})
	}
}

func TestResizeAtTheLimitIsAnswered(t *testing.T) {
	srv, _, path := newCreatorImageServer(t)
	limit := strconv.Itoa(maxResizeDimension)
	rec := getImage(srv, path+"?w="+limit+"&h="+limit)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
}

func TestResizeNeverEnlargesTheOriginal(t *testing.T) {
	for _, fit := range []string{"", "contain", "cover", "scale-down"} {
		t.Run("fit="+fit, func(t *testing.T) {
			srv, _, path := newCreatorImageServer(t)
			query := "?w=4000&h=4000"
			if fit != "" {
				query += "&fit=" + fit
			}
			rec := getImage(srv, path+query)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
			}
			cfg, err := jpeg.DecodeConfig(bytes.NewReader(rec.Body.Bytes()))
			if err != nil {
				t.Fatalf("decode converted image: %v", err)
			}
			if cfg.Width != 32 || cfg.Height != 24 {
				t.Fatalf("converted size = %d×%d, want the original 32×24", cfg.Width, cfg.Height)
			}
		})
	}
}

func TestResizeStillScalesDown(t *testing.T) {
	srv, _, path := newCreatorImageServer(t)
	rec := getImage(srv, path+"?w=16")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode converted image: %v", err)
	}
	if cfg.Width != 16 || cfg.Height != 12 {
		t.Fatalf("converted size = %d×%d, want 16×12", cfg.Width, cfg.Height)
	}
}

// Every fit is converted as scale-down, so they are one rendition and one
// cache entry rather than one conversion each.
func TestResizeFitsShareOneCacheEntry(t *testing.T) {
	srv, store, path := newCreatorImageServer(t)
	for i, query := range []string{"?w=16&fit=scale-down", "?w=16", "?w=16&fit=contain", "?w=16&fit=cover"} {
		rec := getImage(srv, path+query)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status = %d", query, rec.Code)
		}
		want := "hit"
		if i == 0 {
			want = "miss"
		}
		if got := rec.Header().Get(imageCacheHeader); got != want {
			t.Fatalf("%s: %s = %q, want %q", query, imageCacheHeader, got, want)
		}
	}
	if got := store.getCount(); got != 1 {
		t.Fatalf("origin gets = %d, want 1", got)
	}
}

// blockingStore holds every fetch back until release is closed, and counts how
// many it holds.
type blockingStore struct {
	release chan struct{}
	mu      sync.Mutex
	running int
	peak    int
}

func (s *blockingStore) GetObject(context.Context, string) (ObjectResult, error) {
	s.mu.Lock()
	s.running++
	s.peak = max(s.peak, s.running)
	s.mu.Unlock()
	<-s.release
	s.mu.Lock()
	s.running--
	s.mu.Unlock()
	return ObjectResult{Body: io.NopCloser(bytes.NewReader(testJPEG())), ContentType: "image/jpeg"}, nil
}

func (s *blockingStore) held() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.running
}

func newScalingHandler(store ObjectStore, slots int) *Handler {
	return &Handler{
		public:      SiteDB{Objects: store},
		logger:      slog.New(slog.DiscardHandler),
		cache:       newMemoryCache(time.Hour, defaultMemoryMaxBytes),
		conversions: make(chan struct{}, slots),
	}
}

func TestConversionsRunNoMoreThanTheSlotsAtOnce(t *testing.T) {
	const slots = 2
	store := &blockingStore{release: make(chan struct{})}
	h := newScalingHandler(store, slots)

	var wg sync.WaitGroup
	for i := range slots + 3 {
		wg.Go(func() {
			rec := serveProcessedKey(t.Context(), h, "?w="+strconv.Itoa(10+i), "image/jpeg", nil)
			if rec.Code != http.StatusOK {
				t.Errorf("status = %d", rec.Code)
			}
		})
	}
	deadline := time.Now().Add(5 * time.Second)
	for store.held() < slots && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	// The waiting conversions get a moment to take a slot they should not.
	time.Sleep(50 * time.Millisecond)
	close(store.release)
	wg.Wait()
	if store.peak != slots {
		t.Fatalf("peak concurrent conversions = %d, want %d", store.peak, slots)
	}
}

func TestConversionCanceledWhileWaitingReadsNothing(t *testing.T) {
	store := &countingStore{objects: map[string]storedObject{}}
	h := newScalingHandler(store, 1)
	h.conversions <- struct{}{}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if rec := serveProcessedKey(ctx, h, "?w=16", "image/jpeg", nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusServiceUnavailable)
	}
	if got := store.getCount(); got != 0 {
		t.Fatalf("originals read = %d, want 0", got)
	}
}
