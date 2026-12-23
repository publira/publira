package secretcrypto

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

// refusal answers refused, and counts how often it was asked.
type refusal struct {
	refused bool
	err     error
	asked   int
}

func (r *refusal) ask(context.Context) (bool, error) {
	r.asked++
	return r.refused, r.err
}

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

// What the install records of plaintext says nothing about an envelope: a v1
// envelope is refused and a v2 envelope opens whatever it answers.
func TestDecryptStringOnAnEnvelopeDoesNotAsk(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{}
	mgr.RefusePlaintextWhen(r.ask)
	sealed, err := mgr.EncryptString(testBinding, "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	for _, refused := range []bool{false, true} {
		r.refused = refused
		if _, err := mgr.DecryptString(testBinding, sealV1(mgr, "secret")); !errors.Is(err, ErrUnboundRefused) {
			t.Fatalf("DecryptString of a v1 envelope error = %v, want ErrUnboundRefused", err)
		}
		if got, err := mgr.DecryptString(testBinding, sealed); err != nil || got != "secret" {
			t.Fatalf("DecryptString of a v2 envelope = %q, %v; want the secret", got, err)
		}
	}
	if r.asked != 0 {
		t.Fatalf("asked %d times, want never for an envelope", r.asked)
	}
}
