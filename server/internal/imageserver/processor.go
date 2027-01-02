package imageserver

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/storage"
)

const (
	// processorRenditions names what the image processing service makes, in the
	// cache key. Changing what it makes of the same request changes this name
	// too, so a cache still holding the old renditions is not answered from. It
	// is one past the name in the newest release, however many changes follow it.
	processorRenditions = "image-processor/v2"
	// processorPreviewRendition is the same name for the preview of a page.
	processorPreviewRendition = "image-processor/episode-preview/v1"
	// maxProcessorRequests bounds the originals and renditions held for the
	// service at once. Two servers at the bound still fit the smallest
	// service, which holds one request converting and 32 waiting. The pages of
	// an upload are sent beside these, and wait for a place when it has none.
	maxProcessorRequests = 16
	// maxOriginalBytes is the largest original the service takes, and the
	// largest an upload stores.
	maxOriginalBytes = imageproc.MaxUploadBytes
	noStore          = "no-store"
)

var errOriginalTooLarge = errors.New("original image exceeds size limit")

// renditions names the converter in the cache key; see [cacheKey].
func (h *Handler) renditions() string {
	if h.processor == nil {
		return scaledRenditions
	}
	return processorRenditions
}

// serveMiss answers a cache miss, through the image processing service when
// there is one. r is the request restate made, and ctx bounds how long it may
// take.
//
// A reader gets the original as it is stored when nothing is made of it, since a
// page in a heavier format is still a page. When the service made nothing, what
// the failure is decides how long that answer lives:
//
//   - An animation, and an image that is only to be scaled down and that
//     nothing smaller can stand in for, are delivered as they are stored by
//     design, and are cached like an original nobody asked to convert.
//   - An image the service refuses is refused again next time, so the answer
//     keeps the route's Cache-Control. It stays out of the conversion cache,
//     where a service that has learned to convert it would not replace it.
//   - A service that is unreachable, overloaded, or too slow may convert the
//     next request, so nothing keeps this answer.
//
// It writes nothing and answers the refusal when the service does not make the
// first format r names of this original, and r names another: see [nextFormat]. So
// it does of a puzzle the service refuses, which it may make in another request,
// unless the original is an animation. A puzzle that fails for any other reason is
// answered 503, since the original is the page whole.
func (h *Handler) serveMiss(ctx context.Context, w http.ResponseWriter, r *http.Request, objects ObjectStore, objectKey, contentType, cacheControl string, cipher *imageCipher, key, entryKey string) error {
	if !h.takeConversionSlot(ctx) {
		// The original is not read without a slot, which is what bounds the
		// originals in memory, so there is none to answer with.
		if r.Context().Err() == nil {
			h.logger.ErrorContext(ctx, "no conversion slot was free in time", "object_key", objectKey)
		}
		writeConversionError(w, http.StatusServiceUnavailable, "image conversion is unavailable")
		return nil
	}
	entry, status, cacheControl, refusal := func() (CacheEntry, int, string, error) {
		defer h.freeConversionSlot()
		return h.render(ctx, r, objects, objectKey, contentType, cacheControl, key, entryKey)
	}()
	switch {
	case refusal != nil:
		return refusal
	case status == http.StatusOK:
		h.writeConvertedImage(w, entry, cacheControl, "miss", cipher, key)
	default:
		writeConversionError(w, status, string(entry.Data))
	}
	return nil
}

