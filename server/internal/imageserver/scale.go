package imageserver

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/publira/publira/server/internal/imageproc"
)

// scaledRenditions is what [processorRenditions] is, for the images this process
// scales itself.
const scaledRenditions = "scale-down/v2"

// restate restates r as the conversion that is made of an original of
// contentType; see [conversionRequest] and [scaleRequest]. Only the image
// processing service makes a puzzle.
func (h *Handler) restate(r *http.Request, contentType string, puzzle bool) (*http.Request, error) {
	if h.processor == nil {
		return scaleRequest(r, contentType)
	}
	return conversionRequest(r, contentType, puzzle)
}

// scaleRequest is [conversionRequest] for a server without the image processing
// service. What it delivers does not depend on Accept, so the request names
// none: JPEG and PNG are what every client shows.
func scaleRequest(r *http.Request, contentType string) (*http.Request, error) {
	q := r.URL.Query()
	width, height, err := resizeDimensions(q)
	if err != nil {
		return nil, err
	}
	out := url.Values{}
	if (width > 0 || height > 0) && scalable(contentType) {
		setBox(out, width, height)
		format := formatJPEG
		if contentType == formatPNG || contentType == formatGIF {
			format = formatPNG
		}
		if quality := qualityFor(q["q"], []string{format}); quality != "" {
			out.Set("q", quality)
		}
	}
	return restated(r, out, nil), nil
}

// scalable reports whether an original of contentType may be scaled by this
// process. The type is empty when only the object store knows it.
func scalable(contentType string) bool {
	switch contentType {
	case "", formatJPEG, formatPNG, formatGIF, formatWebP:
		return true
	}
	return false
}

// scale answers the rendition r asks for of original, made in this process, or
// original itself when none is made. Either is what the same request gets again.
func (h *Handler) scale(ctx context.Context, r *http.Request, original CacheEntry, objectKey string) CacheEntry {
	q := r.URL.Query()
	width, height := restatedInt(q, "w"), restatedInt(q, "h")
	if width == 0 && height == 0 {
		return original
	}
	scaled, err := imageproc.ScaleDown(original.Data, width, height, restatedQuality(q.Get("q"), "jpeg"), maxConvertedBytes)
	if err != nil {
		if !errors.Is(err, imageproc.ErrDeliverAsStored) {
			h.logger.ErrorContext(ctx, "failed to scale an image", "error", err, "object_key", objectKey)
		}
		return original
	}
	return CacheEntry{ContentType: scaled.ContentType, Data: scaled.Data}
}
