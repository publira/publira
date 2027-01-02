package imageserver

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const previewPageKey = "episodes/page.jpg"

var previewMediaID = uuid.MustParse("22222222-2222-2222-2222-222222222222")

func pageStore(page []byte) *countingStore {
	return &countingStore{objects: map[string]storedObject{
		previewPageKey: {data: page, contentType: "image/jpeg"},
	}}
}

// newPreviewServer serves the preview of the page in store, an opening one of
// a published episode, through the image processing service at processorURL.
func newPreviewServer(t *testing.T, store ObjectStore, processorURL string) *Server {
	t.Helper()
	return newTestServerWithProcessor(t,
		stubResolver{tenant: dbmodels.Tenant{ID: uuid.MustParse("11111111-1111-1111-1111-111111111111"), Domain: "example.test"}},
		stubFactory{q: withheldPageQueries(previewMediaID, uuid.MustParse("33333333-3333-3333-3333-333333333333"), "", "")},
		store, nil, processorURL,
	)
}

func getPreview(srv *Server, query string) *httptest.ResponseRecorder {
	return getImageAccepting(srv, "/images/episodes/"+previewMediaID.String()+"/preview"+query, "image/avif,image/webp")
}

func TestProcessorRendersAPreviewOnceWhateverTheRequestAsksFor(t *testing.T) {
	processor, store := &stubProcessor{}, pageStore([]byte("page"))
	srv := newPreviewServer(t, store, processor.start(t))

	for i, query := range []string{"", "?w=1200&h=1800&q=100"} {
		rec := getPreview(srv, query)
		if rec.Code != http.StatusOK || rec.Body.String() != "preview" {
			t.Fatalf("request %d: status = %d, body = %q", i, rec.Code, rec.Body.String())
		}
		for name, want := range map[string]string{
			"Content-Type":   "image/jpeg",
			"Cache-Control":  publicImageCacheControl,
			imageCacheHeader: []string{"miss", "hit"}[i],
		} {
			if got := rec.Header().Get(name); got != want {
				t.Errorf("request %d: %s = %q, want %q", i, name, got, want)
			}
		}
	}
	if pages := processor.receivedPages(); len(pages) != 1 || string(pages[0]) != "page" || store.getCount() != 1 {
		t.Fatalf("the service was sent %q, and the page was read %d times, want both once", pages, store.getCount())
	}
	if n := len(processor.received()); n != 0 {
		t.Fatalf("the service was asked for %d conversions, want 0", n)
	}
}

// Two servers that render differently and share one Redis answer from their
// own previews alone.
func TestPreviewRenderersDoNotAnswerFromEachOthersCache(t *testing.T) {
	processed, store := newProcessingHandler((&stubProcessor{}).start(t), &syncBuffer{})
	store.objects[previewPageKey] = storedObject{data: pageJPEG(t), contentType: "image/jpeg"}
	inProcess := &Handler{public: processed.public, cache: processed.cache, logger: slog.Default()}

	for _, status := range []string{"miss", "hit"} {
		for _, h := range []*Handler{processed, inProcess} {
			rec := servePreviewPage(t.Context(), h)
			if got := rec.Header().Get(imageCacheHeader); rec.Code != http.StatusOK || got != status {
				t.Fatalf("status = %d, %s = %q, want %q", rec.Code, imageCacheHeader, got, status)
			}
			if got, want := rec.Body.String() == "preview", h == processed; got != want {
				t.Fatalf("answered with the preview of the service = %v, want %v", got, want)
			}
		}
	}
}

func servePreviewPage(ctx context.Context, h *Handler) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.servePreview(rec, httptest.NewRequestWithContext(ctx, http.MethodGet, "/images/episodes/x/preview", nil), false, previewPageKey, publicImageCacheControl)
	return rec
}

