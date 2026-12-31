package imageserver

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/imageprocessor"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/storage"
)

// stubProcessor stands in for the image processing service.
type stubProcessor struct {
	publiraimagev1connect.UnimplementedImageConverterServiceHandler
	publiraimagev1connect.UnimplementedImageVariantServiceHandler
	convert func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error)
	preview func(context.Context, *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error)
	master  func(context.Context, *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error)

	mu       sync.Mutex
	requests []*publiraimagev1.ConvertImageRequest
	masters  []*publiraimagev1.ConvertMasterRequest
	pages    [][]byte
}

func (s *stubProcessor) RenderEpisodePreview(ctx context.Context, req *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
	s.mu.Lock()
	s.pages = append(s.pages, req.GetImage())
	s.mu.Unlock()
	if s.preview != nil {
		return s.preview(ctx, req)
	}
	return &publiraimagev1.RenderEpisodePreviewResponse{
		Preview: &publiraimagev1.ImageVariant{Image: []byte("preview"), ContentType: "image/jpeg"},
	}, nil
}

func (s *stubProcessor) receivedPages() [][]byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pages
}

func (s *stubProcessor) ConvertImage(ctx context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
	s.mu.Lock()
	s.requests = append(s.requests, req)
	s.mu.Unlock()
	if s.convert != nil {
		return s.convert(ctx, req)
	}
	return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: "image/webp"}, nil
}

func (s *stubProcessor) ConvertMaster(ctx context.Context, req *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error) {
	s.mu.Lock()
	s.masters = append(s.masters, req)
	s.mu.Unlock()
	if s.master != nil {
		return s.master(ctx, req)
	}
	return &publiraimagev1.ConvertMasterResponse{Image: []byte("hdr rendition"), ContentType: formatAVIF}, nil
}

func (s *stubProcessor) receivedMasters() []*publiraimagev1.ConvertMasterRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.masters
}

func (s *stubProcessor) received() []*publiraimagev1.ConvertImageRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.requests
}

func (s *stubProcessor) start(t *testing.T) string {
	t.Helper()
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageConverterServiceHandler(rpc, s)
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, s)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc, connecthttp.WithReadMaxBytes(0))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return server.URL
}

const processedKey = "creators/avatar.jpg"

// newProcessingHandler converts through the service at url, over a store that
// holds one JPEG under processedKey.
func newProcessingHandler(url string, logs *syncBuffer) (*Handler, *countingStore) {
	store := &countingStore{objects: map[string]storedObject{
		processedKey: {data: testJPEG(), contentType: "image/jpeg"},
	}}
	return &Handler{
		public:           SiteDB{Objects: store},
		logger:           slog.New(slog.NewTextHandler(logs, nil)),
		cache:            newMemoryCache(time.Hour, defaultMemoryMaxBytes),
		processor:        imageprocessor.NewClient(url, maxProcessorRequests, maxConvertedBytes),
		processorTimeout: 10 * time.Second,
		conversions:      make(chan struct{}, 1),
	}, store
}

func serveProcessedKey(ctx context.Context, h *Handler, query, contentType string, cipher *imageCipher) *httptest.ResponseRecorder {
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/images/creators/x"+query, nil)
	req.Header.Set("Accept", "image/avif,image/webp,*/*")
	rec := httptest.NewRecorder()
	h.serveConverted(rec, req, false, storedImage{ObjectKey: processedKey, ContentType: contentType}, publicImageCacheControl, cipher)
	return rec
}

func cachedEntries(h *Handler) int { return len(h.cache.(*memoryCache).items) }

