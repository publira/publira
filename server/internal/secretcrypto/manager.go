package secretcrypto

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	envelopePrefix = "enc"
	envelopeV1     = "v1"
	envelopeV2     = "v2"
	separator      = ":"

	// EnvelopeV1Prefix starts every value sealed unbound to what it is stored
	// for, as releases before bound envelopes sealed every value.
	// [Manager.DecryptString] still opens one until the install records that
	// it holds none, and a save or publiractl db reseal seals it again as v2.
	EnvelopeV1Prefix = envelopePrefix + separator + envelopeV1 + separator
	// EnvelopeV2Prefix starts every value sealed for a [Binding], which only
	// that binding opens.
	EnvelopeV2Prefix = envelopePrefix + separator + envelopeV2 + separator
	// EnvelopePrefix starts every envelope of either version, so a search for
	// it finds every sealed value a column or a document holds.
	EnvelopePrefix = envelopePrefix + separator + "v"
)

var (
	ErrEmptyKeySet       = errors.New("secretcrypto: at least one key is required")
	ErrPrimaryKeyMissing = errors.New("secretcrypto: primary key id is required")
	ErrUnknownPrimaryKey = errors.New("secretcrypto: primary key id is not present in key set")
	ErrUnknownKey        = errors.New("secretcrypto: unknown key id")
	ErrInvalidCiphertext = errors.New("secretcrypto: invalid ciphertext envelope")
	ErrDecryptFailed     = errors.New("secretcrypto: decrypt failed")
	ErrUnavailable       = errors.New("secretcrypto: manager is not configured")
	ErrNoPurpose         = errors.New("secretcrypto: a binding names no purpose")
	// ErrUnboundRefused is a v1 envelope opened on an install that records
	// every value it stores as sealed in a v2 envelope, where a v1 envelope can
	// only have been written in from somewhere else.
	ErrUnboundRefused = errors.New("secretcrypto: a v1 envelope is refused once every stored value is sealed as v2")
	// ErrUnboundUndecided is a v1 envelope refused because whether the install
	// refuses them could not be read. Unlike the other errors, it is not the
	// value's own: the same value may open once the question is answered, so a
	// caller that would give up on a value that does not open retries instead.
	ErrUnboundUndecided = errors.New("secretcrypto: could not read whether v1 envelopes are refused")
)

// UnboundRefusal reports whether the install refuses v1 envelopes, which it
// does once it records that every value it stores is sealed as v2.
type UnboundRefusal func(ctx context.Context) (bool, error)

const (
	// unboundRecheck is how long a v1 envelope opens on the last answer that
	// the install has not refused them yet, so an install still holding them
	// asks once a minute rather than once for every value it opens, and an
	// install that has just refused them does so within a minute without a
	// restart.
	unboundRecheck = time.Minute
	// unboundTimeout bounds the question, which [Manager.DecryptString] asks
	// with no context of its caller's to bound it by.
	unboundTimeout = 5 * time.Second
)

type Manager struct {
	primaryKeyID string
	aeadByKeyID  map[string]cipher.AEAD
	unbound      unboundGate
}

// unboundGate decides whether a v1 envelope opens. A refusal, once given,
// stands for as long as the process runs: an install refuses v1 envelopes
// only once it holds none, and seals nothing as v1 again.
type unboundGate struct {
	mu      sync.Mutex
	refusal UnboundRefusal
	refused bool
	// openUntil is when the last answer that v1 envelopes open runs out.
	openUntil time.Time
}

// RefuseUnboundWhen has [Manager.DecryptString] refuse a v1 envelope once
// refusal reports that the install refuses them. Without it, a v1 envelope
// opens as it did before. On a nil Manager, which opens nothing, it does
// nothing.
func (m *Manager) RefuseUnboundWhen(refusal UnboundRefusal) {
	if m == nil {
		return
	}
	m.unbound.mu.Lock()
	defer m.unbound.mu.Unlock()
	m.unbound.refusal = refusal
	m.unbound.openUntil = time.Time{}
}

// admitUnbound reports whether a v1 envelope may be opened: nil while the
// install has not refused them, and [ErrUnboundRefused] once it has. A
// failure to ask refuses it too, since what it would open may be a value
// written in from somewhere else.
func (g *unboundGate) admitUnbound() error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.refused {
		return ErrUnboundRefused
	}
	if g.refusal == nil || time.Now().Before(g.openUntil) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), unboundTimeout)
	defer cancel()
	refused, err := g.refusal(ctx)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnboundUndecided, err)
	}
	if refused {
		g.refused = true
		return ErrUnboundRefused
	}
	g.openUntil = time.Now().Add(unboundRecheck)
	return nil
}

