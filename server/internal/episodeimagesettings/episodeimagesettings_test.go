package episodeimagesettings

import (
	"net/url"
	"testing"
)

func TestAPageQueryNamesOneDelivery(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		query         string
		whole, puzzle bool
	}{
		{query: "", whole: true},
		{query: "w=400&t=token", whole: true},
		{query: "puzzle=1&w=400&t=token", puzzle: true},
		{query: "puzzle=2"},
		{query: "puzzle="},
	} {
		q, err := url.ParseQuery(tt.query)
		if err != nil {
			t.Fatal(err)
		}
		if whole, puzzle := IsPageQuery(q, false), IsPageQuery(q, true); whole != tt.whole || puzzle != tt.puzzle {
			t.Errorf("%q: names the page whole = %v and a puzzle = %v, want %v and %v", tt.query, whole, puzzle, tt.whole, tt.puzzle)
		}
	}
	if whole, puzzle := PageQuery(false), PageQuery(true); whole != "" || puzzle != "?puzzle=1" {
		t.Errorf("PageQuery = %q and %q", whole, puzzle)
	}
}
