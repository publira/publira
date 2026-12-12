package auth

import (
	"fmt"
	"unicode/utf8"
)

// MinPasswordLength is the fewest characters a password set on any account
// may have. A character is a Unicode code point, so a password typed in a
// script outside ASCII meets the minimum with as many characters as one typed
// in ASCII does. Eight is the floor OWASP ASVS requires of every level; a
// longer passphrase stays welcome up to [MaxPasswordBytes].
const MinPasswordLength = 8

// MaxPasswordBytes is the longest password, in UTF-8 bytes, that bcrypt
// hashes: golang.org/x/crypto/bcrypt refuses anything longer rather than
// silently ignoring the rest. Measured in bytes, so a password written in a
// script that takes three bytes a character reaches it at 24 characters.
const MaxPasswordBytes = 72

var (
	// ErrPasswordTooShort refuses a password of fewer than [MinPasswordLength]
	// characters.
	ErrPasswordTooShort = fmt.Errorf("password must be at least %d characters", MinPasswordLength)
	// ErrPasswordTooLong refuses a password of more than [MaxPasswordBytes]
	// bytes, which bcrypt cannot hash.
	ErrPasswordTooLong = fmt.Errorf("password must be at most %d bytes", MaxPasswordBytes)
)

// CheckNewPassword refuses a password that an account may not be given, with
// [ErrPasswordTooShort] or [ErrPasswordTooLong]. Every path that sets a
// password calls it before [HashPassword], so the length a caller is refused
// for is reported as the caller's mistake rather than failing inside bcrypt.
//
// It is not called on a password typed to sign in or to confirm the one an
// account already holds: an account given its password before this rule
// existed still has to be able to prove it.
func CheckNewPassword(password string) error {
	if utf8.RuneCountInString(password) < MinPasswordLength {
		return ErrPasswordTooShort
	}
	if len(password) > MaxPasswordBytes {
		return ErrPasswordTooLong
	}
	return nil
}
