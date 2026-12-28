package imageserver

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"runtime"
	"strconv"
	"strings"
	"time"

	"manael.org/x/manael/v3"

	"github.com/publira/publira/server/internal/imagecachekey"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/tracing"
)

const (
	originPathPrefix        = "/objects/"
	originSitePublic        = "public"
	originSiteAdmin         = "admin"
	originContentTypeHeader = "X-Publira-Origin-Content-Type"
	imageCacheHeader        = "X-Publira-Image-Cache"
	imageEncryptionHeader   = "X-Publira-Image-Encryption"
	imageContentTypeHeader  = "X-Publira-Image-Content-Type"
	imageKeyIDHeader        = "X-Publira-Image-Key-Id"
	originReadHeaderTimeout = 5 * time.Second
	originShutdownTimeout   = 5 * time.Second
	// defaultMaxConvertedBytes matches Manael's default upstream limit so a
	// converted payload cannot grow past what we are willing to buffer.
	defaultMaxConvertedBytes = 20 << 20
	// maxResizeDimension is the largest w or h a request may ask for, and the
	// largest side WebP can encode. Every resize is a scale-down
	// (conversionRequest), so it never grows past the original's own size; the
	// bound only refuses, before the original is read, a size no conversion
	// could answer.
	maxResizeDimension = 16383
	resizeFitScaleDown = "scale-down"
)

var errConvertedTooLarge = errors.New("converted image exceeds size limit")

// ServiceName is the service.name the image routes report their spans under.
// They share a listener with the public API, whose spans carry that API's own
// name, so a trace UI still tells an image delivery from an RPC.
const ServiceName = "publira-image-server"

// Server is the image delivery HTTP handler. Close shuts down the loopback
// origin that Manael fetches original objects from, which a server that
// converts through the image processing service does not have.
type Server struct {
	mux    http.Handler
	origin *http.Server
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mux.ServeHTTP(w, r)
}

// Register mounts the image routes on mux. Everything under /images is
// answered here, so the one entry is the prefix; the handler's own mux then
// matches the exact route, and the span each request opens is named after
// that route once it has been matched.
func (s *Server) Register(mux *http.ServeMux) {
	mux.Handle("GET /images/", tracing.HTTPMiddleware(ServiceName, s))
}

// Close stops the loopback origin used as Manael's upstream.
func (s *Server) Close() error {
	if s == nil || s.origin == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), originShutdownTimeout)
	defer cancel()
	return s.origin.Shutdown(ctx)
}

func startOriginAndProxy(h *Handler) (*http.Server, http.Handler, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, nil, err
	}
	originMux := http.NewServeMux()
	originMux.HandleFunc("GET /objects/{site}/{key...}", h.serveOrigin)
	origin := &http.Server{
		Handler:           originMux,
		ReadHeaderTimeout: originReadHeaderTimeout,
	}
	go func() {
		if err := origin.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			h.logger.Error("image origin failed", "error", err)
		}
	}()

	upstream, err := url.Parse("http://" + ln.Addr().String())
	if err != nil {
		_ = origin.Close()
		return nil, nil, err
	}
	proxy := manael.NewServeProxy(
		upstream,
		manael.WithAVIFEnabled(true),
		manael.WithResizeEnabled(true),
		manael.WithMaxResizeWidth(maxResizeDimension),
		manael.WithMaxResizeHeight(maxResizeDimension),
		manael.WithLogger(h.logger),
	)
	return origin, proxy, nil
}

// serveOrigin answers Manael's fetch of an original. Manael reaches it over a
// request of its own, so the site the image is for travels in the path, and
// the object is read from that site's store.
func (h *Handler) serveOrigin(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if strings.TrimSpace(key) == "" {
		http.NotFound(w, r)
		return
	}
	var objects ObjectStore
	switch r.PathValue("site") {
	case originSitePublic:
		objects = h.public.Objects
	case originSiteAdmin:
		objects = h.admin.Objects
	}
	if objects == nil {
		http.NotFound(w, r)
		return
	}
	obj, err := objects.GetObject(r.Context(), key)
	if err != nil {
		if errors.Is(err, ErrObjectNotFound) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		if errors.Is(err, storage.ErrNotConfigured) {
			h.logger.Warn("origin has no object store to load from", "error", err, "object_key", key)
			http.Error(w, "object storage is not configured", http.StatusServiceUnavailable)
			return
		}
		h.logRequestError(r.Context(), "origin failed to load object", err, "object_key", key)
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer obj.Body.Close() //nolint:errcheck

	contentType := strings.TrimSpace(r.Header.Get(originContentTypeHeader))
	if contentType == "" {
		contentType = strings.TrimSpace(obj.ContentType)
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	if obj.ContentLength > 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(obj.ContentLength, 10))
	}
	// Only a failure to read the object is the server's. A write that fails is
	// Manael hanging up, and the copy can report it before the request's
	// context is canceled, since only the connection's background read
	// notices the peer has gone.
	body := &readErrRecorder{r: obj.Body}
	if _, err := io.Copy(w, body); err != nil && body.err != nil {
		h.logRequestError(r.Context(), "origin failed to stream object", err, "object_key", key)
	}
}

