package imageprocessor

import (
	"errors"

	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
)

const (
	// PuzzleVersion is the version of the layout a [Puzzle] describes:
	// PUZZLE_VERSION in crates/image-codec/src/puzzle.rs.
	PuzzleVersion = 1
	// maxPuzzleTiles is the most tiles an image is cut into, which bounds what is
	// said of them to a client.
	maxPuzzleTiles = 64
	// maxPuzzleSide is the longest side of an image that is cut.
	maxPuzzleSide = 65535
)

// Puzzle is how an atlas is composed into the rendition it was made of. The
// message of the same name in proto/publira/image/v1/converter.proto says what
// each field is.
type Puzzle struct {
	Width, Height, Tile, Bleed, Columns int
	Slots                               []int
}

func puzzleRequest(seed *uint64) *publiraimagev1.PuzzleRequest {
	if seed == nil {
		return nil
	}
	return &publiraimagev1.PuzzleRequest{Version: PuzzleVersion, Seed: *seed}
}

// puzzledRendition reads answer. One that is whole although a puzzle was asked for
// is an error, so that no caller takes it for an atlas: it is what a service of a
// release before puzzles answers.
func puzzledRendition(answer interface {
	GetImage() []byte
	GetContentType() string
	GetPuzzle() *publiraimagev1.Puzzle
}, asked bool) (Rendition, error) {
	rendition, err := renditionOf(answer)
	if err != nil {
		return Rendition{}, err
	}
	rendition.Puzzle, err = puzzleOf(answer.GetPuzzle())
	if err != nil {
		return Rendition{}, err
	}
	if asked && rendition.Puzzle == nil {
		return Rendition{}, errNoPuzzle
	}
	return rendition, nil
}

var errNoPuzzle = errors.New("the image processing service answered a request for a puzzle with the image whole")

var errPuzzle = errors.New("the image processing service answered with a puzzle that cannot be composed")

// puzzleOf reads answer, which is nil for a rendition that is whole, and refuses
// one that a client could not compose.
func puzzleOf(answer *publiraimagev1.Puzzle) (*Puzzle, error) {
	if answer == nil {
		return nil, nil
	}
	width, height, tile := int(answer.GetWidth()), int(answer.GetHeight()), int(answer.GetTile())
	if answer.GetVersion() != PuzzleVersion || width < 1 || height < 1 || tile < 1 ||
		max(width, height, tile, int(answer.GetBleed())) > maxPuzzleSide {
		return nil, errPuzzle
	}
	tiles := ((width + tile - 1) / tile) * ((height + tile - 1) / tile)
	columns := int(answer.GetColumns())
	if tiles > maxPuzzleTiles || len(answer.GetSlots()) != tiles || columns < 1 || columns > tiles {
		return nil, errPuzzle
	}
	slots, taken := make([]int, tiles), make([]bool, tiles)
	for i, slot := range answer.GetSlots() {
		if int(slot) >= tiles || taken[slot] {
			return nil, errPuzzle
		}
		slots[i], taken[slot] = int(slot), true
	}
	return &Puzzle{
		Width: width, Height: height, Tile: tile, Bleed: int(answer.GetBleed()), Columns: columns, Slots: slots,
	}, nil
}