// render reads the original and has it converted. It answers what to deliver
// and the Cache-Control to deliver it with, or a status other than 200 and its
// message, and caches what may be answered again. With a refusal there is neither,
// and r is to be answered by another request.
func (h *Handler) render(ctx context.Context, r *http.Request, objects ObjectStore, objectKey, contentType, cacheControl, key, entryKey string) (entry CacheEntry, status int, control string, refusal error) {
	original, err := loadOriginal(ctx, objects, objectKey, contentType)
	if err != nil {
		status, message := h.originalFailure(ctx, r, err, objectKey)
		return CacheEntry{Data: []byte(message)}, status, "", nil
	}

	if h.processor == nil {
		entry := h.scale(ctx, r, original, objectKey)
		h.cacheRendition(r.Context(), entryKey, entry)
		return entry, http.StatusOK, cacheControl, nil
	}
	request, ok := processorRequest(r, original)
	if !ok {
		h.cacheRendition(r.Context(), entryKey, original)
		return original, http.StatusOK, cacheControl, nil
	}
	puzzle := statesPuzzle(r)
	if puzzle {
		request.PuzzleSeed = puzzleSeed(objectKey, key)
	}
	rendition, err := h.processor.Convert(ctx, request)
	switch {
	case err == nil:
		entry := entryOf(rendition)
		h.cacheRendition(r.Context(), entryKey, entry)
		return entry, http.StatusOK, cacheControl, nil
	case r.Context().Err() != nil:
		return CacheEntry{Data: []byte("request canceled")}, http.StatusServiceUnavailable, "", nil
	case puzzle && errors.Is(err, imageproc.ErrDeliverAsStored):
		return CacheEntry{}, 0, "", err
	case errors.Is(err, imageprocessor.ErrAnimated), errors.Is(err, imageproc.ErrDeliverAsStored):
		h.cacheRendition(r.Context(), entryKey, original)
		return original, http.StatusOK, cacheControl, nil
	case errors.Is(err, imageprocessor.ErrUnsupportedConversion) && nextFormat(r) != nil:
		return CacheEntry{}, 0, "", err
	case errors.Is(err, imageprocessor.ErrRefused):
		h.logger.ErrorContext(ctx, "the image processing service refused an image", "error", err, "object_key", objectKey, "puzzle", puzzle)
		if puzzle {
			return CacheEntry{}, 0, "", err
		}
		return original, http.StatusOK, cacheControl, nil
	default:
		h.logger.ErrorContext(ctx, "failed to convert through the image processing service", "error", err, "object_key", objectKey)
		if puzzle {
			return CacheEntry{Data: []byte("image conversion is unavailable")}, http.StatusServiceUnavailable, "", nil
		}
		return original, http.StatusOK, noStore, nil
	}
}

// originalFailure logs err, which loadOriginal answered for r, and names the
// status and the message to answer it with.
func (h *Handler) originalFailure(ctx context.Context, r *http.Request, err error, objectKey string) (status int, message string) {
	switch {
	// Only the end of the request cancels ctx; running out of time does not.
	case r.Context().Err() != nil, errors.Is(err, context.Canceled):
		return http.StatusServiceUnavailable, "request canceled"
	case errors.Is(err, ErrObjectNotFound):
		return http.StatusNotFound, "image not found"
	case errors.Is(err, storage.ErrNotConfigured):
		h.logger.WarnContext(ctx, "no object store to load an original from", "error", err, "object_key", objectKey)
		return http.StatusServiceUnavailable, "object storage is not configured"
	default:
		h.logger.ErrorContext(ctx, "failed to load an original", "error", err, "object_key", objectKey)
		return http.StatusInternalServerError, "internal server error"
	}
}

// serveProcessedPreview answers a cache miss with the preview the image
// processing service renders of the page under objectKey.
//
// Unlike [Handler.serveMiss] it never falls back to the page as it is
// stored: the route checks no right to the body, so that would hand the page
// itself to a reader who may not open it. A failure is an error, and nothing
// keeps it.
func (h *Handler) serveProcessedPreview(w http.ResponseWriter, r *http.Request, objects ObjectStore, objectKey, entryKey, cacheControl string) {
	ctx, cancel := context.WithTimeout(r.Context(), h.processorTimeout)
	defer cancel()

	if !h.takeConversionSlot(ctx) {
		if r.Context().Err() == nil {
			h.logger.ErrorContext(ctx, "no conversion slot was free in time", "object_key", objectKey)
		}
		writeConversionError(w, http.StatusServiceUnavailable, "image conversion is unavailable")
		return
	}
	preview, status, message := func() (imageprocessor.Rendition, int, string) {
		defer h.freeConversionSlot()
		return h.processPreview(ctx, r, objects, objectKey)
	}()
	if status != http.StatusOK {
		writeConversionError(w, status, message)
		return
	}
	h.cache.Set(r.Context(), entryKey, CacheEntry{ContentType: preview.ContentType, Data: preview.Data})
	writeImage(w, preview.ContentType, cacheControl, "miss", http.StatusOK, preview.Data)
}