func TestProcessorConvertsAMissAndIsNotAskedForAHit(t *testing.T) {
	processor := &stubProcessor{}
	srv, store, path := newCreatorImageServerThrough(t, processor.start(t))

	for i, want := range []string{"miss", "hit"} {
		rec := getImageAccepting(srv, path+"?w=16&h=12&q=webp:70", "image/webp")
		if rec.Code != http.StatusOK || rec.Body.String() != "rendition" {
			t.Fatalf("request %d: status = %d, body = %q", i, rec.Code, rec.Body.String())
		}
		for name, value := range map[string]string{
			"Content-Type":   "image/webp",
			"Cache-Control":  publicImageCacheControl,
			"Vary":           "Accept",
			imageCacheHeader: want,
		} {
			if got := rec.Header().Get(name); got != value {
				t.Errorf("request %d: %s = %q, want %q", i, name, got, value)
			}
		}
	}

	requests := processor.received()
	if len(requests) != 1 {
		t.Fatalf("the service was asked %d times, want 1", len(requests))
	}
	if got := store.getCount(); got != 1 {
		t.Fatalf("the original was read %d times, want 1", got)
	}
	req := requests[0]
	if !bytes.Equal(req.GetOriginal(), testJPEG()) || req.GetContentType() != "image/jpeg" ||
		req.GetFormat() != publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP ||
		req.GetWidth() != 16 || req.GetHeight() != 12 || req.GetQuality() != 70 {
		t.Fatalf("the service was asked for %s %v %dx%d q=%d of %d bytes", req.GetContentType(), req.GetFormat(), req.GetWidth(), req.GetHeight(), req.GetQuality(), len(req.GetOriginal()))
	}
}

// A WebP is only scaled down, and only the object store knows the type here.
func TestProcessorNegotiatesByTheStoredTypeWhenTheRowNamesNone(t *testing.T) {
	for stored, want := range map[string]int{
		"image/jpeg": 1,
		"image/png":  1,
		"image/gif":  1,
		"image/webp": 0,
	} {
		processor := &stubProcessor{}
		h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
		store.objects[processedKey] = storedObject{data: testJPEG(), contentType: stored}
		if rec := serveProcessedKey(t.Context(), h, "?q=avif:40,webp:80", "", nil); rec.Code != http.StatusOK {
			t.Fatalf("%s: status = %d", stored, rec.Code)
		}
		requests := processor.received()
		if len(requests) != want {
			t.Fatalf("%s: the service was asked %d times, want %d", stored, len(requests), want)
		}
		for _, req := range requests {
			if req.GetFormat() != publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF || req.GetContentType() != stored || req.GetQuality() != 40 {
				t.Errorf("the service was asked for %v of %s at q=%d, want an AVIF of %s at 40", req.GetFormat(), req.GetContentType(), req.GetQuality(), stored)
			}
		}
	}
}

// Only the original tells which of JPEG and PNG it becomes, and the service is
// the one to look.
func TestProcessorIsAskedForWhatEveryClientShows(t *testing.T) {
	for _, tc := range []struct {
		row, stored, accept string
		format              publiraimagev1.OutputFormat
		quality             uint32
	}{
		{"image/jpeg", "image/jpeg", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 40},
		{"image/png", "image/png", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 0},
		{"image/webp", "image/webp", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 40},
		{"image/webp", "image/webp", "image/webp,image/avif", publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP, 80},
		{"image/webp", "image/webp", "image/avif,image/webp", publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF, 0},
		{"image/gif", "image/gif", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 0},
		{"image/avif", "image/avif", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 40},
		{"image/avif", "image/avif", "image/webp", publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP, 80},
		{"image/avif", "image/avif", "image/avif,image/webp", publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF, 0},
		{"", "image/jpeg", "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG, 40},
		{"", "image/webp", "image/avif,image/webp", publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF, 0},
	} {
		processor := &stubProcessor{convert: func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
			return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: "image/png"}, nil
		}}
		h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
		store.objects[processedKey] = storedObject{data: testJPEG(), contentType: tc.stored}
		req := httptest.NewRequest(http.MethodGet, "/images/creators/x?w=16&q=jpeg:40,webp:80", nil)
		req.Header.Set("Accept", tc.accept)
		rec := httptest.NewRecorder()
		h.serveConverted(rec, req, false, storedImage{ObjectKey: processedKey, ContentType: tc.row}, publicImageCacheControl, nil)
		if rec.Code != http.StatusOK || rec.Body.String() != "rendition" || rec.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("%+v: status = %d, headers = %v", tc, rec.Code, rec.Header())
		}
		requests := processor.received()
		if len(requests) != 1 {
			t.Fatalf("%+v: the service was asked %d times, want 1", tc, len(requests))
		}
		if got := requests[0]; got.GetFormat() != tc.format || got.GetContentType() != tc.stored || got.GetWidth() != 16 || got.GetQuality() != tc.quality {
			t.Errorf("%+v: the service was asked for %v of %s at w=%d q=%d", tc, got.GetFormat(), got.GetContentType(), got.GetWidth(), got.GetQuality())
		}
	}
}

