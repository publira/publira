package imageserver

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// puzzleParam is the query parameter by which a client says that it composes a
	// page of its tiles, with the version of the layout it knows as the value. It is
	// in the URL for the reason [hdrParam] is, and because a header would have the
	// browser ask an image host for permission before every page.
	puzzleParam = "puzzle"
	// imagePuzzleHeader carries how the tiles are composed, and is set only on a
	// response whose body is an atlas.
	imagePuzzleHeader = "X-Publira-Image-Puzzle"
)

// asksForPuzzle reports whether r names the version of the layout that is made
// here. Any other is a client that gets the page whole, as one that names none
// does.
func asksForPuzzle(r *http.Request) bool {
	return r.URL.Query().Get(puzzleParam) == strconv.Itoa(imageprocessor.PuzzleVersion)
}

// puzzleKeyPart names a puzzle in the cache key of a rendition, so that an atlas
// never answers for the image it was made of, nor for one of another layout.
func puzzleKeyPart() string {
	return "puzzle/v" + strconv.Itoa(imageprocessor.PuzzleVersion)
}

// puzzleSeed is what the tiles of the rendition under key are shuffled by. It
// follows from the key, so that every server makes the same atlas of a page, and a
// page that left the cache is made as it was.
func puzzleSeed(key string) *uint64 {
	seed, _ := strconv.ParseUint(key[:16], 16, 64)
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
