package imageserver

import (
	"context"
	"errors"
	"net/http"
	"runtime"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/imagecachekey"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/tracing"
)

const (
	imageCacheHeader       = "X-Publira-Image-Cache"
	imageEncryptionHeader  = "X-Publira-Image-Encryption"
	imageContentTypeHeader = "X-Publira-Image-Content-Type"
	imageKeyIDHeader       = "X-Publira-Image-Key-Id"
	// maxConvertedBytes bounds a rendition, so that it cannot grow past what we
	// are willing to buffer.
	maxConvertedBytes = 20 << 20
	// maxResizeDimension is the largest w or h a request may ask for, and the
	// largest side WebP can encode. Every resize is a scale-down
	// (conversionRequest), so it never grows past the original's own size; the
	// bound only refuses, before the original is read, a size no conversion
	// could answer.
	maxResizeDimension = 16383
	resizeFitScaleDown = "scale-down"
)

// ServiceName is the service.name the image routes report their spans under.
// They share a listener with the public API, whose spans carry that API's own
// name, so a trace UI still tells an image delivery from an RPC.
const ServiceName = "publira-image-server"

// Server is the image delivery HTTP handler.
type Server struct {
	mux http.Handler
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

// serveConverted is [Handler.serveRendition] for an image that is delivered whole
// to every client, which every image but the page of an episode is.
func (h *Handler) serveConverted(w http.ResponseWriter, r *http.Request, adminHost bool, image storedImage, cacheControl string, cipher *imageCipher) {
	h.serveRendition(w, r, adminHost, image, cacheControl, cipher, false)
}

// serveRendition answers asked with the rendition it asks for of image: that of its
// master for a client that shows HDR, and an SDR one for every other.
//
// With puzzle, the rendition is cut into tiles, and a failure to do so is one to
// answer the request. An image no atlas is made of, whatever is asked for, is
// answered as without puzzle, which is encrypted for the same clients.
func (h *Handler) serveRendition(w http.ResponseWriter, asked *http.Request, adminHost bool, image storedImage, cacheControl string, cipher *imageCipher, puzzle bool) {
	r, err := h.restate(asked, image.ContentType, puzzle)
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
	if master, ok := h.masterRenditionFor(asked, image, puzzle); ok {
		key := master.cacheKey(storeVersion)
		// Behind the tenant of the rendition, whose erasure finds it there: the key
		// of a master is under another prefix.
		entryKey := imagecachekey.Entry(image.ObjectKey, key)
		if entry, ok := h.cache.Get(r.Context(), entryKey); ok {
			h.writeConvertedImage(w, entry, cacheControl, "hit", cipher, key)
			return
		}
		entry, err := h.convertMaster(ctx, r, objects, master, key, entryKey)
		if err == nil {
			h.writeConvertedImage(w, entry, cacheControl, "miss", cipher, key)
			return
		}
		cacheControl = h.sdrCacheControl(r, err, master.objectKey, cacheControl)
	}

	if puzzle {
		if h.servePuzzle(ctx, w, asked, r, objects, storeVersion, image, cacheControl, cipher) == nil {
			return
		}
		// The sizes it asks for were read above.
		if r, err = h.restate(asked, image.ContentType, false); err != nil {
			return
		}
	}
	_ = h.serveFormats(ctx, w, r, objects, storeVersion, image, cacheControl, cipher)
}

// serveFormats answers r, which restate made, in the first of the formats it names
// that is made of image. When none is, which only a puzzle ends in, it writes
// nothing and answers the refusal of the last.
func (h *Handler) serveFormats(ctx context.Context, w http.ResponseWriter, r *http.Request, objects ObjectStore, storeVersion string, image storedImage, cacheControl string, cipher *imageCipher) error {
	var refusal error
	// Each format is delivered and cached under a key of its own, which is also
	// what encrypts it, so one key never stands for the bytes of two.
	for ; r != nil; r = nextFormat(r) {
		key := cacheKey(h.renditions(), storeVersion, image.ObjectKey, r)
		entryKey := imagecachekey.Entry(image.ObjectKey, key)
		if entry, ok := h.cache.Get(r.Context(), entryKey); ok {
			h.writeConvertedImage(w, entry, cacheControl, "hit", cipher, key)
			return nil
		}
		refusal = h.serveMiss(ctx, w, r, objects, image.ObjectKey, image.ContentType, cacheControl, cipher, key, entryKey)
		if refusal == nil {
			return nil
		}
	}
	return refusal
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

// writeConvertedImage delivers entry together with the puzzle of an atlas, both of
// them encrypted when there is a cipher.
func (h *Handler) writeConvertedImage(w http.ResponseWriter, entry CacheEntry, cacheControl, cacheStatus string, cipher *imageCipher, keyID string) {
	if cipher == nil || len(entry.Data) == 0 {
		setPuzzle(w, entry.Puzzle)
		writeImage(w, entry.ContentType, cacheControl, cacheStatus, http.StatusOK, entry.Data)
		return
	}

	encrypted, err := cipher.encryptImage(entry.Data, keyID)
	puzzle := entry.Puzzle
	if err == nil && puzzle != "" {
		puzzle, err = cipher.encryptPuzzle(puzzle, keyID)
	}
	if err != nil {
		h.logger.Error("failed to encrypt converted image", "error", err)
		writeImage(w, "text/plain; charset=utf-8", "", cacheStatus, http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}
	w.Header().Set(imageEncryptionHeader, cipher.algorithm())
	w.Header().Set(imageContentTypeHeader, entry.ContentType)
	w.Header().Set(imageKeyIDHeader, keyID)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	setPuzzle(w, puzzle)
	writeImage(w, "application/octet-stream", cacheControl, cacheStatus, http.StatusOK, encrypted)
}

func setPuzzle(w http.ResponseWriter, puzzle string) {
	if puzzle != "" {
		w.Header().Set(imagePuzzleHeader, puzzle)
	}
}

// newConversionSlots bounds how many images this process scales at once. Each
// takes one CPU, so one slot per available CPU keeps every CPU busy; a request
// beyond them waits for a slot rather than adding the memory of another decoded
// image while adding no throughput.
func newConversionSlots() chan struct{} {
	return make(chan struct{}, runtime.GOMAXPROCS(0))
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