// At its own size an AVIF is converted for a client that may not show one, and is
// delivered as it is stored to one that does, whoever knows its type.
func TestProcessorConvertsAnAVIFAtItsOwnSizeForAClientWithoutIt(t *testing.T) {
	const unspecified = publiraimagev1.OutputFormat_OUTPUT_FORMAT_UNSPECIFIED
	for accept, want := range map[string]publiraimagev1.OutputFormat{
		"*/*":                   publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG,
		"image/webp":            publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP,
		"image/avif":            unspecified,
		"image/avif,image/webp": unspecified,
		"image/webp,image/avif": unspecified,
	} {
		for _, row := range []string{formatAVIF, ""} {
			processor := &stubProcessor{}
			h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
			store.objects[processedKey] = storedObject{data: []byte("stored"), contentType: formatAVIF}
			req := httptest.NewRequest(http.MethodGet, "/images/creators/x", nil)
			req.Header.Set("Accept", accept)
			rec := httptest.NewRecorder()
			h.serveConverted(rec, req, false, storedImage{ObjectKey: processedKey, ContentType: row}, publicImageCacheControl, nil)

			body, format := "stored", unspecified
			if want != unspecified {
				body = "rendition"
			}
			if requests := processor.received(); len(requests) > 0 {
				format = requests[0].GetFormat()
			}
			if rec.Code != http.StatusOK || rec.Body.String() != body || format != want {
				t.Errorf("%q with the type %q in the row: status = %d, body = %q, asked for %v, want %v", accept, row, rec.Code, rec.Body.String(), format, want)
			}
		}
	}
}

// The service of the previous release refuses an AVIF as a format it does not
// take, and a GIF for a client that names neither WebP nor AVIF as a conversion
// it does not make.
func TestAnOlderServiceLeavesTheOriginalDelivered(t *testing.T) {
	for contentType, refusal := range map[string]error{
		formatAVIF: rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "UNSUPPORTED_FORMAT"),
		formatGIF:  rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "UNSUPPORTED_CONVERSION"),
	} {
		processor := &stubProcessor{convert: func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
			return nil, refusal
		}}
		h, _ := newProcessingHandler(processor.start(t), &syncBuffer{})
		req := httptest.NewRequest(http.MethodGet, "/images/creators/x?w=16", nil)
		rec := httptest.NewRecorder()
		h.serveConverted(rec, req, false, storedImage{ObjectKey: processedKey, ContentType: contentType}, publicImageCacheControl, nil)
		if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), testJPEG()) || rec.Header().Get("Content-Type") != contentType {
			t.Fatalf("%s: status = %d, headers = %v, want the original", contentType, rec.Code, rec.Header())
		}
		if got := rec.Header().Get("Cache-Control"); got != publicImageCacheControl || cachedEntries(h) != 0 {
			t.Errorf("%s: Cache-Control = %q with %d cached, want the route's own and none", contentType, got, cachedEntries(h))
		}
	}
}

