package episodetext

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"

	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func paragraph(runs ...*publiratypesv1.EpisodeTextRun) *publiratypesv1.EpisodeTextBlock {
	return &publiratypesv1.EpisodeTextBlock{Block: &publiratypesv1.EpisodeTextBlock_Paragraph{Paragraph: &publiratypesv1.EpisodeTextParagraph{Runs: runs}}}
}

func heading(level int32, runs ...*publiratypesv1.EpisodeTextRun) *publiratypesv1.EpisodeTextBlock {
	return &publiratypesv1.EpisodeTextBlock{Block: &publiratypesv1.EpisodeTextBlock_Heading{Heading: &publiratypesv1.EpisodeTextHeading{Level: level, Runs: runs}}}
}

func plain(text string) *publiratypesv1.EpisodeTextRun {
	return &publiratypesv1.EpisodeTextRun{Text: text}
}

func text(blocks ...*publiratypesv1.EpisodeTextBlock) *publiratypesv1.EpisodeText {
	return &publiratypesv1.EpisodeText{Blocks: blocks}
}

func TestBodyComesBackFromTheColumnAsItWasSent(t *testing.T) {
	sent := text(
		heading(2, plain("Chapter 1")),
		paragraph(plain("The "), &publiratypesv1.EpisodeTextRun{Text: "吾輩", Ruby: "わがはい"}, &publiratypesv1.EpisodeTextRun{Text: " cat", Emphasis: true}),
		paragraph(),
		paragraph(plain("first line\nsecond line")),
	)
	body, err := FromProto(sent)
	if err != nil {
		t.Fatalf("FromProto: %v", err)
	}
	stored, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	read, err := Parse(stored)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	got, err := read.Proto()
	if err != nil {
		t.Fatalf("Proto: %v", err)
	}
	if !proto.Equal(got, sent) {
		t.Fatalf("read back %v, want %v", got, sent)
	}
}

// The JSON is what rows already written hold, so a change of a name in it is a
// change of the column.
func TestStoredFormat(t *testing.T) {
	body := Body{
		{Kind: "heading", Level: 1, Runs: []Run{{Text: "One"}}},
		{Kind: "paragraph", Runs: []Run{{Text: "漢", Ruby: "かん", Emphasis: true}}},
		{Kind: "paragraph"},
	}
	got, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	want := `[{"kind":"heading","level":1,"runs":[{"text":"One"}]},{"kind":"paragraph","runs":[{"text":"漢","ruby":"かん","emphasis":true}]},{"kind":"paragraph"}]`
	if string(got) != want {
		t.Fatalf("stored %s, want %s", got, want)
	}
}

func TestFromProtoAnswersNoBodyForNoBlocks(t *testing.T) {
	for name, sent := range map[string]*publiratypesv1.EpisodeText{"unset": nil, "empty": {}} {
		t.Run(name, func(t *testing.T) {
			body, err := FromProto(sent)
			if err != nil || len(body) != 0 {
				t.Fatalf("FromProto = %v, %v, want an empty body", body, err)
			}
		})
	}
}

func TestFromProtoRefuses(t *testing.T) {
	blank := make([]*publiratypesv1.EpisodeTextBlock, MaxBlocks+1)
	for i := range blank {
		blank[i] = paragraph(plain("a"))
	}
	for name, test := range map[string]struct {
		sent *publiratypesv1.EpisodeText
		want string
	}{
		"a block of no kind":                  {text(&publiratypesv1.EpisodeTextBlock{}), "paragraph or a heading"},
		"a heading of level 0":                {text(heading(0, plain("One"))), "level"},
		"a heading of level 7":                {text(heading(7, plain("One"))), "level"},
		"a heading with no text":              {text(heading(1)), "heading must have text"},
		"a run with no text":                  {text(paragraph(plain(""))), "no text"},
		"a tab":                               {text(paragraph(plain("a\tb"))), "control character"},
		"a line break in a reading":           {text(paragraph(&publiratypesv1.EpisodeTextRun{Text: "漢", Ruby: "か\nん"})), "control character"},
		"nothing but white space":             {text(paragraph(plain("  \n")), paragraph()), "white space"},
		"one block too many":                  {text(blank...), "blocks"},
		"one character too many":              {text(paragraph(plain(strings.Repeat("字", MaxCharacters+1)))), "characters"},
		"one character too many in a reading": {text(paragraph(&publiratypesv1.EpisodeTextRun{Text: strings.Repeat("字", MaxCharacters), Ruby: "じ"})), "characters"},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := FromProto(test.sent); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("FromProto error = %v, want one about %q", err, test.want)
			}
		})
	}
}

