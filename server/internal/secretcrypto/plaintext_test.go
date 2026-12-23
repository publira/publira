package secretcrypto

import (
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

func TestDecryptStringReturnsPlaintextWhileTheInstallHasNotRefusedIt(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{}
	mgr.RefusePlaintextWhen(r.ask)
	for range 3 {
		if got, err := mgr.DecryptString(testBinding, "plain-text"); err != nil || got != "plain-text" {
			t.Fatalf("DecryptString = %q, %v; want the value as it is", got, err)
		}
	}
	if r.asked != 1 {
		t.Fatalf("asked %d times, want once for values opened within a minute", r.asked)
	}
}

func TestDecryptStringRefusesPlaintextOnceTheInstallRefusesIt(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{refused: true}
	mgr.RefusePlaintextWhen(r.ask)
	for _, value := range []string{"plain-text", "", " ", "enc:v3:k1:nonce:ciphertext"} {
		if got, err := mgr.DecryptString(testBinding, value); !errors.Is(err, ErrPlaintextRefused) || got != "" {
			t.Fatalf("DecryptString(%q) = %q, %v; want ErrPlaintextRefused", value, got, err)
		}
	}
	if r.asked != 1 {
		t.Fatalf("asked %d times, want once: a refusal stands", r.asked)
	}
}

func TestDecryptStringRefusesPlaintextWhenItCannotAsk(t *testing.T) {
	mgr := newManager(t)
	unreachable := errors.New("database unreachable")
	r := &refusal{err: unreachable}
	mgr.RefusePlaintextWhen(r.ask)
	if _, err := mgr.DecryptString(testBinding, "plain-text"); !errors.Is(err, ErrPlaintextUndecided) || !errors.Is(err, unreachable) {
		t.Fatalf("DecryptString error = %v, want ErrPlaintextUndecided carrying the failure to ask", err)
	}
	r.err = nil
	if got, err := mgr.DecryptString(testBinding, "plain-text"); err != nil || got != "plain-text" {
		t.Fatalf("DecryptString = %q, %v; want the value once the question is answered", got, err)
	}
}

func TestDecryptStringRefusesPlaintextWithinAMinuteOfTheRecord(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		mgr := newManager(t)
		r := &refusal{}
		mgr.RefusePlaintextWhen(r.ask)
		if _, err := mgr.DecryptString(testBinding, "plain-text"); err != nil {
			t.Fatalf("DecryptString: %v", err)
		}
		r.refused = true
		time.Sleep(refusalRecheck)
		if _, err := mgr.DecryptString(testBinding, "plain-text"); !errors.Is(err, ErrPlaintextRefused) {
			t.Fatalf("DecryptString after the minute error = %v, want ErrPlaintextRefused", err)
		}
	})
}

// An install that resealed under a release that looked for v1 envelopes alone
// refuses those, and still opens what that run passed over.
func TestDecryptStringRefusesEachKindOnItsOwnRecord(t *testing.T) {
	mgr := newManager(t)
	unbound, plaintext := &refusal{refused: true}, &refusal{}
	mgr.RefuseUnboundWhen(unbound.ask)
	mgr.RefusePlaintextWhen(plaintext.ask)
	if _, err := mgr.DecryptString(testBinding, sealV1(mgr, "secret")); !errors.Is(err, ErrUnboundRefused) {
		t.Fatalf("DecryptString of a v1 envelope error = %v, want ErrUnboundRefused", err)
	}
	if got, err := mgr.DecryptString(testBinding, "plain-text"); err != nil || got != "plain-text" {
		t.Fatalf("DecryptString = %q, %v; want the value as it is", got, err)
	}
	plaintext.refused, plaintext.asked = true, 0
	sealed, err := mgr.EncryptString(testBinding, "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if got, err := mgr.DecryptString(testBinding, sealed); err != nil || got != "secret" {
		t.Fatalf("DecryptString of a v2 envelope = %q, %v; want the secret", got, err)
	}
	if plaintext.asked != 0 {
		t.Fatalf("asked %d times, want never for an envelope", plaintext.asked)
	}
}
