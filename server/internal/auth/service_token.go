package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"strings"
)

// MinServiceTokenBytes is the shortest service token accepted. The token is
// the only credential the API checks for what it unlocks, so it has to resist
// being guessed by anyone who reaches the listener: 32 bytes is what
// `publiractl env generate` writes, and the floor PUBLIRA_AUTH_JWT_SECRET
// keeps for the same reason.
const MinServiceTokenBytes = 32

// ErrServiceTokenTooShort reports a token under [MinServiceTokenBytes], for
// the caller to name the variable it came from.
var ErrServiceTokenTooShort = fmt.Errorf("must be at least %d bytes", MinServiceTokenBytes)

// ServiceToken is the shared secret the web apps present as a bearer when
// they call an API as themselves rather than on an operator's behalf. A nil
// one accepts nothing, which is what a deployment that sets no token gets.
type ServiceToken struct {
	digest [sha256.Size]byte
}

// NewServiceToken answers nil for an empty raw value, and
// [ErrServiceTokenTooShort] for one under [MinServiceTokenBytes] once the
// white space around it is dropped.
func NewServiceToken(raw string) (*ServiceToken, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	// len() on a string counts UTF-8 bytes, which is what the digest takes.
	if len(raw) < MinServiceTokenBytes {
		return nil, ErrServiceTokenTooShort
	}
	return &ServiceToken{digest: sha256.Sum256([]byte(raw))}, nil
}

// Matches compares digests rather than the values themselves, so the time it
// takes does not depend on the length of either.
func (t *ServiceToken) Matches(bearer string) bool {
	if t == nil {
		return false
	}
	digest := sha256.Sum256([]byte(bearer))
	return subtle.ConstantTimeCompare(digest[:], t.digest[:]) == 1
}
