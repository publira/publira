package platformapi

import (
	"context"
	"database/sql"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// operatorCredentials is the Platform Console's [credentialflow.Store]: the
// platform_users rows, the platform's mail, and the platform_ actions of the
// security log.
type operatorCredentials struct {
	credentialflow.PlatformAccounts
	s *platformServer
}

var _ credentialflow.Store = operatorCredentials{}

func (s *platformServer) operatorCredentials() operatorCredentials {
	return operatorCredentials{
		PlatformAccounts: credentialflow.PlatformAccounts{StepUp: s.login, Mail: s.mail},
		s:                s,
	}
}

func (c operatorCredentials) Queries(ctx context.Context) dbmodels.Querier {
	return c.s.queriesFor(ctx)
}

func (c operatorCredentials) Begin(ctx context.Context) (*sql.Tx, error) {
	return c.s.db.BeginTx(ctx, nil)
}

func (operatorCredentials) QueueEmailChangeConfirmation(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side credentialflow.Side, token string) error {
	return enqueuePlatformEmailChangeConfirmationEmail(ctx, q, changeID, string(side), token)
}

func (operatorCredentials) QueueEmailChangedNotice(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error {
	return enqueuePlatformEmailChangedNoticeEmail(ctx, q, changeID)
}

func (operatorCredentials) QueuePasswordChangedNotice(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, credentialsVersion int32) error {
	return enqueuePlatformPasswordChangedNoticeEmail(ctx, q, accountID, credentialsVersion)
}

// AdmitPasswordReset takes every link while operators sign in with a password.
// While they do not, it refuses the link of an operator who has no way in yet:
// a password would be none, and would close the link to SetUpSignInWithIdToken.
func (c operatorCredentials) AdmitPasswordReset(ctx context.Context, account credentialflow.Account) (string, error) {
	if account.PasswordHash.Valid {
		return "", nil
	}
	q := c.s.queriesFor(ctx)
	disabled, err := c.s.passwordSignInDisabled(ctx, q)
	if err != nil {
		return "sign_in_settings_lookup_failed", err
	}
	if !disabled {
		return "", nil
	}
	identities, err := q.ListPlatformUserIdentities(ctx, account.ID)
	if err != nil {
		return "identity_lookup_failed", c.s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", account.ID.String())
	}
	if len(identities) == 0 {
		return "password_sign_in_disabled", passwordSignInDisabledError()
	}
	return "", nil
}

// operatorChangeActions names each change in the platform's audit log.
var operatorChangeActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeConfirm:   "operator_email_changed",
	credentialflow.ActionPasswordResetConfirm: "operator_password_reset",
	credentialflow.ActionPasswordChange:       "operator_password_changed",
}

func (c operatorCredentials) RecordChange(ctx context.Context, q dbmodels.Querier, action credentialflow.Action, account credentialflow.Account) error {
	roles, err := c.s.platformRoles(ctx, q, account.ID)
	if err != nil {
		return err
	}
	actor := platformActor{UserID: account.ID, Role: auth.ResolvePlatformRole(roles)}
	return c.s.writeOperatorEntry(ctx, q, actor, operatorChangeActions[action], account.ID, "")
}

var operatorCredentialActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeRequest:   "platform_email_change_request",
	credentialflow.ActionEmailChangeConfirm:   "platform_email_change_confirm",
	credentialflow.ActionPasswordResetConfirm: "platform_password_reset_confirm",
	credentialflow.ActionPasswordChange:       "platform_password_change",
}

func (operatorCredentials) Audit(ctx context.Context, action credentialflow.Action, outcome credentialflow.Outcome, accountID, reason string) {
	auth.AuditEvent(ctx, operatorCredentialActions[action], string(outcome), "", accountID, reason)
}

func (c operatorCredentials) InternalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	return c.s.internalDBError(ctx, msg, err, keyvals...)
}
