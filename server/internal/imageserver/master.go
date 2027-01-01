package imageserver

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// hdrParam is the query parameter by which a client says that its screen shows
	// HDR, with the value 1. Accept cannot say it, because it names the containers a
	// client decodes. It is in the URL rather than in a header because every shared
	// cache keys on the URL, while some ignore Vary.
	hdrParam = "hdr"
	// processorMasterRendition is what [processorRenditions] is, for the rendition
	// of a master.
	processorMasterRendition = "image-processor/master/v1"
)

// storedImage is a stored rendition an image route serves, which is in SDR, and
// the master it was cut from. Its fields are the columns the queries answer, so
// their rows convert to it; a route whose images have no master leaves all but the
// first two out.
type storedImage struct {
	ObjectKey         string
	ContentType       string
	Width             int32
	Height            int32
	MasterObjectKey   sql.NullString
	MasterContentType sql.NullString
	MasterX           sql.NullInt32
	MasterY           sql.NullInt32
	MasterWidth       sql.NullInt32
	MasterHeight      sql.NullInt32
}

// masterRendition is a rendition to make of a master, whose bytes request still
// lacks.
type masterRendition struct {
	objectKey string
	request   imageprocessor.MasterRequest
	// puzzle says that the rendition is to be cut into tiles.
	puzzle bool
}

// masterRenditionFor reads the rendition r asks for of the master of image. It
// reports false when the SDR one is the answer: r does not say that its client
// shows HDR or does not accept the only format such a rendition is made in, image
// has no master, or nothing here converts one.
//
// r is the request as it arrived, whose w and h conversionRequest took. The one
// conversionRequest made has neither where the SDR answer is image as it is
// stored, and an HDR rendition of it is still made at the size asked for.
func (h *Handler) masterRenditionFor(r *http.Request, image storedImage, puzzle bool) (masterRendition, bool) {
	q := r.URL.Query()
	if h.processor == nil || !image.MasterObjectKey.Valid || q.Get(hdrParam) != "1" || !acceptsAVIF(r) {
		return masterRendition{}, false
	}
	width, height := scaledDown(int(image.Width), int(image.Height), restatedInt(q, "w"), restatedInt(q, "h"))
	return masterRendition{
		objectKey: image.MasterObjectKey.String,
		puzzle:    puzzle,
		request: imageprocessor.MasterRequest{
			ContentType: image.MasterContentType.String,
			Part: imageproc.CropRect{
				X:      int(image.MasterX.Int32),
				Y:      int(image.MasterY.Int32),
				Width:  int(image.MasterWidth.Int32),
				Height: int(image.MasterHeight.Int32),
			},
			Width:   width,
			Height:  height,
			Quality: restatedQuality(qualityFor(q["q"], []string{formatAVIF}), "avif"),
		},
	}, true
}

func acceptsAVIF(r *http.Request) bool {
	for entry := range strings.SplitSeq(r.Header.Get("Accept"), ",") {
		if strings.HasPrefix(strings.TrimSpace(entry), formatAVIF) {
			return true
		}
	}
	return false
}

// scaledDown fits width by height in a box, whose zero side is unbounded, as the
// image processing service fits an original: the side that limits the fit is
// exactly the box's, and the other one is rounded half up.
func scaledDown(width, height, boxWidth, boxHeight int) (int, int) {
	factor := 1.0
	if boxWidth > 0 {
		factor = max(factor, float64(width)/float64(boxWidth))
	}
	if boxHeight > 0 {
		factor = max(factor, float64(height)/float64(boxHeight))
	}
	scaled := func(side int) int { return max(int(float64(side)/factor+0.5), 1) }
	return scaled(width), scaled(height)
}

// cacheKey names the rendition in the conversion cache. Every value that decides
// its bytes is in it, the version of the policy that maps its colours included.
func (m masterRendition) cacheKey(storeVersion string) string {
	part := m.request.Part
	parts := []string{
		processorMasterRendition,
		"policy/" + strconv.Itoa(imageprocessor.RenditionPolicyVersion),
		storeVersion,
		m.objectKey,
		strconv.Itoa(part.X), strconv.Itoa(part.Y), strconv.Itoa(part.Width), strconv.Itoa(part.Height),
		strconv.Itoa(m.request.Width), strconv.Itoa(m.request.Height),
		strconv.Itoa(m.request.Quality),
	}
	if m.puzzle {
		parts = append(parts, puzzleKeyPart())
	}
	return digest(parts...)
}

// convertMaster has the rendition made of the master, whose
// [masterRendition.cacheKey] is key, and caches it under entryKey. An error that
// wraps [imageprocessor.ErrRefused] is the answer the same request gets again, and
// any other may not be. Neither is kept.
func (h *Handler) convertMaster(ctx context.Context, r *http.Request, objects ObjectStore, m masterRendition, key, entryKey string) (CacheEntry, error) {
	// The SDR rendition the reader gets instead of a slow one needs time as well.
	ctx, cancel := context.WithTimeout(ctx, h.processorTimeout/2)
	defer cancel()
	if !h.takeConversionSlot(ctx) {
		return CacheEntry{}, ctx.Err()
	}
	defer h.freeConversionSlot()

	master, err := loadOriginal(ctx, objects, m.objectKey, m.request.ContentType)
	if err != nil {
		return CacheEntry{}, err
	}
	m.request.Master = master.Data
	if m.puzzle {
		m.request.PuzzleSeed = puzzleSeed(m.objectKey, key)
	}
	rendition, err := h.processor.ConvertMaster(ctx, m.request)
	if err != nil {
		return CacheEntry{}, err
	}
	entry := entryOf(rendition)
	h.cacheRendition(r.Context(), entryKey, entry)
	return entry, nil
}

// sdrCacheControl logs err, which kept a client from the rendition of a master,
// and answers the Cache-Control of the SDR rendition it gets instead. What is
// wrong with the image stays wrong, and anything else may be over by the next
// request.
func (h *Handler) sdrCacheControl(r *http.Request, err error, objectKey, cacheControl string) string {
	if errors.Is(err, imageprocessor.ErrRefused) {
		h.logger.ErrorContext(r.Context(), "the image processing service refused a master", "error", err, "object_key", objectKey)
		return cacheControl
	}
	if r.Context().Err() == nil {
		h.logger.ErrorContext(r.Context(), "failed to convert a master through the image processing service", "error", err, "object_key", objectKey)
	}
	return noStore
}
