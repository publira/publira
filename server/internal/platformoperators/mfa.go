// Package platformoperators changes a Platform Console operator's account from
// outside the console, for publiractl to call where no operator can sign in.
package platformoperators

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/fielderr"
)

// FieldEmail is the field a malformed address is refused under, for each
// caller to report as its own input.
const FieldEmail = "email"

var (
	ErrUserOrEmailRequired = errors.New("user_public_id or email is required")
	ErrUserAndEmailBothSet = errors.New("user_public_id and email cannot both be set")
	ErrInvalidEmail        = errors.New("invalid email")
	ErrOperatorNotFound    = errors.New("operator not found")
	// ErrMFANotSetUp refuses a reset for an operator that has no passkey and no
	// authenticator, confirmed or not, so whoever named the wrong operator
	// hears so.
	ErrMFANotSetUp = errors.New("operator has no multi-factor authentication set up")
)

// ResetMFAParams names the operator whose authenticator, passkeys, and recovery
// codes are removed, by UserPublicID or by Email, never both. Any operator may be
// named, whatever its status: a factor left on a suspended account would
// otherwise be asked for again the day the account is reactivated, with
// nothing left that could remove it.
type ResetMFAParams struct {
	UserPublicID string
	Email        string
}

// Validate refuses p without reading anything.
func (p ResetMFAParams) Validate() error {
	_, _, err := p.normalize()
	return err
}

// normalize answers the public ID trimmed and the address [emailaddress.Parse]
// reads. The address keeps the case it was typed in: the lookup matches any
// case as Login does, so the address an operator signs in with is the one that
// names them here.
func (p ResetMFAParams) normalize() (publicID, email string, err error) {
	publicID = strings.TrimSpace(p.UserPublicID)
	email = strings.TrimSpace(p.Email)
	switch {
	case publicID == "" && email == "":
		return "", "", ErrUserOrEmailRequired
	case publicID != "" && email != "":
		return "", "", ErrUserAndEmailBothSet
	}
	if email != "" {
		email, err = emailaddress.Parse(email)
		if err != nil {
			return "", "", &fielderr.Invalid{Field: FieldEmail, Err: ErrInvalidEmail}
		}
	}
	return publicID, email, nil
}

// ResetMFA deletes the operator's authenticator, whether it was confirmed or
// only started, every passkey and recovery code it holds, and the lock their
// failed attempts left, and files operator_mfa_reset under actor, inside tx. A
// passkey goes whatever host it was registered for, since it may be the one
// that was lost. It asks for none of the proof the console asks for, for the
// operator that has lost every factor: the next sign-in takes the password alone, and asks for an enrollment
// wherever the platform requires the factor of every operator.
func ResetMFA(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, p ResetMFAParams) (dbmodels.PlatformUser, error) {
	publicID, email, err := p.normalize()
	if err != nil {
		return dbmodels.PlatformUser{}, err
	}
	q := dbmodels.New(tx)
	var user dbmodels.PlatformUser
	if email != "" {
		user, err = q.GetPlatformUserByEmail(ctx, email)
	} else {
		user, err = q.GetPlatformUserByPublicID(ctx, publicID)
	}
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.PlatformUser{}, ErrOperatorNotFound
		}
		return dbmodels.PlatformUser{}, fmt.Errorf("get operator: %w", err)
	}

	// The console decides what the recovery codes stand in for under this lock,
	// so a factor it is adding is either seen below or added after the reset.
	if err := q.LockPlatformUserMfaFactors(ctx, user.ID); err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("lock operator mfa factors: %w", err)
	}
	_, err = q.GetPlatformUserMfaTotp(ctx, user.ID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformUser{}, fmt.Errorf("get operator mfa totp: %w", err)
	}
	hasTotp := err == nil
	passkeys, err := q.DeletePlatformUserWebauthnCredentials(ctx, user.ID)
	if err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("delete operator passkeys: %w", err)
	}
	if !hasTotp && passkeys == 0 {
		return dbmodels.PlatformUser{}, ErrMFANotSetUp
	}
	if err := q.DeletePlatformUserMfaRecoveryCodes(ctx, user.ID); err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("delete operator mfa recovery codes: %w", err)
	}
	if err := q.DeletePlatformUserMfaTotp(ctx, user.ID); err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("delete operator mfa totp: %w", err)
	}
	if err := q.ResetPlatformUserMfaFailures(ctx, user.ID); err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("reset operator mfa failures: %w", err)
	}

	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		Action:     "operator_mfa_reset",
		TargetType: "operator",
		TargetID:   user.ID.String(),
		Outcome:    auditlog.OutcomeSuccess,
	})); err != nil {
		return dbmodels.PlatformUser{}, fmt.Errorf("audit operator_mfa_reset: %w", err)
	}
	return user, nil
}
