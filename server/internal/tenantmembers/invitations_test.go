package tenantmembers

import (
	"errors"
	"testing"
)

func TestNormalizeEmail(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		want    string
		wantErr error
	}{
		{name: "bare address lowercased", raw: " John@Example.com ", want: "john@example.com"},
		{name: "display name dropped", raw: "John <John@Example.com>", want: "john@example.com"},
		{name: "blank", raw: "  ", wantErr: ErrEmailRequired},
		{name: "not an address", raw: "john", wantErr: ErrInvalidEmail},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeEmail(tc.raw)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("NormalizeEmail(%q) error = %v, want %v", tc.raw, err, tc.wantErr)
			}
			if got != tc.want {
				t.Fatalf("NormalizeEmail(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}
