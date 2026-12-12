// Package secretcryptotest seals values the way releases before bound
// envelopes stored them, so a test can hand the code a database those
// releases left behind.
package secretcryptotest

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"strings"

	"github.com/publira/publira/server/internal/secretcrypto"
)

// V1Sealer seals every value in a v1 envelope with one key, bound to nothing.
// It satisfies the EncryptString half of [*secretcrypto.Manager], and ignores
// the binding it is given, as those releases had none to give.
type V1Sealer struct {
	KeyID string
	Key   []byte
}

// EncryptString seals plaintext in a v1 envelope: AES-GCM under s.Key, with
// no additional data.
func (s V1Sealer) EncryptString(_ secretcrypto.Binding, plaintext string) (string, error) {
	block, err := aes.NewCipher(s.Key)
	if err != nil {
		return "", err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return strings.Join([]string{
		"enc", "v1", s.KeyID,
		base64.RawURLEncoding.EncodeToString(nonce),
		base64.RawURLEncoding.EncodeToString(aead.Seal(nil, nonce, []byte(plaintext), nil)),
	}, ":"), nil
}
