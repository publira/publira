package contactreference

import (
	"regexp"
	"testing"
)

var stored = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$`)

func TestNewDrawsAReferenceParseReadsBack(t *testing.T) {
	t.Parallel()

	seen := make(map[string]struct{})
	for range 100 {
		reference, err := New()
		if err != nil {
			t.Fatalf("New: %v", err)
		}
		if !stored.MatchString(reference) {
			t.Fatalf("New() = %q, want two groups of five characters", reference)
		}
		if got, ok := Parse(reference); !ok || got != reference {
			t.Fatalf("Parse(%q) = (%q, %v), want it unchanged", reference, got, ok)
		}
		if _, ok := seen[reference]; ok {
			t.Fatalf("New() drew %q twice", reference)
		}
		seen[reference] = struct{}{}
	}
}

func TestParse(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		typed string
		want  string
	}{
		{typed: "7K3MA-9QXTB", want: "7K3MA-9QXTB"},
		{typed: " 7k3ma 9qxtb\n", want: "7K3MA-9QXTB"},
		{typed: "7k3ma9qxtb", want: "7K3MA-9QXTB"},
		{typed: "oOiIl-LAAAA", want: "00111-1AAAA"},
		{typed: ""},
		{typed: "-----"},
		{typed: "7K3MA-9QXT"},
		{typed: "7K3MA-9QXTBB"},
		{typed: "7K3MA-9QXTU"},
		{typed: "7K3MA_9QXTB"},
		{typed: "7K3MA-9QXTé"},
	} {
		got, ok := Parse(tc.typed)
		if got != tc.want || ok != (tc.want != "") {
			t.Errorf("Parse(%q) = (%q, %v), want %q", tc.typed, got, ok, tc.want)
		}
	}
}
