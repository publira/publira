package config

import (
	"encoding/base64"
	"fmt"
	"os"
	"strings"

	"github.com/publira/publira/server/internal/secretenv"
)

type Config struct {
	Encryption Encryption
}

type Encryption struct {
	PrimaryKeyID string
	Keys         map[string][]byte
}

func New() (*Config, error) {
	encryptionCfg, err := parseEncryption()
	if err != nil {
		return nil, err
	}
	return &Config{Encryption: encryptionCfg}, nil
}

// parseEncryption reads the keys from the file
// PUBLIRA_SECRET_ENCRYPTION_KEYS_FILE names, or from
// PUBLIRA_SECRET_ENCRYPTION_KEYS. The primary key's ID is no secret, so it is
// read from its variable alone.
func parseEncryption() (Encryption, error) {
	rawKeys, err := secretenv.Lookup("PUBLIRA_SECRET_ENCRYPTION_KEYS")
	if err != nil {
		return Encryption{}, err
	}
	primaryKeyID := strings.TrimSpace(os.Getenv("PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID"))

	if rawKeys == "" && primaryKeyID == "" {
		return Encryption{}, nil
	}
	if rawKeys == "" {
		return Encryption{}, fmt.Errorf("PUBLIRA_SECRET_ENCRYPTION_KEYS is required when PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID is set")
	}
	if primaryKeyID == "" {
		return Encryption{}, fmt.Errorf("PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID is required when PUBLIRA_SECRET_ENCRYPTION_KEYS is set")
	}

	keys := make(map[string][]byte)
	positions := make(map[string]int)
	for i, entry := range strings.Split(rawKeys, ",") {
		position := i + 1
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}

		// An entry missing its key id or its key may be nothing but the key, so
		// these errors name the entry by its position and quote none of it. The
		// key id is quoted only once both halves are present.
		keyID, encodedKey, found := strings.Cut(entry, ":")
		if !found {
			return Encryption{}, fmt.Errorf("entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS is not in key-id:base64key form", position)
		}
		keyID = strings.TrimSpace(keyID)
		encodedKey = strings.TrimSpace(encodedKey)
		if keyID == "" {
			return Encryption{}, fmt.Errorf("entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS has no key id", position)
		}
		if encodedKey == "" {
			return Encryption{}, fmt.Errorf("entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS has no key", position)
		}

		if previous, ok := positions[keyID]; ok {
			return Encryption{}, fmt.Errorf("key id %q appears in both entry %d and entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS", keyID, previous, position)
		}

		decodedKey, ok := decodeKey(encodedKey)
		if !ok {
			return Encryption{}, fmt.Errorf("invalid base64 key for %q in entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS: want standard or URL-safe Base64, with or without padding", keyID, position)
		}

		keyLen := len(decodedKey)
		if keyLen != 16 && keyLen != 24 && keyLen != 32 {
			return Encryption{}, fmt.Errorf("invalid key length for %q in entry %d of PUBLIRA_SECRET_ENCRYPTION_KEYS: %d", keyID, position, keyLen)
		}
		keys[keyID] = decodedKey
		positions[keyID] = position
	}

	if len(keys) == 0 {
		return Encryption{}, fmt.Errorf("PUBLIRA_SECRET_ENCRYPTION_KEYS is required")
	}
	if _, ok := keys[primaryKeyID]; !ok {
		return Encryption{}, fmt.Errorf("PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID %q is not present in PUBLIRA_SECRET_ENCRYPTION_KEYS", primaryKeyID)
	}

	return Encryption{
		PrimaryKeyID: primaryKeyID,
		Keys:         keys,
	}, nil
}

// keyEncodings are the forms a key is accepted in. Their order does not
// matter: no string decodes to different bytes in two of them, since the
// alphabets differ only in their last two characters and padding only ends a
// string.
var keyEncodings = []*base64.Encoding{
	base64.RawURLEncoding,
	base64.URLEncoding,
	base64.RawStdEncoding,
	base64.StdEncoding,
}

// decodeKey decodes a key in any of keyEncodings.
func decodeKey(encodedKey string) ([]byte, bool) {
	for _, encoding := range keyEncodings {
		if decoded, err := encoding.DecodeString(encodedKey); err == nil {
			return decoded, true
		}
	}
	return nil, false
}
