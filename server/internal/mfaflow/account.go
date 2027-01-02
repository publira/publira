package mfaflow

import (
	"context"
	"database/sql"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// Account is one account's second factor, as the principal that holds it
// stores it. An implementation is bound to the account an RPC acts for and to
// how that account proved who it is, so none of its methods takes either.
//
// The methods that read or write the database take the querier to do it on:
// [Account.Queries] for a step that stands on its own, or the one
// [Account.InTx] hands its function for a step that has to commit with
// others. Their errors are the database's, unwrapped; the flow logs and
// replaces them through [Account.InternalError].
type Account interface {
	// Queries is the querier a step outside a transaction runs on.
	Queries(ctx context.Context) dbmodels.Querier
	// InTx runs fn in a transaction, and commits it when fn returns nil. The
	// transaction holds every other change to the account's factors and
	// recovery codes off until it ends, so whatever fn decides from what else
	// the account holds stays true until it commits. fn's error is returned
	// as it is; a transaction that cannot begin or commit is answered with
	// the error the client is given.
	InTx(ctx context.Context, fn func(q dbmodels.Querier) error) error

	// Totp reads the account's authenticator. found is false when no
	// enrollment was ever started.
	Totp(ctx context.Context, q dbmodels.Querier) (totp Totp, found bool, err error)
	// Passkeys counts the passkeys that settle a challenge for the account.
	// A principal without passkeys answers zero.
	Passkeys(ctx context.Context, q dbmodels.Querier) (int64, error)
	// StoreTotpSecret puts an unconfirmed authenticator in place of whatever
	// unconfirmed one the account held.
	StoreTotpSecret(ctx context.Context, q dbmodels.Querier, encrypted string) error
	// ClaimTotpStep records step as the last one the account's authenticator
	// was accepted for, and reports false when that step or a later one
	// already was: the code is a replay.
	ClaimTotpStep(ctx context.Context, q dbmodels.Querier, step int64) (claimed bool, err error)
	// EnableTotp marks the authenticator confirmed, and reports false when a
	// concurrent confirmation already had.
	EnableTotp(ctx context.Context, q dbmodels.Querier) (enabled bool, err error)
	// DeleteTotp removes the authenticator.
	DeleteTotp(ctx context.Context, q dbmodels.Querier) error

	// Locked reports whether refused attempts have locked the account for
	// now.
	Locked(ctx context.Context, q dbmodels.Querier) (bool, error)
	// ReserveAttempt counts one attempt at a code before the code is checked,
	// in the same statement that reads the lock, and reports allowed false,
	// having counted nothing, when refused attempts have locked the account.
	// startedLock reports that this attempt was the one that reached the
	// limit, so that refusing it answers with the lock.
	ReserveAttempt(ctx context.Context, q dbmodels.Querier) (allowed, startedLock bool, err error)
	// CountFailure counts one refused attempt that was not reserved before it
	// was checked, as a passkey assertion is not, and reports whether the
	// account is locked after it.
	CountFailure(ctx context.Context, q dbmodels.Querier) (locked bool, err error)
	// ResetFailures forgets the refused attempts counted so far.
	ResetFailures(ctx context.Context, q dbmodels.Querier) error

	// UnusedRecoveryCodes lists the codes the account may still spend.
	UnusedRecoveryCodes(ctx context.Context, q dbmodels.Querier) ([]RecoveryCode, error)
	// MarkRecoveryCodeUsed spends the code id names, and reports false when a
	// concurrent request spent it first.
	MarkRecoveryCodeUsed(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (spent bool, err error)
	// CountUnusedRecoveryCodes counts the codes the account may still spend.
	CountUnusedRecoveryCodes(ctx context.Context, q dbmodels.Querier) (int64, error)
	// DeleteRecoveryCodes removes every code the account holds, used or not.
	DeleteRecoveryCodes(ctx context.Context, q dbmodels.Querier) error
	// CreateRecoveryCode stores one code by its hash.
	CreateRecoveryCode(ctx context.Context, q dbmodels.Querier, id uuid.UUID, hash string) error
	// ReleaseRecoveryCodes deletes the account's recovery codes once nothing
	// they could stand in for is left. The authenticator has just been
	// removed on q, and the codes stay while another factor remains.
	ReleaseRecoveryCodes(ctx context.Context, q dbmodels.Querier) error

	// FromChallenge reports whether the account was identified by the
	// challenge a sign-in's first step earned, rather than by a session. Only
	// then does finishing an enrollment also finish the sign-in, and only then
	// is there a challenge to claim.
	FromChallenge() bool
	// ClaimChallenge records the challenge as spent, and reports false when
	// it already was.
	ClaimChallenge(ctx context.Context, q dbmodels.Querier) (claimed bool, err error)
	// ChallengeSpent reports whether the challenge has already been claimed,
	// without claiming it.
	ChallengeSpent(ctx context.Context, q dbmodels.Querier) (spent bool, err error)
	// CanIssueSession reports whether IssueSession has what it needs, so an
	// enrollment can refuse before it commits rather than after.
	CanIssueSession() bool
	// IssueSession finishes a sign-in the second factor has settled.
	IssueSession(ctx context.Context) (*publiratypesv1.User, *publiratypesv1.AccessToken, error)

	// Encryptor seals the authenticator's secret. It is nil on a server
	// started without one.
	Encryptor() secretcrypto.SecretManager
	// SecretBinding is what the authenticator's secret is sealed for.
	SecretBinding() secretcrypto.Binding
	// OTPAuthLabel is the issuer and the account name an authenticator app
	// lists the enrollment under.
	OTPAuthLabel() (issuer, accountName string)

	// Actions names the audit actions the principal records.
	Actions() Actions
	// Audit records one entry on the principal's audit trail. It may be
	// written after the call has answered, or not at all, so it is for an
	// entry that accompanies no change: a refusal, a failure, a sign-in.
	Audit(ctx context.Context, action, outcome, reason string)
	// AuditChange records the successful change action to the account's
	// factors on q, the transaction that makes it, so the change and its
	// entry commit together or not at all. reason names the factor that
	// proved the account.
	AuditChange(ctx context.Context, q dbmodels.Querier, action, reason string) error
	// LogVerification writes the security log line for a sign-in's second
	// step.
	LogVerification(ctx context.Context, outcome, reason string)
	// NotifyChange queues, on q, the mail that tells the account's owner
	// change was made to its second factors, so the notice commits with the
	// change or not at all. A principal that sends no such mail does
	// nothing.
	NotifyChange(ctx context.Context, q dbmodels.Querier, change Change) error
	// InternalError logs err with the account it happened to and answers the
	// generic error the client is given.
	InternalError(ctx context.Context, msg string, err error) error
}

// Totp is an account's authenticator, confirmed or not.
type Totp struct {
	SecretEncrypted string
	EnabledAt       sql.NullTime
}

// RecoveryCode is one stored recovery code. Only its bcrypt hash is kept.
type RecoveryCode struct {
	ID       uuid.UUID
	CodeHash string
}

// Actions are the audit actions a principal records for its second factor. A
// wrong code is the same action as a right one with outcome failure, which is
// how both audit trails tell the two apart.
type Actions struct {
	Enrolled                 string
	Verified                 string
	RecoveryCodeUsed         string
	Disabled                 string
	RecoveryCodesRegenerated string
}

// Change is a change to an account's second factors that its owner is told
// of by mail, so that one they did not make is noticed.
type Change string

const (
	ChangeTotpEnabled              Change = "totp_enabled"
	ChangeTotpDisabled             Change = "totp_disabled"
	ChangePasskeyRegistered        Change = "passkey_registered"
	ChangePasskeyRemoved           Change = "passkey_removed"
	ChangeRecoveryCodesRegenerated Change = "recovery_codes_regenerated"
	// ChangeRemovedByStaff is a Tenant admin, or an operator of the install,
	// taking every factor off someone else's account, which no flow here does.
	ChangeRemovedByStaff Change = "removed_by_staff"
)

// The factors an audit entry names as the one that settled a step.
const (
	FactorTotp         = "totp"
	FactorRecoveryCode = "recovery_code"
	FactorPasskey      = "passkey"
)

// Factors is what an account holds of its second factors. A TOTP row that was
// started and never confirmed is not a factor: it cannot settle a challenge.
type Factors struct {
	Totp      Totp
	TotpFound bool
	Passkeys  int64
}

// TotpEnabled reports whether the account holds a confirmed authenticator.
func (f Factors) TotpEnabled() bool {
	return f.TotpFound && f.Totp.EnabledAt.Valid
}

// Any reports whether the account holds a factor at all.
func (f Factors) Any() bool {
	return f.TotpEnabled() || f.Passkeys > 0
}

// FactorsOf reads what the account holds of its second factors on q.
func FactorsOf(ctx context.Context, acct Account, q dbmodels.Querier) (Factors, error) {
	totp, found, err := acct.Totp(ctx, q)
	if err != nil {
		return Factors{}, acct.InternalError(ctx, "failed to get mfa totp", err)
	}
	passkeys, err := acct.Passkeys(ctx, q)
	if err != nil {
		return Factors{}, acct.InternalError(ctx, "failed to count passkeys", err)
	}
	return Factors{Totp: totp, TotpFound: found, Passkeys: passkeys}, nil
}