// The service of the previous release makes an AVIF of a JPEG alone. While it
// runs, a client that names WebP as well is delivered the WebP it was before, and
// an AVIF as soon as the service makes one.
func TestAnOlderServiceMakesAWebPWhereItMakesNoAVIF(t *testing.T) {
	var upgraded atomic.Bool
	processor := &stubProcessor{convert: func(_ context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		switch {
		case req.GetFormat() == publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP:
			return &publiraimagev1.ConvertImageResponse{Image: []byte("a WebP"), ContentType: formatWebP}, nil
		case upgraded.Load():
			return &publiraimagev1.ConvertImageResponse{Image: []byte("an AVIF"), ContentType: formatAVIF}, nil
		default:
			return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "UNSUPPORTED_CONVERSION")
		}
	}}
	logs := &syncBuffer{}
	h, store := newProcessingHandler(processor.start(t), logs)
	store.objects[processedKey] = storedObject{data: testJPEG(), contentType: formatPNG}
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	get := func(accept string) (contentType, body, cacheStatus, keyID string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/images/creators/x?w=16&q=avif:40,webp:70", nil)
		req.Header.Set("Accept", accept)
		rec := httptest.NewRecorder()
		h.serveConverted(rec, req, false, storedImage{ObjectKey: processedKey, ContentType: formatPNG}, publicImageCacheControl, cipher)
		if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != publicImageCacheControl {
			t.Fatalf("%s: status = %d, headers = %v", accept, rec.Code, rec.Header())
		}
		keyID = rec.Header().Get(imageKeyIDHeader)
		plain, err := cipher.xor(rec.Body.Bytes(), keyID)
		if err != nil {
			t.Fatal(err)
		}
		return rec.Header().Get(imageContentTypeHeader), string(plain), rec.Header().Get(imageCacheHeader), keyID
	}

	var webpKeyID string
	for i, want := range []string{"miss", "hit"} {
		contentType, body, status, keyID := get("image/avif,image/webp,*/*")
		if contentType != formatWebP || body != "a WebP" || status != want {
			t.Fatalf("request %d: %s %q from a %s, want the WebP from a %s", i, contentType, body, status, want)
		}
		webpKeyID = keyID
	}
	// The same bytes a client that names WebP alone gets, in the same entry.
	if contentType, _, status, keyID := get("image/webp"); contentType != formatWebP || status != "hit" || keyID != webpKeyID {
		t.Fatalf("a client of WebP was answered %s from a %s under %s, want the WebP from a hit under %s", contentType, status, keyID, webpKeyID)
	}
	for _, req := range processor.received() {
		want := map[publiraimagev1.OutputFormat]uint32{
			publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF: 40,
			publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP: 70,
		}[req.GetFormat()]
		if req.GetQuality() != want || req.GetWidth() != 16 {
			t.Errorf("the service was asked for %v at w=%d q=%d, want w=16 q=%d", req.GetFormat(), req.GetWidth(), req.GetQuality(), want)
		}
	}
	if got := logs.String(); got != "" {
		t.Errorf("a service of the previous release was logged:\n%s", got)
	}

	// Nothing else can be made for a client that names no WebP.
	if contentType, body, status, _ := get("image/avif"); contentType != formatPNG || body != string(testJPEG()) || status != "miss" {
		t.Fatalf("a client of AVIF alone was answered %s from a %s, want the original", contentType, status)
	}
	if got := cachedEntries(h); got != 1 {
		t.Fatalf("cached entries = %d, want the WebP alone", got)
	}

	upgraded.Store(true)
	contentType, body, _, keyID := get("image/avif,image/webp,*/*")
	if contentType != formatAVIF || body != "an AVIF" || keyID == webpKeyID {
		t.Fatalf("the upgraded service was answered with %s %q under %s, want the AVIF under a key of its own", contentType, body, keyID)
	}
	if len(h.conversions) != 0 {
		t.Error("a conversion slot was not given back")
	}
}

