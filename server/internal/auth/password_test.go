package auth

import (
	"errors"
	"strings"
	"testing"
)

func TestCheckNewPassword(t *testing.T) {
	t.Parallel()

	const email = "someone@example.com"
	tests := []struct {
		name     string
		password string
		want     error
	}{
		{name: "one character", password: "a", want: ErrPasswordTooShort},
		{name: "one short of the minimum", password: strings.Repeat("a", MinPasswordLength-1), want: ErrPasswordTooShort},
		{name: "the minimum", password: "kq7mzr2w"},
		// Eight characters of three bytes each: counted in characters, not bytes.
		{name: "the minimum outside ASCII", password: strings.Repeat("あ", MinPasswordLength)},
		{name: "seven characters outside ASCII", password: strings.Repeat("あ", MinPasswordLength-1), want: ErrPasswordTooShort},
		{name: "bcrypt's ceiling", password: strings.Repeat("a", MaxPasswordBytes)},
		{name: "one byte past bcrypt's ceiling", password: strings.Repeat("a", MaxPasswordBytes+1), want: ErrPasswordTooLong},
		// 25 characters of three bytes each are 75 bytes.
		{name: "past the ceiling in bytes, not in characters", password: strings.Repeat("あ", 25), want: ErrPasswordTooLong},
		{name: "a common password", password: "password", want: ErrPasswordTooCommon},
		{name: "a common password of digits", password: "12345678", want: ErrPasswordTooCommon},
		{name: "a common password in another case", password: "PassWord", want: ErrPasswordTooCommon},
		{name: "a common password with more to it", password: "password of someone"},
		{name: "the account's address", password: email, want: ErrPasswordTooCommon},
		{name: "the account's address in another case", password: "Someone@Example.com", want: ErrPasswordTooCommon},
		{name: "another address", password: "someone-else@example.com"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if err := CheckNewPassword(tt.password, email); !errors.Is(err, tt.want) {
				t.Fatalf("CheckNewPassword() = %v, want %v", err, tt.want)
			}
		})
	}
}

// An entry the lookup or the length rule never reaches would be dead weight in
// the binary.
func TestCommonPasswordsAreLowercasedAndMeetTheLengthRule(t *testing.T) {
	t.Parallel()

	passwords := commonPasswords()
	if got, want := len(passwords), 10_000; got != want {
		t.Fatalf("passwords on the list = %d, want %d", got, want)
	}
	for password := range passwords {
		if err := CheckNewPassword(password, ""); !errors.Is(err, ErrPasswordTooCommon) {
			t.Errorf("CheckNewPassword(%q) = %v, want %v", password, err, ErrPasswordTooCommon)
		}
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
		accepted := CheckNewPassword(password, "") == nil
		_, err := HashPassword(password)
		if hashed := err == nil; accepted != hashed {
			t.Errorf("%d bytes: CheckNewPassword accepts = %v, HashPassword hashes = %v (%v)", len(password), accepted, hashed, err)
		}
	}
}
