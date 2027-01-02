package tenantmembers

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/tenantwebauthn"
)

// ErrMFANotSetUp refuses a reset for an account that has no authenticator,
// confirmed or not, and no passkey, so an operator who named the wrong account
// hears so.
var ErrMFANotSetUp = errors.New("user has no multi-factor authentication set up")

// ResetMFAParams names the user whose second factors and recovery codes are
// removed, by UserPublicID or by Email, never both. Any user of the tenant may
// be named, not only one holding a console role now: a factor left on an
// account whose role was taken away would otherwise be asked for again the day
// the role is given back, with nothing left that could remove it.
type ResetMFAParams struct {
	TenantID     uuid.UUID
	UserPublicID string
	Email        string
}

// Validate refuses p without reading anything.
func (p ResetMFAParams) Validate() error {
	_, _, err := normalizeUserRef(uuid.Nil, p.UserPublicID, p.Email)
	return err
}

// ResetMFA deletes the user's authenticator, whether it was confirmed or only
// started, every passkey it registered on the console, every recovery code it
// holds, and the count of its refused attempts, inside tx. The passkeys go
// whatever relying party ID they were registered for: one made while the
// console was served on another host would otherwise come back as a factor the
// day the console moved back, after the operator had taken it away. The
// passkeys the account signs in to the storefront with stay: they are no
// second factor, and an account without a password may have no other way in
// there. It is what
// DisableMfa and DeletePasskey do without the factor they ask for, for the
// account that has lost all of them: the next sign-in takes the password
// alone, and asks for an enrollment wherever the platform requires one of the
// account's role.
//
// The account's owner is mailed a notice of the removal, queued inside tx,
// since whoever asked for it may not have been the owner. An enrollment that
// was never confirmed protected nothing, so clearing it away queues none.
func ResetMFA(ctx context.Context, tx *sql.Tx, p ResetMFAParams) (Member, error) {
	publicID, email, err := normalizeUserRef(uuid.Nil, p.UserPublicID, p.Email)
	if err != nil {
		return Member{}, err
	}
	q := dbmodels.New(tx)
	member, err := userByRef(ctx, q, p.TenantID, uuid.Nil, publicID, email)
	if err != nil {
		return Member{}, err
	}

	if err := q.LockUserMfaFactors(ctx, member.UserID); err != nil {
		return Member{}, fmt.Errorf("lock mfa factors: %w", err)
	}

	totp, err := q.GetUserMfaTotpByUserID(ctx, dbmodels.GetUserMfaTotpByUserIDParams{TenantID: p.TenantID, UserID: member.UserID})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Member{}, fmt.Errorf("get mfa totp: %w", err)
	}
	hasTotp := err == nil
	passkeys, err := q.DeleteUserWebauthnCredentialsByUserID(ctx, dbmodels.DeleteUserWebauthnCredentialsByUserIDParams{
		TenantID:     p.TenantID,
		UserID:       member.UserID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
	})
	if err != nil {
		return Member{}, fmt.Errorf("delete passkeys: %w", err)
	}
	if !hasTotp && passkeys == 0 {
		return Member{}, ErrMFANotSetUp
	}
	if err := q.DeleteUserMfaRecoveryCodesByUserID(ctx, dbmodels.DeleteUserMfaRecoveryCodesByUserIDParams{TenantID: p.TenantID, UserID: member.UserID}); err != nil {
		return Member{}, fmt.Errorf("delete mfa recovery codes: %w", err)
	}
	if err := q.DeleteUserMfaTotpByUserID(ctx, dbmodels.DeleteUserMfaTotpByUserIDParams{TenantID: p.TenantID, UserID: member.UserID}); err != nil {
		return Member{}, fmt.Errorf("delete mfa totp: %w", err)
	}
	if err := q.ResetUserMfaFailures(ctx, dbmodels.ResetUserMfaFailuresParams{TenantID: p.TenantID, UserID: member.UserID}); err != nil {
		return Member{}, fmt.Errorf("reset mfa failures: %w", err)
	}
	if totp.EnabledAt.Valid || passkeys > 0 {
		if err := enqueueMFARemovedNotice(ctx, q, p.TenantID, member.UserID); err != nil {
			return Member{}, fmt.Errorf("queue mfa removed notice: %w", err)
		}
	}
	return member, nil
}

// enqueueMFARemovedNotice queues the console's notice for an account that
// holds a console role, and the site's for one that holds none.
func enqueueMFARemovedNotice(ctx context.Context, q *dbmodels.Queries, tenantID, userID uuid.UUID) error {
	roles, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return fmt.Errorf("list tenant user roles: %w", err)
	}
	event := outboxevent.Event{
		Type:     outbox.EventTypeReaderMfaChangedNoticeEmail,
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Payload:  outbox.NewReaderMfaChangedNoticeEmailPayload(tenantID, userID, mfaflow.ChangeRemovedByStaff, time.Now()),
	}
	if len(roles) > 0 {
		event.Type = outbox.EventTypeAdminMfaChangedNoticeEmail
		event.Payload = outbox.NewAdminMfaChangedNoticeEmailPayload(tenantID, userID, mfaflow.ChangeRemovedByStaff, time.Now())
	}
	_, err = outboxevent.Queue(ctx, q, event)
	return err
}

// DeleteRecoveryCodesWithTheLastFactor deletes the account's recovery codes
// once nothing they could stand in for is left, counting a console passkey of
// any RP ID. A passkey the account signs in to the storefront with is no
// second factor and keeps no code. The caller holds LockUserMfaFactors and has
// already removed what it is removing, on the site or in the console, since
// the account's codes stand in for every factor it holds, wherever it set
// each one up.
func DeleteRecoveryCodesWithTheLastFactor(ctx context.Context, q dbmodels.Querier, tenantID, userID uuid.UUID) error {
	passkeys, err := q.CountUserWebauthnCredentials(ctx, dbmodels.CountUserWebauthnCredentialsParams{TenantID: tenantID, UserID: userID, RelyingParty: tenantwebauthn.KindAdminConsole})
	if err != nil {
		return err
	}
	if passkeys > 0 {
		return nil
	}
	return q.DeleteUserMfaRecoveryCodesByUserID(ctx, dbmodels.DeleteUserMfaRecoveryCodesByUserIDParams{TenantID: tenantID, UserID: userID})
}
