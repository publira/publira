package secretcrypto

import (
	"errors"
	"testing"
)

func TestDecryptStringRefusesAV1Envelope(t *testing.T) {
	mgr := newManager(t)
	sealed := sealV1(mgr, "secret")
	for _, b := range []Binding{ForTenant(tenantA, PurposeWebhookSecret), ForTenant(tenantB, PurposeTOTP), ForPlatform(PurposePlatformSMTPPassword)} {
		if got, err := mgr.DecryptString(b, sealed); !errors.Is(err, ErrUnboundRefused) || got != "" {
			t.Fatalf("DecryptString(%+v) = %q, %v; want ErrUnboundRefused", b, got, err)
		}
	}
}

func TestDecryptUnboundOpensAV1EnvelopeAlone(t *testing.T) {
	mgr := newManager(t)
	if got, err := mgr.DecryptUnbound(sealV1(mgr, "secret")); err != nil || got != "secret" {
		t.Fatalf("DecryptUnbound = %q, %v; want the secret", got, err)
	}
	bound, err := mgr.EncryptString(testBinding, "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	for name, value := range map[string]string{"a v2 envelope": bound, "a value that is no envelope": "secret"} {
		if got, err := mgr.DecryptUnbound(value); !errors.Is(err, ErrInvalidCiphertext) || got != "" {
			t.Fatalf("DecryptUnbound of %s = %q, %v; want ErrInvalidCiphertext", name, got, err)
		}
	}
	var none *Manager
	if _, err := none.DecryptUnbound(sealV1(mgr, "secret")); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("DecryptUnbound on a nil Manager = %v, want ErrUnavailable", err)
	}
}
