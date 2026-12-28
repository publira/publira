package config

import (
	"bytes"
	"encoding/hex"
	"errors"
	"io/fs"
	"maps"
	"path/filepath"
	"strings"
	"testing"
)

const testEncryptionKey = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"

// setEncryptionEnv sets every variable New reads, so that a test does not depend
// on the ones the shell running it exports.
func setEncryptionEnv(t *testing.T, keys, primaryKeyID string) {
	t.Helper()
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_KEYS", keys)
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_KEYS_FILE", "")
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID", primaryKeyID)
}

func TestNew_NoEncryptionVariables(t *testing.T) {
	setEncryptionEnv(t, "", "")

	cfg, err := New()
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if cfg.Encryption.PrimaryKeyID != "" || len(cfg.Encryption.Keys) != 0 {
		t.Fatalf("Encryption = %+v, want no keys", cfg.Encryption)
	}
}

func TestNew_UnreadableEncryptionKeysFile(t *testing.T) {
	setEncryptionEnv(t, "", "k1")
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_KEYS_FILE", filepath.Join(t.TempDir(), "missing"))

	_, err := New()
	if !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("err = %v, want %v", err, fs.ErrNotExist)
	}
}

func TestNew_MissingEncryptionKeys(t *testing.T) {
	setEncryptionEnv(t, "", "k1")

	_, err := New()
	if want := "PUBLIRA_SECRET_ENCRYPTION_KEYS is required when PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID is set"; err == nil || err.Error() != want {
		t.Fatalf("err = %v, want %q", err, want)
	}
}

func TestNew_MissingPrimaryEncryptionKeyID(t *testing.T) {
	setEncryptionEnv(t, "k1:"+testEncryptionKey, "")

	_, err := New()
	if want := "PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID is required when PUBLIRA_SECRET_ENCRYPTION_KEYS is set"; err == nil || err.Error() != want {
		t.Fatalf("err = %v, want %q", err, want)
	}
}

func TestNew_InvalidPrimaryEncryptionKeyID(t *testing.T) {
	setEncryptionEnv(t, "k1:"+testEncryptionKey, "k2")

	_, err := New()
	if err == nil || !strings.Contains(err.Error(), "PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID") {
		t.Fatalf("err = %v, want PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID error", err)
	}
}

func TestNew_InvalidEncryptionKeyLength(t *testing.T) {
	setEncryptionEnv(t, "k1:Zm9v", "k1")

	_, err := New()
	if err == nil || !strings.Contains(err.Error(), "invalid key length") {
		t.Fatalf("err = %v, want invalid key length", err)
	}
}

