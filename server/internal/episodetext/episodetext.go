// Package episodetext is the text body of an episode, which a novel's episode
// has in place of page images: what one may hold, how it is stored, and how
// much of one a reader who may not open it is shown.
package episodetext

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

const (
	// MaxCharacters is the most characters one body holds, readings included. A
	// whole paperback novel in Japanese is a little over 100,000, so an episode
	// is never short of room, while a read still loads the body whole.
	MaxCharacters = 200_000
	// MaxBlocks is the most blocks one body holds. Dialogue breaks a line every
	// twenty characters or so, which is what MaxCharacters comes to in blocks.
	MaxBlocks = 10_000

	maxHeadingLevel = 6

	// An excerpt opens at most excerptCharacters, and at most one part in
	// excerptFraction of the body: a length alone would give away the whole of
	// a short one. Readings count in both, since they are read as well.
	excerptCharacters = 200
	excerptFraction   = 5
)

const (
	kindParagraph = "paragraph"
	kindHeading   = "heading"
)

// Body is an episode's text as episode_texts.blocks stores it. The names in the
// JSON are the column's own rather than the API's, so that a change to the API
// leaves the stored bodies readable.
type Body []Block

// Block is a paragraph or a heading.
type Block struct {
	Kind string `json:"kind"`
	// Level is a heading's, 1 to 6.
	Level int32 `json:"level,omitempty"`
	// Runs is empty only on a paragraph that is a blank line.
	Runs []Run `json:"runs,omitempty"`
}

// Run is a stretch of text read and shown one way.
type Run struct {
	Text     string `json:"text"`
	Ruby     string `json:"ruby,omitempty"`
	Emphasis bool   `json:"emphasis,omitempty"`
}

// FromProto reads the text a request carries, and answers an empty Body for one
// that carries none. Its error is what the caller got wrong, in words that name
// the block.
func FromProto(text *publiratypesv1.EpisodeText) (Body, error) {
	blocks := text.GetBlocks()
	if len(blocks) == 0 {
		return nil, nil
	}
	if len(blocks) > MaxBlocks {
		return nil, fmt.Errorf("text must have at most %d blocks", MaxBlocks)
	}
	body := make(Body, 0, len(blocks))
	for index, block := range blocks {
		mapped, err := blockFromProto(block)
		if err != nil {
			return nil, fmt.Errorf("text.blocks[%d]: %w", index, err)
		}
		body = append(body, mapped)
	}
	if body.characters() > MaxCharacters {
		return nil, fmt.Errorf("text must have at most %d characters", MaxCharacters)
	}
	if body.blank() {
		return nil, errors.New("text must hold a character that is not white space")
	}
	return body, nil
}

func blockFromProto(block *publiratypesv1.EpisodeTextBlock) (Block, error) {
	var mapped Block
	var runs []*publiratypesv1.EpisodeTextRun
	switch kind := block.GetBlock().(type) {
	case *publiratypesv1.EpisodeTextBlock_Paragraph:
		mapped.Kind = kindParagraph
		runs = kind.Paragraph.GetRuns()
	case *publiratypesv1.EpisodeTextBlock_Heading:
		mapped.Kind = kindHeading
		mapped.Level = kind.Heading.GetLevel()
		if mapped.Level < 1 || mapped.Level > maxHeadingLevel {
			return Block{}, fmt.Errorf("heading level must be between 1 and %d", maxHeadingLevel)
		}
		runs = kind.Heading.GetRuns()
		if len(runs) == 0 {
			return Block{}, errors.New("a heading must have text")
		}
	default:
		return Block{}, errors.New("a block must be a paragraph or a heading")
	}
	for index, run := range runs {
		if run.GetText() == "" {
			return Block{}, fmt.Errorf("runs[%d] has no text", index)
		}
		if strings.ContainsFunc(run.GetText(), refusedInText) || strings.ContainsFunc(run.GetRuby(), unicode.IsControl) {
			return Block{}, fmt.Errorf("runs[%d] holds a control character", index)
		}
		mapped.Runs = append(mapped.Runs, Run{Text: run.GetText(), Ruby: run.GetRuby(), Emphasis: run.GetEmphasis()})
	}
	return mapped, nil
}

func refusedInText(r rune) bool {
	return r != '\n' && unicode.IsControl(r)
}

