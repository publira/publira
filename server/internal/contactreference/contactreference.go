// Package contactreference generates and reads the reference of a contact
// message: the code a reader quotes to name the message they sent.
//
// A reference is made to be read aloud, written down, and passed on, so it
// names a message and grants nothing. It is a value of its own rather than the
// message's public ID, which the inbound mail address of the message carries:
// whoever knows that one can write into the exchange.
package contactreference

import (
	"crypto/rand"
	"fmt"
	"strings"
)

const (
	// alphabet is Crockford's Base32, which leaves out I, L, O, and U. Its 32
	// characters are what lets New map a random byte to one without bias.
	alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

	// length is how many characters a reference has beside its separator. At 50
	// bits, a tenant holding a million messages meets a collision about once in
	// a billion more, so a collision fails the write instead of being retried.
	length = 10

	groupSize = length / 2
)

// New draws a reference, in the form it is stored and shown in: 7K3MA-9QXTB.
func New() (string, error) {
	raw := make([]byte, length)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("generate contact reference: %w", err)
	}
	for i, b := range raw {
		raw[i] = alphabet[int(b)%len(alphabet)]
	}
	return format(string(raw)), nil
}

// Parse reads a reference as a person typed it and answers it in the form New
// does, or reports false for anything that is not one. Case, spaces, and
// hyphens are ignored, and the letters the alphabet leaves out are read as the
// digits they are mistaken for: O as 0, I and L as 1.
func Parse(typed string) (string, bool) {
	var characters strings.Builder
	for _, r := range strings.ToUpper(typed) {
		switch r {
		case ' ', '-', '\t', '\n', '\r':
			continue
		case 'O':
			r = '0'
		case 'I', 'L':
			r = '1'
		}
		if !strings.ContainsRune(alphabet, r) || characters.Len() == length {
			return "", false
		}
		characters.WriteRune(r)
	}
	if characters.Len() != length {
		return "", false
	}
	return format(characters.String()), true
}

func format(characters string) string {
	return characters[:groupSize] + "-" + characters[groupSize:]
}