// readErrRecorder keeps the error its reader returned. A copy to a TCP
// connection reports a failed read and a failed write in the same `readfrom`
// error, so the error alone does not say which side failed.
type readErrRecorder struct {
	r   io.Reader
	err error
}

func (rec *readErrRecorder) Read(p []byte) (int, error) {
	n, err := rec.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		rec.err = err
	}
	return n, err
}

// resolveStoreVersion names the object store configuration a cached rendition
// of objectKey is keyed under. A false return means the response has already
// been written: there is no store to serve from, or it could not be resolved.
func (h *Handler) resolveStoreVersion(w http.ResponseWriter, r *http.Request, objects ObjectStore, objectKey string) (string, bool) {
	versioned, ok := objects.(VersionedStore)
	if !ok {
		return "", true
	}
	version, err := versioned.Version(r.Context())
	if errors.Is(err, storage.ErrNotConfigured) {
		h.logger.Warn("no object store to serve from", "error", err, "object_key", objectKey)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusServiceUnavailable, []byte("object storage is not configured\n"))
		return "", false
	}
	if err != nil {
		h.logRequestError(r.Context(), "failed to resolve the object store", err, "object_key", objectKey)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusInternalServerError, []byte("internal server error\n"))
		return "", false
	}
	return version, true
}

// serveConverted answers r with the rendition it asks for of image: that of its
// master for a client that shows HDR, and an SDR one for every other.
func (h *Handler) serveConverted(w http.ResponseWriter, r *http.Request, adminHost bool, image storedImage, cacheControl string, cipher *imageCipher) {
	asked := r
	r, err := conversionRequest(r, image.ContentType)
	if err != nil {
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusBadRequest, []byte(err.Error()+"\n"))
		return
	}
	objects := h.site(adminHost).Objects
	storeVersion, ok := h.resolveStoreVersion(w, r, objects, image.ObjectKey)
	if !ok {
		return
	}

	ctx := r.Context()
	if h.processor != nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, h.processorTimeout)
		defer cancel()
	}
	if master, ok := h.masterRenditionFor(asked, image); ok {
		key := master.cacheKey(storeVersion)
		// Behind the tenant of the rendition, whose erasure finds it there: the key
		// of a master is under another prefix.
		entryKey := imagecachekey.Entry(image.ObjectKey, key)
		if entry, ok := h.cache.Get(r.Context(), entryKey); ok {
			h.writeConvertedImage(w, entry.ContentType, cacheControl, "hit", http.StatusOK, entry.Data, cipher, key)
			return
		}
		entry, err := h.convertMaster(ctx, r, objects, master, entryKey)
		if err == nil {
			h.writeConvertedImage(w, entry.ContentType, cacheControl, "miss", http.StatusOK, entry.Data, cipher, key)
			return
		}
		cacheControl = h.sdrCacheControl(r, err, master.objectKey, cacheControl)
	}

	key := cacheKey(h.renditions(), storeVersion, image.ObjectKey, r)
	entryKey := imagecachekey.Entry(image.ObjectKey, key)
	if entry, ok := h.cache.Get(r.Context(), entryKey); ok {
		h.writeConvertedImage(w, entry.ContentType, cacheControl, "hit", http.StatusOK, entry.Data, cipher, key)
		return
	}
	if h.processor != nil {
		h.serveProcessed(ctx, w, r, objects, image.ObjectKey, image.ContentType, cacheControl, cipher, key, entryKey)
		return
	}

	limit := h.maxConverted
	if limit <= 0 {
		limit = defaultMaxConvertedBytes
	}
	rec := newLimitedRecorder(limit)
	if !h.convert(rec, rewriteOriginRequest(r, adminHost, image.ObjectKey, image.ContentType)) {
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusServiceUnavailable, []byte("request canceled\n"))
		return
	}
	if rec.overflow {
		h.logger.Error("converted image exceeds size limit", "object_key", image.ObjectKey, "limit", limit)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}

	body := rec.buf.Bytes()
	if rec.code == http.StatusOK && len(body) > 0 {
		contentType := strings.TrimSpace(rec.header.Get("Content-Type"))
		if contentType == "" {
			contentType = image.ContentType
		}
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		h.cache.Set(r.Context(), entryKey, CacheEntry{ContentType: contentType, Data: append([]byte(nil), body...)})
	}

	for name, values := range rec.header {
		if strings.EqualFold(name, "Content-Length") {
			continue
		}
		for _, value := range values {
			w.Header().Add(name, value)
		}
	}
	contentType := strings.TrimSpace(rec.header.Get("Content-Type"))
	if contentType == "" {
		contentType = image.ContentType
	}
	h.writeConvertedImage(w, contentType, cacheControl, "miss", rec.code, body, cipher, key)
}