func TestProcessorIsNotAskedForAnOriginalNothingConverts(t *testing.T) {
	processor := &stubProcessor{}
	h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
	store.objects[processedKey] = storedObject{data: []byte("RIFF-stored"), contentType: "image/webp"}
	for _, want := range []string{"miss", "hit"} {
		rec := serveProcessedKey(t.Context(), h, "?q=16", "image/webp", nil)
		if rec.Code != http.StatusOK || rec.Body.String() != "RIFF-stored" || rec.Header().Get("Content-Type") != "image/webp" {
			t.Fatalf("status = %d, headers = %v, body = %q", rec.Code, rec.Header(), rec.Body.String())
		}
		if got := rec.Header().Get(imageCacheHeader); got != want {
			t.Fatalf("%s = %q, want %q", imageCacheHeader, got, want)
		}
	}
	if n := len(processor.received()); n != 0 {
		t.Fatalf("the service was asked %d times, want 0", n)
	}
}

// A console host's original is read from the console's store.
func TestProcessorIsSentTheOriginalOfTheSiteAsked(t *testing.T) {
	processor := &stubProcessor{}
	h, public := newProcessingHandler(processor.start(t), &syncBuffer{})
	admin := &countingStore{objects: map[string]storedObject{
		processedKey: {data: []byte("console original"), contentType: "image/jpeg"},
	}}
	h.admin = SiteDB{Objects: admin}
	req := httptest.NewRequest(http.MethodGet, "/images/creators/x", nil)
	req.Header.Set("Accept", "image/webp")
	rec := httptest.NewRecorder()
	h.serveConverted(rec, req, true, storedImage{ObjectKey: processedKey, ContentType: "image/jpeg"}, "private, max-age=60", nil)

	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "private, max-age=60" || rec.Header().Get("Vary") != "Accept, Authorization" {
		t.Fatalf("status = %d, headers = %v", rec.Code, rec.Header())
	}
	requests := processor.received()
	if len(requests) != 1 || string(requests[0].GetOriginal()) != "console original" || public.getCount() != 0 {
		t.Fatalf("requests = %v, originals read from the storefront's store = %d", requests, public.getCount())
	}
}

// Two servers that convert differently and share one Redis answer from their
// own renditions alone.
func TestConvertersDoNotAnswerFromEachOthersCache(t *testing.T) {
	processed, _ := newProcessingHandler((&stubProcessor{}).start(t), &syncBuffer{})
	inProcess := &Handler{
		cache:       processed.cache,
		logger:      slog.Default(),
		conversions: newConversionSlots(),
		public:      processed.public,
	}
	keyIDs := map[string]bool{}
	for _, status := range []string{"miss", "hit"} {
		for h, body := range map[*Handler]string{processed: "rendition", inProcess: string(testJPEG())} {
			cipher := &imageCipher{rawToken: "token", subject: "reader"}
			rec := serveProcessedKey(t.Context(), h, "", "image/jpeg", cipher)
			keyID := rec.Header().Get(imageKeyIDHeader)
			plain, err := cipher.xor(rec.Body.Bytes(), keyID)
			if err != nil {
				t.Fatal(err)
			}
			if got := rec.Header().Get(imageCacheHeader); got != status || string(plain) != body {
				t.Fatalf("%s = %q with %q, want %q with %q", imageCacheHeader, got, plain, status, body)
			}
			keyIDs[keyID] = true
		}
	}
	if len(keyIDs) != 2 {
		t.Fatalf("key ids = %v, want one per converter, since each names other bytes", keyIDs)
	}
}