// Parse reads a stored body.
func Parse(stored json.RawMessage) (Body, error) {
	var body Body
	if err := json.Unmarshal(stored, &body); err != nil {
		return nil, fmt.Errorf("decode episode text: %w", err)
	}
	return body, nil
}

// Equal reports whether two bodies hold the same text. Two with no blocks are
// the same.
func (b Body) Equal(other Body) bool {
	return slices.EqualFunc(b, other, func(one, two Block) bool {
		return one.Kind == two.Kind && one.Level == two.Level && slices.Equal(one.Runs, two.Runs)
	})
}

// Proto is the body as the APIs carry it, and nil for an empty one. It fails on
// a block of a kind this build does not know.
func (b Body) Proto() (*publiratypesv1.EpisodeText, error) {
	if len(b) == 0 {
		return nil, nil
	}
	text := &publiratypesv1.EpisodeText{Blocks: make([]*publiratypesv1.EpisodeTextBlock, 0, len(b))}
	for _, block := range b {
		runs := make([]*publiratypesv1.EpisodeTextRun, 0, len(block.Runs))
		for _, run := range block.Runs {
			runs = append(runs, &publiratypesv1.EpisodeTextRun{Text: run.Text, Ruby: run.Ruby, Emphasis: run.Emphasis})
		}
		switch block.Kind {
		case kindParagraph:
			text.Blocks = append(text.Blocks, &publiratypesv1.EpisodeTextBlock{Block: &publiratypesv1.EpisodeTextBlock_Paragraph{
				Paragraph: &publiratypesv1.EpisodeTextParagraph{Runs: runs},
			}})
		case kindHeading:
			text.Blocks = append(text.Blocks, &publiratypesv1.EpisodeTextBlock{Block: &publiratypesv1.EpisodeTextBlock_Heading{
				Heading: &publiratypesv1.EpisodeTextHeading{Level: block.Level, Runs: runs},
			}})
		default:
			return nil, fmt.Errorf("unknown episode text block kind %q", block.Kind)
		}
	}
	return text, nil
}

// Excerpt is the opening of the body a reader who may not open it is shown. It
// is empty for a body too short to open any of.
func (b Body) Excerpt() Body {
	remaining := min(excerptCharacters, b.characters()/excerptFraction)
	var excerpt Body
	for _, block := range b {
		if remaining == 0 {
			break
		}
		opened := Block{Kind: block.Kind, Level: block.Level}
		whole := true
		for _, run := range block.Runs {
			length := run.characters()
			if length > remaining {
				// A reading belongs to the whole of the text it is set beside, so
				// a run that has one is left out rather than cut.
				if run.Ruby == "" {
					if cut := cutText(run.Text, remaining); cut != "" {
						opened.Runs = append(opened.Runs, Run{Text: cut, Emphasis: run.Emphasis})
					}
				}
				whole = false
				break
			}
			opened.Runs = append(opened.Runs, run)
			remaining -= length
		}
		if whole || len(opened.Runs) > 0 {
			excerpt = append(excerpt, opened)
		}
		if !whole {
			break
		}
	}
	// A blank line at the end sets nothing apart.
	for len(excerpt) > 0 && len(excerpt[len(excerpt)-1].Runs) == 0 {
		excerpt = excerpt[:len(excerpt)-1]
	}
	return excerpt
}

// cutText is the first limit characters of text, or fewer when the cut would
// part a character from the marks after it: an accent, a voicing mark, or the
// variation selector that picks a kanji's form.
func cutText(text string, limit int) string {
	characters := []rune(text)
	for limit > 0 && unicode.Is(unicode.M, characters[limit]) {
		limit--
	}
	return string(characters[:limit])
}

// characters counts what a reader reads, the readings beside the text included.
func (r Run) characters() int {
	return utf8.RuneCountInString(r.Text) + utf8.RuneCountInString(r.Ruby)
}

func (b Body) characters() int {
	count := 0
	for _, block := range b {
		for _, run := range block.Runs {
			count += run.characters()
		}
	}
	return count
}

func (b Body) blank() bool {
	for _, block := range b {
		for _, run := range block.Runs {
			if strings.TrimSpace(run.Text) != "" {
				return false
			}
		}
	}
	return true
}
