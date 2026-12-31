package secretcrypto

import (
	"errors"
	"testing"
)

func TestDecryptStringRefusesAValueThatIsNotSealed(t *testing.T) {
	mgr := newManager(t)
	for _, value := range []string{"plain-text", "", " ", "enc", "encrypted"} {
		if got, err := mgr.DecryptString(testBinding, value); !errors.Is(err, ErrPlaintextRefused) || got != "" {
			t.Fatalf("DecryptString(%q) = %q, %v; want ErrPlaintextRefused", value, got, err)
		}
	}
}

// An envelope of a later release is sealed, and publiractl db reseal leaves it
// as it is, so it is not answered as a value that command would seal.
func TestDecryptStringRefusesAnEnvelopeOfALaterRelease(t *testing.T) {
	mgr := newManager(t)
	const later = "enc:v3:k1:nonce:ciphertext"
	if got, err := mgr.DecryptString(testBinding, later); !errors.Is(err, ErrInvalidCiphertext) || got != "" {
		t.Fatalf("DecryptString(%q) = %q, %v; want ErrInvalidCiphertext", later, got, err)
	}
}
