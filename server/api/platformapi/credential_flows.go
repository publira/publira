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

// QueuePasswordChangedNotice queues nothing: the console has no password
// changed mail to queue, which #7810 adds.
func (operatorCredentials) QueuePasswordChangedNotice(context.Context, dbmodels.Querier, uuid.UUID, int32) error {
	return nil
}

// AdmitPasswordReset takes every link: the links are the operators' own.
func (operatorCredentials) AdmitPasswordReset(context.Context, credentialflow.Account) (string, error) {
	return "", nil
}

var operatorCredentialActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeRequest:   "platform_email_change_request",
	credentialflow.ActionEmailChangeConfirm:   "platform_email_change_confirm",
	credentialflow.ActionPasswordResetConfirm: "platform_password_reset_confirm",
}

func (operatorCredentials) Audit(ctx context.Context, action credentialflow.Action, outcome credentialflow.Outcome, accountID, reason string) {
	auth.AuditEvent(ctx, operatorCredentialActions[action], string(outcome), "", accountID, reason)
}

func (c operatorCredentials) InternalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	return c.s.internalDBError(ctx, msg, err, keyvals...)
}