// Anyone may ask for a preview, so a failure must not answer with the page.
func TestProcessorPreviewFailuresNeverAnswerWithThePage(t *testing.T) {
	failing := func(err error) *stubProcessor {
		return &stubProcessor{preview: func(context.Context, *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
			return nil, err
		}}
	}
	reason := func(code connect.Code, reason string) *stubProcessor {
		return failing(rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason))
	}
	const refusedLog = `level=ERROR msg="the image processing service refused an image"`
	const failedLog = `level=ERROR msg="failed to render an episode preview through the image processing service"`
	page := []byte("the page itself")

	for _, tc := range []struct {
		name      string
		processor *stubProcessor
		store     ObjectStore
		noSlot    bool
		status    int
		log       string
	}{
		{name: "unreachable", status: http.StatusServiceUnavailable, log: failedLog},
		{name: "overloaded", processor: reason(connect.CodeUnavailable, "OVERLOADED"), status: http.StatusServiceUnavailable, log: failedLog},
		{name: "failed", processor: failing(connect.NewError(connect.CodeInternal, "panicked")), status: http.StatusServiceUnavailable, log: failedLog},
		{
			name: "timed out",
			processor: &stubProcessor{preview: func(ctx context.Context, _ *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			}},
			status: http.StatusServiceUnavailable,
			log:    failedLog,
		},
		{name: "malformed", processor: reason(connect.CodeInvalidArgument, "MALFORMED_IMAGE"), status: http.StatusInternalServerError, log: refusedLog},
		{name: "oversized", processor: reason(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), status: http.StatusInternalServerError, log: refusedLog},
		{name: "animated", processor: reason(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), status: http.StatusInternalServerError, log: refusedLog},
		{name: "no slot", noSlot: true, status: http.StatusServiceUnavailable, log: "level=ERROR"},
		{name: "missing", store: failingStore{err: ErrObjectNotFound}, status: http.StatusNotFound},
		{name: "past the size limit", store: pageStore(make([]byte, maxOriginalBytes+1)), status: http.StatusInternalServerError, log: "level=ERROR"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := "http://" + unusedAddress(t)
			if tc.processor != nil {
				url = tc.processor.start(t)
			}
			logs := &syncBuffer{}
			h, _ := newProcessingHandler(url, logs)
			h.processorTimeout = 500 * time.Millisecond
			h.public.Objects = pageStore(page)
			if tc.store != nil {
				h.public.Objects = tc.store
			}
			if tc.noSlot {
				h.conversions <- struct{}{}
			}

			rec := servePreviewPage(t.Context(), h)
			if rec.Code != tc.status || rec.Header().Get("Cache-Control") != noStore {
				t.Fatalf("status = %d, Cache-Control = %q, want %d and no-store", rec.Code, rec.Header().Get("Cache-Control"), tc.status)
			}
			if bytes.Contains(rec.Body.Bytes(), page) {
				t.Fatal("the page was answered in place of its preview")
			}
			if got := cachedEntries(h); got != 0 {
				t.Errorf("cached entries = %d, want 0", got)
			}
			if !tc.noSlot && len(h.conversions) != 0 {
				t.Error("the conversion slot was not given back")
			}
			if got := logs.String(); tc.log == "" && got != "" || !strings.Contains(got, tc.log) {
				t.Errorf("logs = %q, want %q", got, tc.log)
			}
		})
	}
}

func TestProcessorStopsRenderingAPreviewForAReaderWhoHungUp(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	processor := &stubProcessor{preview: func(ctx context.Context, _ *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
		cancel()
		<-ctx.Done()
		return nil, ctx.Err()
	}}
	logs := &syncBuffer{}
	h, store := newProcessingHandler(processor.start(t), logs)
	store.objects[previewPageKey] = storedObject{data: []byte("page"), contentType: "image/jpeg"}

	rec := servePreviewPage(ctx, h)
	if rec.Code != http.StatusServiceUnavailable || cachedEntries(h) != 0 {
		t.Fatalf("status = %d with %d cached, want 503 with none", rec.Code, cachedEntries(h))
	}
	if got := logs.String(); got != "" {
		t.Fatalf("a reader who hung up was logged:\n%s", got)
	}
}