// processPreview reads the page and has its preview rendered. It answers the
// preview, or a status other than 200 and its message.
func (h *Handler) processPreview(ctx context.Context, r *http.Request, objects ObjectStore, objectKey string) (imageprocessor.Rendition, int, string) {
	page, err := loadOriginal(ctx, objects, objectKey, "")
	if err != nil {
		status, message := h.originalFailure(ctx, r, err, objectKey)
		return imageprocessor.Rendition{}, status, message
	}
	preview, err := h.processor.RenderEpisodePreview(ctx, page.Data)
	switch {
	case err == nil:
		return preview, http.StatusOK, ""
	case r.Context().Err() != nil:
		return imageprocessor.Rendition{}, http.StatusServiceUnavailable, "request canceled"
	case errors.Is(err, imageprocessor.ErrRefused), errors.Is(err, imageprocessor.ErrAnimated):
		h.logger.ErrorContext(ctx, "the image processing service refused an image", "error", err, "object_key", objectKey)
		return imageprocessor.Rendition{}, http.StatusInternalServerError, "internal server error"
	default:
		h.logger.ErrorContext(ctx, "failed to render an episode preview through the image processing service", "error", err, "object_key", objectKey)
		return imageprocessor.Rendition{}, http.StatusServiceUnavailable, "image conversion is unavailable"
	}
}

func entryOf(rendition imageprocessor.Rendition) CacheEntry {
	return CacheEntry{
		ContentType: rendition.ContentType,
		Data:        rendition.Data,
		Puzzle:      puzzleHeader(rendition.Puzzle),
	}
}

// cacheRendition keeps what may be answered again, which an empty object is
// not: it is an upload that went wrong.
func (h *Handler) cacheRendition(ctx context.Context, entryKey string, entry CacheEntry) {
	if len(entry.Data) > 0 {
		h.cache.Set(ctx, entryKey, entry)
	}
}

// loadOriginal reads an object whole. contentType is the type the database
// names, which the object store's stands in for when it is empty.
func loadOriginal(ctx context.Context, objects ObjectStore, objectKey, contentType string) (CacheEntry, error) {
	obj, err := objects.GetObject(ctx, objectKey)
	if err != nil {
		return CacheEntry{}, err
	}
	defer obj.Body.Close() //nolint:errcheck
	if obj.ContentLength > maxOriginalBytes {
		return CacheEntry{}, errOriginalTooLarge
	}
	var data bytes.Buffer
	if obj.ContentLength > 0 {
		data.Grow(int(obj.ContentLength) + bytes.MinRead)
	}
	if _, err := data.ReadFrom(io.LimitReader(obj.Body, maxOriginalBytes+1)); err != nil {
		return CacheEntry{}, err
	}
	if data.Len() > maxOriginalBytes {
		return CacheEntry{}, errOriginalTooLarge
	}
	for _, candidate := range []string{contentType, obj.ContentType, "application/octet-stream"} {
		if contentType = strings.TrimSpace(candidate); contentType != "" {
			break
		}
	}
	return CacheEntry{ContentType: contentType, Data: data.Bytes()}, nil
}

// processorRequest reads the conversion r asks for of original, and reports
// false when it asks for none, which only the type of original decides where r
// was restated without it.
func processorRequest(r *http.Request, original CacheEntry) (imageprocessor.Request, bool) {
	q := r.URL.Query()
	width, height := restatedInt(q, "w"), restatedInt(q, "h")
	formats := candidateFormats(r.Header.Get("Accept"), original.ContentType, statesPuzzle(r) || width > 0 || height > 0)
	if len(formats) == 0 {
		return imageprocessor.Request{}, false
	}
	format, name := imageprocessor.FormatJPEGOrPNG, "jpeg"
	switch formats[0] {
	case formatAVIF:
		format, name = imageprocessor.FormatAVIF, "avif"
	case formatWebP:
		format, name = imageprocessor.FormatWebP, "webp"
	}
	return imageprocessor.Request{
		Original:    original.Data,
		ContentType: original.ContentType,
		Format:      format,
		Width:       width,
		Height:      height,
		Quality:     restatedQuality(q.Get("q"), name),
	}, true
}

// restatedInt reads a dimension conversionRequest wrote, zero when it wrote
// none.
func restatedInt(q url.Values, name string) int {
	n, _ := strconv.Atoi(q.Get(name))
	return n
}

// restatedQuality reads the quality qualityFor stated for format, zero when it
// stated none.
func restatedQuality(pairs, format string) int {
	for pair := range strings.SplitSeq(pairs, ",") {
		if name, raw, _ := strings.Cut(pair, ":"); name == format {
			n, _ := strconv.Atoi(raw)
			return n
		}
	}
	return 0
}

func writeConversionError(w http.ResponseWriter, status int, message string) {
	writeImage(w, "text/plain; charset=utf-8", "", "miss", status, []byte(message+"\n"))
}
