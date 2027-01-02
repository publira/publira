package auth

import (
	"errors"
	"fmt"
	"unicode/utf8"

	"github.com/publira/publira/server/internal/emailaddress"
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
	// ErrPasswordTooCommon refuses a password that is among the first a guesser
	// tries: one of the most common passwords, or the account's own email
	// address.
	ErrPasswordTooCommon = errors.New("password must not be a commonly used password or the account's email address")
)

// CheckNewPassword refuses a password that the account of email may not be
// given, with [ErrPasswordTooShort], [ErrPasswordTooLong], or
// [ErrPasswordTooCommon]. Every path that sets a password calls it before
// [HashPassword], so the length a caller is refused for is reported as the
// caller's mistake rather than failing inside bcrypt.
//
// email is "" only where the account is not known yet, and the path then calls
// it again once it is.
//
// It is not called on a password typed to sign in or to confirm the one an
// account already holds: an account given its password before this rule
// existed still has to be able to prove it.
func CheckNewPassword(password, email string) error {
	if utf8.RuneCountInString(password) < MinPasswordLength {
		return ErrPasswordTooShort
	}
	if len(password) > MaxPasswordBytes {
		return ErrPasswordTooLong
	}
	if isCommonPassword(password) || emailaddress.Normalize(password) == emailaddress.Normalize(email) {
		return ErrPasswordTooCommon
	}
	return nil
}