func TestProcessorFailures(t *testing.T) {
	failing := func(err error) func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		return func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
			return nil, err
		}
	}
	reason := func(code connect.Code, reason string) error {
		return rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
	}
	const refusedLog = `level=ERROR msg="the image processing service refused an image"`
	const failedLog = `level=ERROR msg="failed to convert through the image processing service"`

	for _, tc := range []struct {
		name         string
		processor    *stubProcessor
		timeout      time.Duration
		cacheControl string
		cached       int
		log          string
	}{
		{
			name:         "unreachable",
			cacheControl: noStore,
			log:          failedLog,
		},
		{
			name:         "overloaded",
			processor:    &stubProcessor{convert: failing(reason(connect.CodeUnavailable, "OVERLOADED"))},
			cacheControl: noStore,
			log:          failedLog,
		},
		{
			name: "timed out",
			processor: &stubProcessor{convert: func(ctx context.Context, _ *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			}},
			timeout:      100 * time.Millisecond,
			cacheControl: noStore,
			log:          failedLog,
		},
		{
			name:         "failed",
			processor:    &stubProcessor{convert: failing(connect.NewError(connect.CodeInternal, "panicked"))},
			cacheControl: noStore,
			log:          failedLog,
		},
		{
			name:         "malformed",
			processor:    &stubProcessor{convert: failing(reason(connect.CodeInvalidArgument, "MALFORMED_IMAGE"))},
			cacheControl: publicImageCacheControl,
			log:          refusedLog,
		},
		{
			name:         "oversized",
			processor:    &stubProcessor{convert: failing(connect.NewError(connect.CodeResourceExhausted, "too many pixels"))},
			cacheControl: publicImageCacheControl,
			log:          refusedLog,
		},
		{
			name:         "unsupported",
			processor:    &stubProcessor{convert: failing(reason(connect.CodeInvalidArgument, "UNSUPPORTED_FEATURE"))},
			cacheControl: publicImageCacheControl,
			log:          refusedLog,
		},
		{
			name: "oversized rendition",
			processor: &stubProcessor{convert: func(context.Context, *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				return &publiraimagev1.ConvertImageResponse{Image: make([]byte, maxConvertedBytes+1<<20), ContentType: "image/webp"}, nil
			}},
			cacheControl: publicImageCacheControl,
			log:          refusedLog,
		},
		{
			name:         "animated",
			processor:    &stubProcessor{convert: failing(reason(connect.CodeInvalidArgument, "ANIMATED_IMAGE"))},
			cacheControl: publicImageCacheControl,
			cached:       1,
		},
		{
			name:         "better as it is stored",
			processor:    &stubProcessor{convert: failing(reason(connect.CodeInvalidArgument, "DELIVER_AS_STORED"))},
			cacheControl: publicImageCacheControl,
			cached:       1,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := "http://" + unusedAddress(t)
			if tc.processor != nil {
				url = tc.processor.start(t)
			}
			logs := &syncBuffer{}
			h, _ := newProcessingHandler(url, logs)
			if tc.timeout != 0 {
				h.processorTimeout = tc.timeout
			}
			rec := serveProcessedKey(t.Context(), h, "?w=16", "image/jpeg", nil)
			if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), testJPEG()) || rec.Header().Get("Content-Type") != "image/jpeg" {
				t.Fatalf("status = %d, Content-Type = %q, %d bytes, want the original", rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
			}
			if got := rec.Header().Get("Cache-Control"); got != tc.cacheControl {
				t.Errorf("Cache-Control = %q, want %q", got, tc.cacheControl)
			}
			if got := cachedEntries(h); got != tc.cached {
				t.Errorf("cached entries = %d, want %d", got, tc.cached)
			}
			if len(h.conversions) != 0 {
				t.Error("the conversion slot was not given back")
			}
			got := logs.String()
			if tc.log == "" && got != "" || !strings.Contains(got, tc.log) {
				t.Errorf("logs = %q, want %q", got, tc.log)
			}
		})
	}
}

// unusedAddress is a loopback address nothing listens on any more.
func unusedAddress(t *testing.T) string {
	t.Helper()
	server := httptest.NewServer(http.NotFoundHandler())
	defer server.Close()
	return server.Listener.Addr().String()
}

