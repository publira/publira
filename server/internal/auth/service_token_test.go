package auth

import (
	"errors"
	"strings"
	"testing"
)

const testServiceToken = "web-service-token-of-at-least-32-bytes"

func TestServiceTokenMatches(t *testing.T) {
	token, err := NewServiceToken("  " + testServiceToken + "  ")
	if err != nil {
		t.Fatalf("NewServiceToken: %v", err)
	}

	tests := []struct {
		name   string
		bearer string
		want   bool
	}{
		{name: "the configured value", bearer: testServiceToken, want: true},
		{name: "a prefix of it", bearer: testServiceToken[:len(testServiceToken)-1], want: false},
		{name: "a longer value", bearer: testServiceToken + "-2", want: false},
		{name: "an empty bearer", bearer: "", want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := token.Matches(tt.bearer); got != tt.want {
				t.Fatalf("Matches(%q) = %v, want %v", tt.bearer, got, tt.want)
			}
		})
	}
}

func TestServiceTokenUnsetAcceptsNothing(t *testing.T) {
	for _, raw := range []string{"", "   "} {
		token, err := NewServiceToken(raw)
		if err != nil {
			t.Fatalf("NewServiceToken(%q): %v", raw, err)
		}
		if token != nil {
			t.Fatalf("NewServiceToken(%q) = %v, want nil", raw, token)
		}
		if token.Matches(raw) {
			t.Fatalf("an unset token matched %q", raw)
		}
	}
}

// The white space around a token is not part of it, so padding a short one
// does not carry it past the minimum.
func TestServiceTokenRefusesOneShorterThanTheMinimum(t *testing.T) {
	for name, raw := range map[string]string{
		"one byte short": strings.Repeat("a", MinServiceTokenBytes-1),
		"padded":         "  " + strings.Repeat("a", MinServiceTokenBytes-1) + "  ",
	} {
		t.Run(name, func(t *testing.T) {
			token, err := NewServiceToken(raw)
			if !errors.Is(err, ErrServiceTokenTooShort) {
				t.Fatalf("NewServiceToken() error = %v, want ErrServiceTokenTooShort", err)
			}
			if token != nil {
				t.Fatalf("NewServiceToken() = %v, want nil", token)
			}
		})
	}
	if _, err := NewServiceToken(strings.Repeat("a", MinServiceTokenBytes)); err != nil {
		t.Fatalf("NewServiceToken() of exactly %d bytes: %v", MinServiceTokenBytes, err)
	}
}
