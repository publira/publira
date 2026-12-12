package auth

import (
	"errors"
	"strings"
	"testing"
)

func TestCheckNewPassword(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		password string
		want     error
	}{
		{name: "one character", password: "a", want: ErrPasswordTooShort},
		{name: "one short of the minimum", password: strings.Repeat("a", MinPasswordLength-1), want: ErrPasswordTooShort},
		{name: "the minimum", password: strings.Repeat("a", MinPasswordLength)},
		// Eight characters of three bytes each: counted in characters, not bytes.
		{name: "the minimum outside ASCII", password: strings.Repeat("あ", MinPasswordLength)},
		{name: "seven characters outside ASCII", password: strings.Repeat("あ", MinPasswordLength-1), want: ErrPasswordTooShort},
		{name: "bcrypt's ceiling", password: strings.Repeat("a", MaxPasswordBytes)},
		{name: "one byte past bcrypt's ceiling", password: strings.Repeat("a", MaxPasswordBytes+1), want: ErrPasswordTooLong},
		// 25 characters of three bytes each are 75 bytes.
		{name: "past the ceiling in bytes, not in characters", password: strings.Repeat("あ", 25), want: ErrPasswordTooLong},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if err := CheckNewPassword(tt.password); !errors.Is(err, tt.want) {
				t.Fatalf("CheckNewPassword() = %v, want %v", err, tt.want)
			}
		})
	}
}

// Every password CheckNewPassword accepts is one HashPassword can hash, so a
// path that checks first never fails inside bcrypt.
func TestCheckNewPasswordAcceptsOnlyWhatHashPasswordHashes(t *testing.T) {
	t.Parallel()

	for _, password := range []string{
		strings.Repeat("a", MaxPasswordBytes),
		strings.Repeat("a", MaxPasswordBytes+1),
	} {
		accepted := CheckNewPassword(password) == nil
		_, err := HashPassword(password)
		if hashed := err == nil; accepted != hashed {
			t.Errorf("%d bytes: CheckNewPassword accepts = %v, HashPassword hashes = %v (%v)", len(password), accepted, hashed, err)
		}
	}
}
