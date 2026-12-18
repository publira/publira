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

func TestDecryptStringOpensV1WhileTheInstallHasNotRefusedThem(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{}
	mgr.RefuseUnboundWhen(r.ask)
	sealed := sealV1(mgr, "secret")
	for range 3 {
		if got, err := mgr.DecryptString(testBinding, sealed); err != nil || got != "secret" {
			t.Fatalf("DecryptString = %q, %v; want the secret", got, err)
		}
	}
	if r.asked != 1 {
		t.Fatalf("asked %d times, want once for values opened within a minute", r.asked)
	}
}

func TestDecryptStringRefusesV1OnceTheInstallRefusesThem(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{refused: true}
	mgr.RefuseUnboundWhen(r.ask)
	sealed := sealV1(mgr, "secret")
	for range 2 {
		if got, err := mgr.DecryptString(testBinding, sealed); !errors.Is(err, ErrUnboundRefused) || got != "" {
			t.Fatalf("DecryptString = %q, %v; want ErrUnboundRefused", got, err)
		}
	}
	if r.asked != 1 {
		t.Fatalf("asked %d times, want once: a refusal stands", r.asked)
	}
}

func TestDecryptStringRefusesV1WhenItCannotAsk(t *testing.T) {
	mgr := newManager(t)
	unreachable := errors.New("database unreachable")
	r := &refusal{err: unreachable}
	mgr.RefuseUnboundWhen(r.ask)
	if _, err := mgr.DecryptString(testBinding, sealV1(mgr, "secret")); !errors.Is(err, ErrUnboundUndecided) || !errors.Is(err, unreachable) {
		t.Fatalf("DecryptString error = %v, want ErrUnboundUndecided carrying the failure to ask", err)
	}
	r.err = nil
	if got, err := mgr.DecryptString(testBinding, sealV1(mgr, "secret")); err != nil || got != "secret" {
		t.Fatalf("DecryptString = %q, %v; want the secret once the question is answered", got, err)
	}
}

// An install that refuses v1 envelopes after the process started refuses them
// within a minute, without a restart.
func TestDecryptStringAsksAgainAfterAMinute(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		mgr := newManager(t)
		r := &refusal{}
		mgr.RefuseUnboundWhen(r.ask)
		sealed := sealV1(mgr, "secret")
		if _, err := mgr.DecryptString(testBinding, sealed); err != nil {
			t.Fatalf("DecryptString: %v", err)
		}
		r.refused = true
		time.Sleep(unboundRecheck - time.Second)
		if _, err := mgr.DecryptString(testBinding, sealed); err != nil {
			t.Fatalf("DecryptString within the minute: %v", err)
		}
		time.Sleep(time.Second)
		if _, err := mgr.DecryptString(testBinding, sealed); !errors.Is(err, ErrUnboundRefused) {
			t.Fatalf("DecryptString after the minute error = %v, want ErrUnboundRefused", err)
		}
	})
}

// Only a v1 envelope asks: a v2 envelope is bound to what it is stored for
// whatever the install records.
func TestDecryptStringOpensV2WithoutAsking(t *testing.T) {
	mgr := newManager(t)
	r := &refusal{refused: true}
	mgr.RefuseUnboundWhen(r.ask)
	sealed, err := mgr.EncryptString(testBinding, "secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if got, err := mgr.DecryptString(testBinding, sealed); err != nil || got != "secret" {
		t.Fatalf("DecryptString = %q, %v; want the secret", got, err)
	}
	if r.asked != 0 {
		t.Fatalf("asked %d times, want never for a v2 envelope", r.asked)
	}
}