func NewManager(keys map[string][]byte, primaryKeyID string) (*Manager, error) {
	if len(keys) == 0 {
		return nil, ErrEmptyKeySet
	}
	primaryKeyID = strings.TrimSpace(primaryKeyID)
	if primaryKeyID == "" {
		return nil, ErrPrimaryKeyMissing
	}

	aeadByKeyID := make(map[string]cipher.AEAD, len(keys))
	for keyID, key := range keys {
		trimmedKeyID := strings.TrimSpace(keyID)
		if trimmedKeyID == "" {
			return nil, fmt.Errorf("secretcrypto: key id must not be empty")
		}
		block, err := aes.NewCipher(key)
		if err != nil {
			return nil, fmt.Errorf("secretcrypto: key %q is invalid: %w", trimmedKeyID, err)
		}
		aead, err := cipher.NewGCM(block)
		if err != nil {
			return nil, fmt.Errorf("secretcrypto: failed to create gcm for key %q: %w", trimmedKeyID, err)
		}
		aeadByKeyID[trimmedKeyID] = aead
	}

	if _, ok := aeadByKeyID[primaryKeyID]; !ok {
		return nil, ErrUnknownPrimaryKey
	}

	return &Manager{
		primaryKeyID: primaryKeyID,
		aeadByKeyID:  aeadByKeyID,
	}, nil
}

// EncryptString seals plaintext with the primary key in a v2 envelope bound
// to b, which only DecryptString given the same binding opens.
func (m *Manager) EncryptString(b Binding, plaintext string) (string, error) {
	if m == nil {
		return "", ErrUnavailable
	}
	if b.Purpose == "" {
		return "", ErrNoPurpose
	}
	aead := m.aeadByKeyID[m.primaryKeyID]
	nonce := make([]byte, aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("secretcrypto: failed to create nonce: %w", err)
	}
	return m.seal(envelopeV2, b, nonce, plaintext), nil
}

func (m *Manager) seal(version string, b Binding, nonce []byte, plaintext string) string {
	aead := m.aeadByKeyID[m.primaryKeyID]
	var additionalData []byte
	if version == envelopeV2 {
		additionalData = b.additionalData(m.primaryKeyID)
	}
	ciphertext := aead.Seal(nil, nonce, []byte(plaintext), additionalData)
	return strings.Join([]string{
		envelopePrefix,
		version,
		m.primaryKeyID,
		base64.RawURLEncoding.EncodeToString(nonce),
		base64.RawURLEncoding.EncodeToString(ciphertext),
	}, separator)
}

// DecryptString opens value, sealed for b, with whichever configured key
// sealed it, and returns a value that is no envelope as it is. A v2 envelope
// sealed for any other binding does not open, and neither does a v1 envelope
// once the install refuses them, as [Manager.RefuseUnboundWhen] asks.
func (m *Manager) DecryptString(b Binding, value string) (string, error) {
	if !IsEncryptedEnvelope(value) {
		return value, nil
	}
	if m == nil {
		return "", ErrUnavailable
	}
	if b.Purpose == "" {
		return "", ErrNoPurpose
	}

	parts := strings.Split(value, separator)
	if len(parts) != 5 || parts[0] != envelopePrefix {
		return "", ErrInvalidCiphertext
	}
	version := parts[1]
	var additionalData []byte
	switch version {
	case envelopeV1:
		if err := m.unbound.admitUnbound(); err != nil {
			return "", err
		}
	case envelopeV2:
		additionalData = b.additionalData(parts[2])
	default:
		return "", ErrInvalidCiphertext
	}

	keyID := parts[2]
	aead, ok := m.aeadByKeyID[keyID]
	if !ok {
		return "", fmt.Errorf("%w: %s", ErrUnknownKey, keyID)
	}

	nonce, err := base64.RawURLEncoding.DecodeString(parts[3])
	if err != nil {
		return "", ErrInvalidCiphertext
	}
	if len(nonce) != aead.NonceSize() {
		return "", ErrInvalidCiphertext
	}

	ciphertext, err := base64.RawURLEncoding.DecodeString(parts[4])
	if err != nil {
		return "", ErrInvalidCiphertext
	}

	plaintext, err := aead.Open(nil, nonce, ciphertext, additionalData)
	if err != nil {
		return "", ErrDecryptFailed
	}
	return string(plaintext), nil
}

// IsEncryptedEnvelope reports whether value is an envelope of either
// version.
func IsEncryptedEnvelope(value string) bool {
	return strings.HasPrefix(value, EnvelopeV1Prefix) || strings.HasPrefix(value, EnvelopeV2Prefix)
}

// EnvelopeKeyID is the ID of the key an envelope names as the one that sealed
// it, and false for a value that names none.
func EnvelopeKeyID(value string) (string, bool) {
	if !IsEncryptedEnvelope(value) {
		return "", false
	}
	parts := strings.Split(value, separator)
	if len(parts) != 5 || parts[2] == "" {
		return "", false
	}
	return parts[2], true
}

// EncryptedWithPrimary reports whether value is a v2 envelope sealed with the
// primary key, so that re-storing its plaintext would write nothing a key
// rotation still needs rewritten. A v1 envelope never is, whichever key sealed
// it: sealing it again is what binds it to what it is stored for.
func (m *Manager) EncryptedWithPrimary(value string) bool {
	if m == nil || !strings.HasPrefix(value, EnvelopeV2Prefix) {
		return false
	}
	parts := strings.Split(value, separator)
	return len(parts) == 5 && parts[2] == m.primaryKeyID
}

func (m *Manager) KeyIDs() []string {
	ids := make([]string, 0, len(m.aeadByKeyID))
	for keyID := range m.aeadByKeyID {
		ids = append(ids, keyID)
	}
	sort.Strings(ids)
	return ids
}

func (m *Manager) PrimaryKeyID() string {
	return m.primaryKeyID
}