// convert hands r to Manael once a conversion slot is free. It reports false,
// having converted nothing, when r is canceled while it waits.
func (h *Handler) convert(rec *limitedRecorder, r *http.Request) bool {
	if !h.takeConversionSlot(r.Context()) {
		return false
	}
	defer h.freeConversionSlot()
	h.proxy.ServeHTTP(rec, r)
	return true
}

// takeConversionSlot waits for a conversion slot, and reports false when ctx
// is over before one is free.
func (h *Handler) takeConversionSlot(ctx context.Context) bool {
	select {
	case h.conversions <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (h *Handler) freeConversionSlot() { <-h.conversions }

func (h *Handler) writeConvertedImage(w http.ResponseWriter, contentType, cacheControl, cacheStatus string, status int, body []byte, cipher *imageCipher, keyID string) {
	if cipher == nil || status < http.StatusOK || status >= http.StatusMultipleChoices || len(body) == 0 {
		writeImage(w, contentType, cacheControl, cacheStatus, status, body)
		return
	}

	encrypted, err := cipher.xor(body, keyID)
	if err != nil {
		h.logger.Error("failed to encrypt converted image", "error", err)
		writeImage(w, "text/plain; charset=utf-8", "", cacheStatus, http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}
	w.Header().Set(imageEncryptionHeader, imageEncryptionAlgorithm)
	w.Header().Set(imageContentTypeHeader, contentType)
	w.Header().Set(imageKeyIDHeader, keyID)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	writeImage(w, "application/octet-stream", cacheControl, cacheStatus, status, encrypted)
}

// newConversionSlots bounds how many conversions run at once. bimg runs
// libvips on one thread per conversion unless VIPS_CONCURRENCY says
// otherwise, so one slot per available CPU keeps every CPU busy; a request
// beyond them waits for a slot rather than adding the memory of another
// decoded image while adding no throughput.
func newConversionSlots() chan struct{} {
	return make(chan struct{}, runtime.GOMAXPROCS(0))
}

func rewriteOriginRequest(r *http.Request, adminHost bool, objectKey, contentType string) *http.Request {
	site := originSitePublic
	if adminHost {
		site = originSiteAdmin
	}
	u := *r.URL
	u.Scheme = ""
	u.Host = ""
	u.Path = originPathPrefix + site + "/" + strings.TrimPrefix(objectKey, "/")
	u.RawPath = ""
	out := r.Clone(r.Context())
	out.URL = &u
	out.RequestURI = ""
	out.Header.Del(originContentTypeHeader)
	if contentType != "" {
		out.Header.Set(originContentTypeHeader, contentType)
	}
	return out
}

type limitedRecorder struct {
	header   http.Header
	code     int
	buf      bytes.Buffer
	limit    int
	overflow bool
}

func newLimitedRecorder(limit int) *limitedRecorder {
	return &limitedRecorder{
		header: make(http.Header),
		code:   http.StatusOK,
		limit:  limit,
	}
}

func (r *limitedRecorder) Header() http.Header { return r.header }

func (r *limitedRecorder) WriteHeader(code int) {
	if code != 0 {
		r.code = code
	}
}

func (r *limitedRecorder) Write(p []byte) (int, error) {
	if r.overflow {
		return 0, errConvertedTooLarge
	}
	if r.limit > 0 && r.buf.Len()+len(p) > r.limit {
		r.overflow = true
		r.buf.Reset()
		return 0, errConvertedTooLarge
	}
	return r.buf.Write(p)
}

func writeImage(w http.ResponseWriter, contentType, cacheControl, cacheStatus string, status int, body []byte) {
	if status == 0 {
		status = http.StatusOK
	}
	if status >= 200 && status < 300 {
		if contentType != "" {
			w.Header().Set("Content-Type", contentType)
		}
		if cacheControl != "" {
			w.Header().Set("Cache-Control", cacheControl)
		}
		setVary(w, cacheControl)
	} else {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.Header().Set(imageCacheHeader, cacheStatus)
	if len(body) > 0 {
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	}
	w.WriteHeader(status)
	if len(body) > 0 {
		_, _ = w.Write(body)
	}
}

func setVary(w http.ResponseWriter, cacheControl string) {
	vary := w.Header().Get("Vary")
	parts := make([]string, 0, 3)
	seen := map[string]struct{}{}
	for _, part := range strings.Split(vary, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		lower := strings.ToLower(part)
		if _, ok := seen[lower]; ok {
			continue
		}
		seen[lower] = struct{}{}
		parts = append(parts, part)
	}
	if _, ok := seen["accept"]; !ok {
		parts = append(parts, "Accept")
	}
	if strings.HasPrefix(cacheControl, "private") {
		if _, ok := seen["authorization"]; !ok {
			parts = append(parts, "Authorization")
		}
	}
	w.Header().Set("Vary", strings.Join(parts, ", "))
}