func TestNew_MalformedEncryptionKeysNeverQuoteAKey(t *testing.T) {
	const otherKey = "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI"
	const shortKey = "AwMDAwMDAwMDAwMDAwMDAwMDAwM"
	const aes128Key = "BAQEBAQEBAQEBAQEBAQEBA"
	const notBase64 = "c2VjcmV0!c2VjcmV0"

	tests := []struct {
		name    string
		keys    string
		want    string
		secrets []string
	}{
		{
			name:    "bare key",
			keys:    testEncryptionKey,
			want:    "entry 1 of PUBLIRA_SECRET_ENCRYPTION_KEYS is not in key-id:base64key form",
			secrets: []string{testEncryptionKey},
		},
		{
			name:    "bare key after a valid entry",
			keys:    "k1:" + testEncryptionKey + "," + otherKey,
			want:    "entry 2 of PUBLIRA_SECRET_ENCRYPTION_KEYS is not in key-id:base64key form",
			secrets: []string{testEncryptionKey, otherKey},
		},
		{
			name:    "empty key id",
			keys:    ":" + testEncryptionKey,
			want:    "entry 1 of PUBLIRA_SECRET_ENCRYPTION_KEYS has no key id",
			secrets: []string{testEncryptionKey},
		},
		{
			name:    "blank key id",
			keys:    "k1:" + otherKey + ",  :" + testEncryptionKey,
			want:    "entry 2 of PUBLIRA_SECRET_ENCRYPTION_KEYS has no key id",
			secrets: []string{testEncryptionKey, otherKey},
		},
		{
			name:    "key followed by a colon",
			keys:    testEncryptionKey + ":",
			want:    "entry 1 of PUBLIRA_SECRET_ENCRYPTION_KEYS has no key",
			secrets: []string{testEncryptionKey},
		},
		{
			name:    "key that is not base64",
			keys:    "k1:" + notBase64,
			want:    `invalid base64 key for "k1" in entry 1 of PUBLIRA_SECRET_ENCRYPTION_KEYS: want standard or URL-safe Base64, with or without padding`,
			secrets: []string{notBase64},
		},
		{
			name:    "key of the wrong length",
			keys:    "k1:" + shortKey,
			want:    `invalid key length for "k1" in entry 1 of PUBLIRA_SECRET_ENCRYPTION_KEYS: 20`,
			secrets: []string{shortKey},
		},
		{
			name:    "duplicated key id",
			keys:    "k1:" + testEncryptionKey + ",k2:" + aes128Key + ",k1:" + otherKey,
			want:    `key id "k1" appears in both entry 1 and entry 3 of PUBLIRA_SECRET_ENCRYPTION_KEYS`,
			secrets: []string{testEncryptionKey, aes128Key, otherKey},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setEncryptionEnv(t, tt.keys, "k1")

			_, err := New()
			if err == nil {
				t.Fatal("New succeeded, want an error")
			}
			if err.Error() != tt.want {
				t.Fatalf("err = %q, want %q", err, tt.want)
			}
			for _, secret := range tt.secrets {
				// Any run of eight characters is enough to narrow a key down, so
				// no window of a key may appear in the error.
				for i := 0; i+8 <= len(secret); i++ {
					if window := secret[i : i+8]; strings.Contains(err.Error(), window) {
						t.Fatalf("err = %q contains %q from a configured key", err, window)
					}
				}
			}
		})
	}
}

func TestNew_EncryptionKeysSkipEmptyEntries(t *testing.T) {
	setEncryptionEnv(t, " ,k1:"+testEncryptionKey+",,k2:AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI, ", "k2")

	cfg, err := New()
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	want := map[string][]byte{
		"k1": bytes.Repeat([]byte{1}, 32),
		"k2": bytes.Repeat([]byte{2}, 32),
	}
	if !maps.EqualFunc(cfg.Encryption.Keys, want, bytes.Equal) {
		t.Fatalf("Keys = %x, want %x", cfg.Encryption.Keys, want)
	}
	if cfg.Encryption.PrimaryKeyID != "k2" {
		t.Fatalf("PrimaryKeyID = %q, want %q", cfg.Encryption.PrimaryKeyID, "k2")
	}
}

func TestNew_EncryptionKeysOfOnlyEmptyEntries(t *testing.T) {
	setEncryptionEnv(t, " , ,", "k1")

	_, err := New()
	if want := "PUBLIRA_SECRET_ENCRYPTION_KEYS is required"; err == nil || err.Error() != want {
		t.Fatalf("err = %v, want %q", err, want)
	}
}

func TestNew_EncryptionKeyInEveryBase64Form(t *testing.T) {
	// The key's bytes spell out every character the standard and URL-safe
	// alphabets disagree on, and its length leaves one padding character.
	want, err := hex.DecodeString("fbefbefffffffbefbefffffffbefbefffffffbefbefffffffbefbefffffffbef")
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name string
		key  string
	}{
		{name: "standard with padding", key: "++++////++++////++++////++++////++++////++8="},
		{name: "standard without padding", key: "++++////++++////++++////++++////++++////++8"},
		{name: "URL-safe with padding", key: "----____----____----____----____----____--8="},
		{name: "URL-safe without padding", key: "----____----____----____----____----____--8"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setEncryptionEnv(t, "k1:"+tt.key, "k1")

			cfg, err := New()
			if err != nil {
				t.Fatalf("New: %v", err)
			}
			if got := cfg.Encryption.Keys["k1"]; !bytes.Equal(got, want) {
				t.Fatalf("Keys[k1] = %x, want %x", got, want)
			}
		})
	}
}