func TestFromProtoTakesTheLongestBody(t *testing.T) {
	if _, err := FromProto(text(paragraph(plain(strings.Repeat("字", MaxCharacters))))); err != nil {
		t.Fatalf("FromProto: %v", err)
	}
}

func TestProtoFailsOnABlockOfAnotherKind(t *testing.T) {
	if _, err := (Body{{Kind: "table"}}).Proto(); err == nil {
		t.Fatal("Proto answered a block of a kind it does not know")
	}
}

func TestExcerpt(t *testing.T) {
	p := func(runs ...Run) Block { return Block{Kind: kindParagraph, Runs: runs} }
	rest := p(Run{Text: strings.Repeat("z", 2000)})
	for name, test := range map[string]struct {
		body, want Body
	}{
		"stops at 200 characters of a long body": {
			Body{p(Run{Text: strings.Repeat("a", 150)}), p(Run{Text: strings.Repeat("b", 1500)})},
			Body{p(Run{Text: strings.Repeat("a", 150)}), p(Run{Text: strings.Repeat("b", 50)})},
		},
		"stops at a fifth of a short body": {
			Body{p(Run{Text: "0123456789"})},
			Body{p(Run{Text: "01"})},
		},
		"opens none of a body of four characters": {
			Body{p(Run{Text: "0123"})},
			nil,
		},
		"keeps a heading and what sets a run apart": {
			Body{{Kind: kindHeading, Level: 2, Runs: []Run{{Text: "One"}}}, p(Run{Text: "漢字", Ruby: "かんじ"}, Run{Text: "x", Emphasis: true}), rest},
			Body{{Kind: kindHeading, Level: 2, Runs: []Run{{Text: "One"}}}, p(Run{Text: "漢字", Ruby: "かんじ"}, Run{Text: "x", Emphasis: true}), p(Run{Text: strings.Repeat("z", 191)})},
		},
		"leaves out a run with a reading it cannot keep whole": {
			Body{p(Run{Text: strings.Repeat("a", 199)}, Run{Text: "漢字", Ruby: "かんじ"}), rest},
			Body{p(Run{Text: strings.Repeat("a", 199)})},
		},
		"counts a reading as much as the text it is beside": {
			Body{p(Run{Text: "a"}, Run{Text: "漢", Ruby: strings.Repeat("か", 200)}), rest},
			Body{p(Run{Text: "a"})},
		},
		"does not part a character from its mark": {
			Body{p(Run{Text: strings.Repeat("a", 199) + "e\u0301" + strings.Repeat("b", 1000)})},
			Body{p(Run{Text: strings.Repeat("a", 199)})},
		},
		"does not part a kanji from its variation selector": {
			Body{p(Run{Text: strings.Repeat("a", 199) + "葛\U000E0100" + strings.Repeat("b", 1000)})},
			Body{p(Run{Text: strings.Repeat("a", 199)})},
		},
		"ends with no blank line": {
			Body{p(Run{Text: strings.Repeat("a", 199)}), {Kind: kindParagraph}, p(Run{Text: "漢字", Ruby: "かんじ"}), rest},
			Body{p(Run{Text: strings.Repeat("a", 199)})},
		},
	} {
		t.Run(name, func(t *testing.T) {
			if got := test.body.Excerpt(); !reflect.DeepEqual(got, test.want) {
				t.Fatalf("Excerpt = %+v, want %+v", got, test.want)
			}
		})
	}
}
