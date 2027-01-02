package platformapi

import (
	"context"
	"errors"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/mfaflow"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
)

// errFactorChangeUnconfirmed is a factor the operator gained between the check
// of a request's confirmation and the change it was sent for: the request had
// nothing to prove when it was checked, and now it has.
var errFactorChangeUnconfirmed = errors.New("factor change unconfirmed")

// confirmFactorChange decides whether a signed-in operator may add a second
// factor or remove one, as the tenant console decides it. An operator who holds
// none adds the first on the session alone. One who holds a factor proves they
// still do with confirmation: a session shows only that the second step was
// answered once, and a factor added or removed on it alone would change what
// every later sign-in asks for without asking it.
//
// confirmed reports that a factor was proved, and factor names which, for the
// audit trail. A refusal has been recorded under action, and the error is the
// one to hand the client.
func (s *platformServer) confirmFactorChange(
	ctx context.Context,
	actor operatorMfaActor,
	action string,
	confirmation *publiraplatformv1.MfaConfirmation,
) (confirmed bool, factor string, err error) {
	acct := s.operatorMfaAccount(actor)
	factors, err := mfaflow.FactorsOf(ctx, acct, acct.Queries(ctx))
	if err != nil {
		return false, "", err
	}
	if !factors.Any() {
		return false, "", nil
	}
	factor, err = s.proveFactor(ctx, acct, factors, strings.TrimSpace(confirmation.GetCode()), strings.TrimSpace(confirmation.GetPasskeyCredentialJson()))
	if err != nil {
		if reason, ok := refusedFor(err); ok {
			acct.Audit(ctx, action, auditlog.OutcomeFailure, reason)
		}
		return false, "", refusalAnswer(err)
	}
	return true, factor, nil
}

// proveFactor verifies a code from the operator's authenticator, a recovery
// code, or an assertion from one of their passkeys, as the second step of a
// sign-in takes them, and answers the factor that proved them. A recovery code
// counts, as it does for DisableMfa: an operator whose authenticator or passkey
// is gone has to be able to put another in its place.
func (s *platformServer) proveFactor(ctx context.Context, acct operatorMfaAccount, factors mfaflow.Factors, code, assertion string) (string, error) {
	switch {
	case code != "" && assertion != "":
		return "", refused("invalid_input", codeAndPasskeySentError())
	case assertion != "":
		if factors.Passkeys == 0 {
			return "", refused("passkey_not_registered", passkeyNotRegisteredError())
		}
		if _, err := s.checkPasskeyAssertion(ctx, acct.actor, assertion); err != nil {
			return "", err
		}
		return mfaflow.FactorPasskey, nil
	default:
		var totp *mfaflow.Totp
		if factors.TotpEnabled() {
			totp = &factors.Totp
		}
		outcome, err := mfaflow.CheckCode(ctx, acct, totp, code, true)
		if err != nil {
			if outcome.Reason == "" {
				return "", err
			}
			return "", refused(outcome.Reason, err)
		}
		if outcome.RecoveryUsed {
			return mfaflow.FactorRecoveryCode, nil
		}
		return mfaflow.FactorTotp, nil
	}
}
