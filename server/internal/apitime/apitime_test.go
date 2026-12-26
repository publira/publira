package apitime

import (
	"testing"
	"time"
)

func TestFormat(t *testing.T) {
	jst := time.FixedZone("JST", 9*60*60)
	for name, tc := range map[string]struct {
		at   time.Time
		want string
	}{
		"UTC":                    {time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), "2026-01-02T03:04:05Z"},
		"another zone":           {time.Date(2026, 1, 2, 3, 4, 5, 0, jst), "2026-01-01T18:04:05Z"},
		"a fraction of a second": {time.Date(2026, 1, 2, 3, 4, 5, 999_999_000, time.UTC), "2026-01-02T03:04:05Z"},
	} {
		t.Run(name, func(t *testing.T) {
			if got := Format(tc.at); got != tc.want {
				t.Fatalf("Format(%v) = %q, want %q", tc.at, got, tc.want)
			}
		})
	}
}
