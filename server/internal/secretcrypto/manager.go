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
	// [Manager.DecryptString] refuses one, and a save or publiractl db reseal
	// seals it again as v2.
	EnvelopeV1Prefix = envelopePrefix + separator + envelopeV1 + separator
	// EnvelopeV2Prefix starts every value sealed for a [Binding], which only
	// that binding opens.
	EnvelopeV2Prefix = envelopePrefix + separator + envelopeV2 + separator
	// EnvelopePrefix starts every envelope, one of a version only a later
	// release knows included.
	EnvelopePrefix = envelopePrefix + separator
)

var (
	ErrEmptyKeySet       = errors.New("secretcrypto: at least one key is required")
	ErrPrimaryKeyMissing = errors.New("secretcrypto: primary key id is required")
	ErrUnknownPrimaryKey = errors.New("secretcrypto: primary key id is not present in key set")
	ErrUnknownKey        = errors.New("secretcrypto: unknown key id")
	ErrInvalidCiphertext = errors.New("secretcrypto: invalid ciphertext envelope")
	ErrDecryptFailed     = errors.New("secretcrypto: decrypt failed")
	ErrNoPurpose         = errors.New("secretcrypto: a binding names no purpose")
	// ErrUnavailable is a secret to seal or open in a process started without
	// the encryption keys. An API handler answers a caller with its text.
	ErrUnavailable = errors.New("secret manager is not configured")
	// ErrUnboundRefused is a v1 envelope, which names nothing it was sealed
	// for, so nothing tells a value stored where it is by an earlier release
	// from one copied there from another row.
	ErrUnboundRefused = errors.New("secretcrypto: a v1 envelope is refused until publiractl db reseal seals it again")
	// ErrPlaintextRefused is a value in no envelope, opened on an install that
	// records every value it stores as sealed.
	ErrPlaintextRefused = errors.New("secretcrypto: a value that is not sealed is refused once every stored value is sealed")
	// ErrPlaintextUndecided is a value in no envelope refused because whether
	// the install refuses them could not be read. Unlike the other errors, it is
	// not the value's own: the same value may open once the question is
	// answered.
	ErrPlaintextUndecided = errors.New("secretcrypto: could not read whether values that are not sealed are refused")
)

// Refusal reports whether the install refuses values of one kind, which it
// does once it records that it stores none.
type Refusal func(ctx context.Context) (bool, error)

const (
	// refusalRecheck is how long a value opens on the last answer that the
	// install has not refused its kind yet, so an install still holding them
	// asks once a minute rather than once for every value it opens, and an
	// install that has just refused them does so within a minute without a
	// restart.
	refusalRecheck = time.Minute
	// refusalTimeout bounds the question, which [Manager.DecryptString] asks
	// with no context of its caller's to bound it by.
	refusalTimeout = 5 * time.Second
)

// SecretManager seals the secrets a package stores and opens them again.
// [*Manager] is one, and a nil SecretManager is a process started without the
// encryption keys, which [ErrUnavailable] reports.
//
// DecryptString decides whether a stored value that is no envelope opens, so
// a package that reads one need not check it with [IsEncryptedEnvelope]: a
// check of its own would refuse, before publiractl db reseal has sealed them,
// the values an earlier release stored unsealed, and DecryptString refuses
// every such value once it has. The packages that do check answer an error of
// their own.
type SecretManager interface {
	EncryptString(b Binding, plaintext string) (string, error)
	DecryptString(b Binding, value string) (string, error)
}

type Manager struct {
	primaryKeyID string
	aeadByKeyID  map[string]cipher.AEAD
	// plaintext admits a value in no envelope.
	plaintext refusalGate
}

// refusalGate decides whether a value of a kind an earlier release may have
// stored opens. A refusal, once given, stands for as long as the process runs:
// an install refuses a kind only once it holds none, and stores none again.
type refusalGate struct {
	mu      sync.Mutex
	refusal Refusal
	refused bool
	// openUntil is when the last answer that the values open runs out.
	openUntil time.Time
}

// RefusePlaintextWhen has [Manager.DecryptString] refuse a value in no
// envelope once refusal reports that the install refuses them. Without it,
// such a value is returned as it is. On a nil Manager, which opens nothing, it
// does nothing.
func (m *Manager) RefusePlaintextWhen(refusal Refusal) {
	if m != nil {
		m.plaintext.refuseWhen(refusal)
	}
}

func (g *refusalGate) refuseWhen(refusal Refusal) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.refusal = refusal
	g.openUntil = time.Time{}
}

// admit reports whether a value of the gate's kind may be opened: nil while
// the install has not refused them, and errRefused once it has. A failure to
// ask refuses it too, as errUndecided, since what it would open may be a value
// written in from somewhere else.
func (g *refusalGate) admit(errRefused, errUndecided error) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.refused {
		return errRefused
	}
	if g.refusal == nil || time.Now().Before(g.openUntil) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), refusalTimeout)
	defer cancel()
	refused, err := g.refusal(ctx)
	if err != nil {
		return fmt.Errorf("%w: %w", errUndecided, err)
	}
	if refused {
		g.refused = true
		return errRefused
	}
	g.openUntil = time.Now().Add(refusalRecheck)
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
// sealed it. A v2 envelope sealed for any other binding does not open, and no
// v1 envelope does. A value that is no envelope is returned as it is until the
// install refuses those, as [Manager.RefusePlaintextWhen] asks, an empty one
// included.
func (m *Manager) DecryptString(b Binding, value string) (string, error) {
	if m == nil {
		return "", ErrUnavailable
	}
	if b.Purpose == "" {
		return "", ErrNoPurpose
	}
	if !IsEncryptedEnvelope(value) {
		if err := m.plaintext.admit(ErrPlaintextRefused, ErrPlaintextUndecided); err != nil {
			return "", err
		}
		return value, nil
	}
	if strings.HasPrefix(value, EnvelopeV1Prefix) {
		return "", ErrUnboundRefused
	}
	return m.open(value, b.additionalData)
}

// DecryptUnbound opens value, a v1 envelope, with whichever configured key
// sealed it. It is for publiractl db reseal alone, which binds what it opens
// to where it is stored: anything else that opened a v1 envelope would accept
// one copied from another tenant's row.
func (m *Manager) DecryptUnbound(value string) (string, error) {
	if m == nil {
		return "", ErrUnavailable
	}
	if !strings.HasPrefix(value, EnvelopeV1Prefix) {
		return "", ErrInvalidCiphertext
	}
	return m.open(value, func(string) []byte { return nil })
}

// open opens an envelope of either version, whose additional data
// additionalData derives from the ID of the key that sealed it.
func (m *Manager) open(envelope string, additionalData func(keyID string) []byte) (string, error) {
	parts := strings.Split(envelope, separator)
	if len(parts) != 5 {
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

	plaintext, err := aead.Open(nil, nonce, ciphertext, additionalData(keyID))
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