// A reader who hangs up takes the conversion with them, and is no failure of
// the server.
func TestProcessorStopsConvertingForAReaderWhoHungUp(t *testing.T) {
	converting, stopped := make(chan struct{}), make(chan struct{})
	processor := &stubProcessor{convert: func(ctx context.Context, _ *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		close(converting)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}}
	logs := &syncBuffer{}
	h, _ := newProcessingHandler(processor.start(t), logs)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go func() {
		<-converting
		cancel()
	}()

	rec := serveProcessedKey(ctx, h, "", "image/jpeg", nil)
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Cache-Control") != noStore {
		t.Fatalf("status = %d, Cache-Control = %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	select {
	case <-stopped:
	case <-time.After(10 * time.Second):
		t.Fatal("the service went on converting")
	}
	if got := cachedEntries(h); got != 0 {
		t.Fatalf("cached entries = %d, want 0", got)
	}
	if got := logs.String(); got != "" {
		t.Fatalf("a reader who hung up was logged:\n%s", got)
	}
}

// The slots bound the originals in memory, so a request that gets none in
// time is refused with its original unread.
func TestProcessorRequestWithoutASlotIsRefused(t *testing.T) {
	processor := &stubProcessor{}
	h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
	h.processorTimeout = 50 * time.Millisecond
	h.conversions <- struct{}{}

	rec := serveProcessedKey(t.Context(), h, "", "image/jpeg", nil)
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Cache-Control") != noStore {
		t.Fatalf("status = %d, Cache-Control = %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	if store.getCount() != 0 || len(processor.received()) != 0 || cachedEntries(h) != 0 {
		t.Fatalf("originals read = %d, requests = %d, cached = %d, want none", store.getCount(), len(processor.received()), cachedEntries(h))
	}
}

func TestProcessorIsNotAskedWithoutAnOriginal(t *testing.T) {
	for _, tc := range []struct {
		name   string
		store  ObjectStore
		status int
		log    string
	}{
		{"missing", failingStore{err: ErrObjectNotFound}, http.StatusNotFound, ""},
		{"no store configured", failingStore{err: storage.ErrNotConfigured}, http.StatusServiceUnavailable, "level=WARN"},
		{"unreadable", failingStore{err: errors.New("AccessDenied")}, http.StatusInternalServerError, "level=ERROR"},
		{"cut off", streamStore{data: testJPEG(), err: errors.New("connection reset by peer")}, http.StatusInternalServerError, "level=ERROR"},
		{"stalled", stallingStore{head: make([]byte, 16)}, http.StatusInternalServerError, "level=ERROR"},
		{
			"past the size limit",
			&countingStore{objects: map[string]storedObject{processedKey: {data: make([]byte, maxOriginalBytes+1), contentType: "image/jpeg"}}},
			http.StatusInternalServerError,
			"level=ERROR",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor, logs := &stubProcessor{}, &syncBuffer{}
			h, _ := newProcessingHandler(processor.start(t), logs)
			h.public.Objects = tc.store
			h.processorTimeout = 500 * time.Millisecond

			rec := serveProcessedKey(t.Context(), h, "", "image/jpeg", nil)
			if rec.Code != tc.status || rec.Header().Get("Cache-Control") != noStore {
				t.Fatalf("status = %d, Cache-Control = %q, want %d and no-store", rec.Code, rec.Header().Get("Cache-Control"), tc.status)
			}
			if len(processor.received()) != 0 || cachedEntries(h) != 0 {
				t.Fatalf("requests = %d, cached = %d, want none", len(processor.received()), cachedEntries(h))
			}
			if got := logs.String(); tc.log == "" && got != "" || !strings.Contains(got, tc.log) {
				t.Fatalf("logs = %q, want %q", got, tc.log)
			}
		})
	}
}
