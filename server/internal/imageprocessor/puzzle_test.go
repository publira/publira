package imageprocessor

import (
	"errors"
	"reflect"
	"testing"

	"google.golang.org/protobuf/proto"

	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
)

func answeredPuzzle() *publiraimagev1.Puzzle {
	return &publiraimagev1.Puzzle{Version: 1, Width: 40, Height: 20, Tile: 16, Bleed: 8, Columns: 3, Slots: []uint32{1, 2, 3, 4, 5, 0}}
}

func TestConvertAsksForAPuzzleAndReadsIt(t *testing.T) {
	var asked *publiraimagev1.PuzzleRequest
	url := newService(t, func(req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		asked = req.GetPuzzle()
		answer := &publiraimagev1.ConvertImageResponse{Image: []byte("atlas"), ContentType: "image/webp"}
		if asked != nil {
			answer.Puzzle = answeredPuzzle()
		}
		return answer, nil
	}, nil)
	client := NewClient(url, 1, 1<<20)

	whole, err := client.Convert(t.Context(), Request{Original: []byte("original"), Format: FormatWebP})
	if err != nil || asked != nil || whole.Puzzle != nil {
		t.Fatalf("without a seed: puzzle asked for = %v, answered = %v, error = %v", asked, whole.Puzzle, err)
	}
	seed := uint64(1<<64 - 1)
	cut, err := client.Convert(t.Context(), Request{Original: []byte("original"), Format: FormatWebP, PuzzleSeed: &seed})
	if err != nil {
		t.Fatal(err)
	}
	if asked.GetVersion() != PuzzleVersion || asked.GetSeed() != seed {
		t.Errorf("the service was asked for %v", asked)
	}
	want := &Puzzle{Width: 40, Height: 20, Tile: 16, Bleed: 8, Columns: 3, Slots: []int{1, 2, 3, 4, 5, 0}}
	if !reflect.DeepEqual(cut.Puzzle, want) {
		t.Errorf("puzzle = %+v, want %+v", cut.Puzzle, want)
	}
}

func TestAPuzzleThatCannotBeComposedIsRefused(t *testing.T) {
	for name, change := range map[string]func(*publiraimagev1.Puzzle){
		"another version":         func(p *publiraimagev1.Puzzle) { p.Version = 2 },
		"no width":                func(p *publiraimagev1.Puzzle) { p.Width = 0 },
		"no height":               func(p *publiraimagev1.Puzzle) { p.Height = 0 },
		"a side that is too long": func(p *publiraimagev1.Puzzle) { p.Width = 1 << 31 },
		"no tile":                 func(p *publiraimagev1.Puzzle) { p.Tile = 0 },
		"no columns":              func(p *publiraimagev1.Puzzle) { p.Columns = 0 },
		"too many columns":        func(p *publiraimagev1.Puzzle) { p.Columns = 7 },
		"too many tiles":          func(p *publiraimagev1.Puzzle) { p.Tile = 1 },
		"a slot too few":          func(p *publiraimagev1.Puzzle) { p.Slots = p.Slots[1:] },
		"a slot used twice":       func(p *publiraimagev1.Puzzle) { p.Slots[0] = 0 },
		"a slot past the tiles":   func(p *publiraimagev1.Puzzle) { p.Slots[0] = 6 },
	} {
		answer := proto.CloneOf(answeredPuzzle())
		change(answer)
		if puzzle, err := puzzleOf(answer); err == nil {
			t.Errorf("%s: read as %+v", name, puzzle)
		}
	}
}

// A service of a release before puzzles does not know the field, and answers with
// the image whole.
func TestAWholeAnswerToARequestForAPuzzleIsAnError(t *testing.T) {
	url := newService(t, func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		return &publiraimagev1.ConvertImageResponse{Image: []byte("whole"), ContentType: "image/webp"}, nil
	}, nil)
	seed := uint64(1)
	rendition, err := NewClient(url, 1, 1<<20).Convert(t.Context(), Request{Original: []byte("original"), Format: FormatWebP, PuzzleSeed: &seed})
	if !errors.Is(err, errNoPuzzle) || errors.Is(err, ErrRefused) {
		t.Fatalf("Convert = (%v, %v), want %v", rendition, err, errNoPuzzle)
	}
}
