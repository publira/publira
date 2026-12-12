package adminapi

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"testing"
)

var updateThemeContrastPairs = flag.Bool("update", false, "rewrite "+themeContrastPairsPath+" from themeTextContrastPairs")

// themeContrastPairsPath is where themeTextContrastPairs is written for the
// utils package, whose test compares THEME_TEXT_CONTRAST_PAIRS with it. A pair
// one list has and the other lacks is a palette the console's form accepts and
// the server refuses, or the other way round.
const themeContrastPairsPath = "../../../packages/utils/testdata/theme-text-contrast-pairs.json"

type themeContrastPairJSON struct {
	Background string `json:"background"`
	Foreground string `json:"foreground"`
}

func TestThemeTextContrastPairsMatchTheConsoleForm(t *testing.T) {
	pairs := make([]themeContrastPairJSON, len(themeTextContrastPairs))
	for i, pair := range themeTextContrastPairs {
		pairs[i] = themeContrastPairJSON{Background: pair.background, Foreground: pair.foreground}
	}
	want, err := json.MarshalIndent(pairs, "", "  ")
	if err != nil {
		t.Fatalf("marshal pairs: %v", err)
	}
	want = append(want, '\n')

	if *updateThemeContrastPairs {
		if err := os.WriteFile(themeContrastPairsPath, want, 0o644); err != nil {
			t.Fatalf("write %s: %v", themeContrastPairsPath, err)
		}
		return
	}

	got, err := os.ReadFile(themeContrastPairsPath)
	if err != nil {
		t.Fatalf("read %s: %v", themeContrastPairsPath, err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s is not themeTextContrastPairs; run go test ./api/adminapi -run TestThemeTextContrastPairsMatchTheConsoleForm -update and bring THEME_TEXT_CONTRAST_PAIRS in line with it", themeContrastPairsPath)
	}
}
