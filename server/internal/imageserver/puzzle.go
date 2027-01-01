package imageserver

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/episodeimagesettings"
	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// puzzleParam is the parameter by which conversionRequest states that a rendition
	// is cut into tiles, with the version of the layout as its value. What a client
	// sends under the same name decides nothing: the tenant's setting does.
	puzzleParam = "puzzle"
	// imagePuzzleHeader carries how the tiles are composed, and is set only on a
	// response whose body is an atlas. It is encrypted where the body is.
	imagePuzzleHeader = "X-Publira-Image-Puzzle"
)

// maxFallbackPixels bounds the page of [smallerPuzzle], well below the 24 million
// pixels of the largest AVIF with transparency and the 40 million of any other
// atlas.
const maxFallbackPixels = 16_000_000

// deliversPuzzle reports whether the tenant's episode pages are delivered as
// puzzles. A tenant that has them so on an install whose image processing service
// was taken away gets them whole, which is logged once for each tenant.
func (h *Handler) deliversPuzzle(ctx context.Context, q episodeimagesettings.Querier, tenantID uuid.UUID) (bool, error) {
	settings, err := episodeimagesettings.Get(ctx, q, tenantID)
	if err != nil || !settings.PagesShuffled {
		return false, err
	}
	if h.processor != nil {
		return true, nil
	}
	if _, warned := h.unshuffled.LoadOrStore(tenantID, struct{}{}); !warned {
		h.logger.WarnContext(ctx, "episode pages are delivered whole although the tenant has them shuffled, because "+imageprocessor.URLEnv+" is not set", "tenant_id", tenantID.String())
	}
	return false, nil
}

// pageCacheControl is cacheControl for a page whose URL is the one the APIs hand
// out while puzzle is how it is delivered. Nothing keeps the answer to any other
// URL, which would be the page in the wrong form once the setting has changed.
func pageCacheControl(r *http.Request, puzzle bool, cacheControl string) string {
	if !episodeimagesettings.IsPageQuery(r.URL.Query(), puzzle) {
		return noStore
	}
	return cacheControl
}

// statesPuzzle reports whether r, which conversionRequest made, is for a rendition
// that is cut into tiles.
func statesPuzzle(r *http.Request) bool {
	return r.URL.Query().Has(puzzleParam)
}

// servePuzzle answers r, which restate made of asked, with an atlas, and answers
// the refusal when the service makes none of image, with nothing written.
//
// The service may refuse an atlas for what the client asks for rather than for
// what the image is: the format, the size, or the quality. None of them may be a
// way to the page whole, so a WebP is tried where r names none, which every client
// that composes a page shows, and then a smaller one.
func (h *Handler) servePuzzle(ctx context.Context, w http.ResponseWriter, asked, r *http.Request, objects ObjectStore, storeVersion string, image storedImage, cacheControl string, cipher *imageCipher) error {
	serve := func(r *http.Request) error {
		return h.serveFormats(ctx, w, r, objects, storeVersion, image, cacheControl, cipher)
	}
	refusal := serve(r)
	if refusal != nil && !strings.Contains(r.Header.Get("Accept"), formatWebP) {
		webP, err := conversionRequest(restated(asked, asked.URL.Query(), []string{formatWebP}), image.ContentType, true)
		if err != nil {
			return err
		}
		refusal = serve(webP)
	}
	if errors.Is(refusal, imageprocessor.ErrTooLarge) || errors.Is(refusal, imageprocessor.ErrOutputTooLarge) {
		refusal = serve(smallerPuzzle(asked, image))
	}
	return refusal
}

// smallerPuzzle is asked for a WebP of image at the default quality and with at
// most [maxFallbackPixels], or no larger than it asks for if that is less.
func smallerPuzzle(asked *http.Request, image storedImage) *http.Request {
	q := asked.URL.Query()
	width, height := scaledDown(int(image.Width), int(image.Height), restatedInt(q, "w"), restatedInt(q, "h"))
	if pixels := width * height; pixels > maxFallbackPixels {
		factor := math.Sqrt(float64(maxFallbackPixels) / float64(pixels))
		width, height = max(int(float64(width)*factor), 1), max(int(float64(height)*factor), 1)
	}
	out := url.Values{}
	setBox(out, width, height)
	out.Set(puzzleParam, strconv.Itoa(imageprocessor.PuzzleVersion))
	return restated(asked, out, []string{formatWebP})
}

// puzzleKeyPart names a puzzle in the cache key of a rendition, so that an atlas
// never answers for the image it was made of, nor for one of another layout.
func puzzleKeyPart() string {
	return "puzzle/v" + strconv.Itoa(imageprocessor.PuzzleVersion)
}

// puzzleSeed is what the tiles of the rendition under key, made of the object at
// objectKey, are shuffled by. It follows from the two, so that every server makes
// the same atlas of a page, and a page that left the cache is made as it was.
//
// The key alone would not do: [imageKeyIDHeader] names it beside the encrypted
// puzzle, and how a seed shuffles the tiles is no secret. No response names the
// object key, which has a random ID in it.
func puzzleSeed(objectKey, key string) *uint64 {
	seed, _ := strconv.ParseUint(digest("puzzle-seed", objectKey, key)[:16], 16, 64)
	return &seed
}

// puzzleHeader is the value of [imagePuzzleHeader] for puzzle, and empty for nil.
func puzzleHeader(puzzle *imageprocessor.Puzzle) string {
	if puzzle == nil {
		return ""
	}
	slots := make([]string, len(puzzle.Slots))
	for i, slot := range puzzle.Slots {
		slots[i] = strconv.Itoa(slot)
	}
	return fmt.Sprintf("v%d;w=%d;h=%d;tile=%d;bleed=%d;columns=%d;slots=%s",
		imageprocessor.PuzzleVersion, puzzle.Width, puzzle.Height, puzzle.Tile, puzzle.Bleed, puzzle.Columns,
		strings.Join(slots, ","))
}
