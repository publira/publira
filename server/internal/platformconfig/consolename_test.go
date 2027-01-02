package platformconfig

import (
	"errors"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/fielderr"
)

func TestValidateReadsTheConsoleName(t *testing.T) {
	longest := strings.Repeat("青", maxConsoleNameRunes)
	for _, tc := range []struct {
		name  string
		given string
		want  string
	}{
		{name: "surrounding space", given: "  Aoto Backstage ", want: "Aoto Backstage"},
		{name: "the longest, counted in characters", given: " " + longest + " ", want: longest},
		{name: "empty clears it", given: "", want: ""},
		{name: "space alone clears it", given: "   ", want: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", ConsoleName: &tc.given}.Validate()
			if err != nil {
				t.Fatalf("Validate(%q) error = %v", tc.given, err)
			}
			if got.ConsoleName == nil || *got.ConsoleName != tc.want {
				t.Fatalf("Validate(%q) console name = %v, want %q", tc.given, got.ConsoleName, tc.want)
			}
		})
	}
}

func TestValidateKeepsAnAbsentConsoleName(t *testing.T) {
	got, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en"}.Validate()
	if err != nil {
		t.Fatalf("Validate error = %v", err)
	}
	if got.ConsoleName != nil {
		t.Fatalf("Validate console name = %q, want none given", *got.ConsoleName)
	}
}

func TestValidateRefusesAConsoleNameNoSubjectCanCarry(t *testing.T) {
	for _, tc := range []struct {
		name  string
		given string
	}{
		{name: "too long", given: strings.Repeat("a", maxConsoleNameRunes+1)},
		{name: "a line feed", given: "Aoto\nBackstage"},
		{name: "a carriage return", given: "Aoto\rBackstage"},
		{name: "a line break at the end", given: "Aoto Backstage\n"},
		{name: "a tab", given: "Aoto\tBackstage"},
		{name: "a null", given: "Aoto\x00Backstage"},
		{name: "a next line", given: "Aoto\u0085Backstage"},
		{name: "a line separator", given: "Aoto\u2028Backstage"},
		{name: "a paragraph separator", given: "Aoto\u2029Backstage"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", ConsoleName: &tc.given}.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != FieldConsoleName {
				t.Fatalf("Validate(%q) error = %v, want an invalid %s", tc.given, err, FieldConsoleName)
			}
		})
	}
}
