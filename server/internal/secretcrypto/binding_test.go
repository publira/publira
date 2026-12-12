package secretcrypto

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

var (
	tenantA = uuid.MustParse("01930000-0000-7000-8000-00000000000a")
	tenantB = uuid.MustParse("01930000-0000-7000-8000-00000000000b")
)

func boundManager(t *testing.T) *Manager {
	t.Helper()
	mgr, err := NewManager(map[string][]byte{"k1": fixedKey(1), "k2": fixedKey(2)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr.SealingBound()
}

// Until the release after this one, a value is sealed so that the release
// before, which opens v1 envelopes alone, can open it.
func TestEncryptStringSealsV1(t *testing.T) {
	mgr, err := NewManager(map[string][]byte{"k1": fixedKey(1)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	sealed, err := mgr.EncryptString(ForTenant(tenantA, PurposeWebhookSecret), "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if !strings.HasPrefix(sealed, EnvelopeV1Prefix) {
		t.Fatalf("EncryptString = %q, want a v1 envelope", sealed)
	}
}

// A v1 envelope is bound to nothing, so it opens whatever it is opened for.
func TestDecryptStringOpensV1ForAnyBinding(t *testing.T) {
	mgr, err := NewManager(map[string][]byte{"k1": fixedKey(1)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	sealed, err := mgr.EncryptString(ForTenant(tenantA, PurposeWebhookSecret), "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	for _, b := range []Binding{ForTenant(tenantA, PurposeWebhookSecret), ForTenant(tenantB, PurposeTOTP), ForPlatform(PurposePlatformSMTPPassword)} {
		if got, err := mgr.DecryptString(b, sealed); err != nil || got != "secret" {
			t.Fatalf("DecryptString(%+v) = %q, %v; want the secret", b, got, err)
		}
	}
}

func TestBoundEnvelopeOpensForItsBinding(t *testing.T) {
	mgr := boundManager(t)
	b := ForTenant(tenantA, PurposePaymentCredentials.Field("stripe", "secret_key"))
	sealed, err := mgr.EncryptString(b, "sk_live_secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if !strings.HasPrefix(sealed, EnvelopeV2Prefix) || !IsEncryptedEnvelope(sealed) {
		t.Fatalf("EncryptString = %q, want a v2 envelope", sealed)
	}
	if strings.Contains(sealed, "sk_live_secret") || strings.Contains(sealed, tenantA.String()) || strings.Contains(sealed, "stripe") {
		t.Fatalf("EncryptString = %q carries the plaintext or the binding", sealed)
	}
	if got, err := mgr.DecryptString(b, sealed); err != nil || got != "sk_live_secret" {
		t.Fatalf("DecryptString = %q, %v; want the secret", got, err)
	}
	if id, ok := EnvelopeKeyID(sealed); id != "k1" || !ok {
		t.Fatalf("EnvelopeKeyID = %q, %v; want k1", id, ok)
	}
	if !mgr.EncryptedWithPrimary(sealed) {
		t.Fatal("EncryptedWithPrimary = false for a v2 envelope sealed with the primary key")
	}
}

// A value copied into another tenant's row, another column, or another field
// does not open there.
func TestBoundEnvelopeDoesNotOpenForAnotherBinding(t *testing.T) {
	mgr := boundManager(t)
	b := ForTenant(tenantA, PurposePaymentCredentials.Field("stripe", "secret_key"))
	sealed, err := mgr.EncryptString(b, "sk_live_secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	for name, other := range map[string]Binding{
		"another tenant":   ForTenant(tenantB, PurposePaymentCredentials.Field("stripe", "secret_key")),
		"the platform":     ForPlatform(PurposePaymentCredentials.Field("stripe", "secret_key")),
		"another field":    ForTenant(tenantA, PurposePaymentCredentials.Field("stripe", "webhook_secret")),
		"another provider": ForTenant(tenantA, PurposePaymentCredentials.Field("payjp", "secret_key")),
		"another column":   ForTenant(tenantA, PurposeWebhookSecret),
	} {
		if got, err := mgr.DecryptString(other, sealed); !errors.Is(err, ErrDecryptFailed) {
			t.Fatalf("%s: DecryptString = %q, %v; want ErrDecryptFailed", name, got, err)
		}
	}
}

// Naming another configured key in the envelope does not open it either: the
// key ID is authenticated with the binding.
func TestBoundEnvelopeDoesNotOpenUnderAnotherKeyID(t *testing.T) {
	mgr := boundManager(t)
	b := ForTenant(tenantA, PurposeTOTP)
	sealed, err := mgr.EncryptString(b, "TOTPSECRET")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	relabelled := strings.Replace(sealed, EnvelopeV2Prefix+"k1:", EnvelopeV2Prefix+"k2:", 1)
	if _, err := mgr.DecryptString(b, relabelled); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("DecryptString = %v, want ErrDecryptFailed", err)
	}
	downgraded := strings.Replace(sealed, EnvelopeV2Prefix, EnvelopeV1Prefix, 1)
	if _, err := mgr.DecryptString(b, downgraded); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("DecryptString of the envelope relabelled v1 = %v, want ErrDecryptFailed", err)
	}
}

func TestBindingNamesAPurpose(t *testing.T) {
	mgr := boundManager(t)
	if _, err := mgr.EncryptString(Binding{Tenant: tenantA}, "secret"); !errors.Is(err, ErrNoPurpose) {
		t.Fatalf("EncryptString = %v, want ErrNoPurpose", err)
	}
	sealed, err := mgr.EncryptString(ForTenant(tenantA, PurposeTOTP), "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := mgr.DecryptString(Binding{Tenant: tenantA}, sealed); !errors.Is(err, ErrNoPurpose) {
		t.Fatalf("DecryptString = %v, want ErrNoPurpose", err)
	}
}

// A v2 envelope is opened by the release after the one that seals it, and by
// the one before, so what the additional data encodes must not change: this
// envelope, sealed once with a fixed key and nonce, has to keep opening.
func TestBoundEnvelopeFormatIsStable(t *testing.T) {
	mgr := boundManager(t)
	b := ForTenant(tenantA, PurposePaymentCredentials.Field("stripe", "secret_key"))
	const want = "enc:v2:k1:CQkJCQkJCQkJCQkJ:t2R4oqdGY54MMSk9y6lWZ4yor9wwgH-JEKFfV7oi"
	if got := mgr.seal(envelopeV2, b, bytes.Repeat([]byte{9}, 12), "sk_live_secret"); got != want {
		t.Fatalf("seal = %q, want %q", got, want)
	}
	if got, err := mgr.DecryptString(b, want); err != nil || got != "sk_live_secret" {
		t.Fatalf("DecryptString = %q, %v; want the secret", got, err)
	}
}
