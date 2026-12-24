package adminapi

import (
	"context"
	"database/sql"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// staffCredentials is the tenant console's [credentialflow.Store]: the same
// users rows the site reaches, the console's mail, and the admin_ actions of
// the security log.
type staffCredentials struct {
	credentialflow.TenantAccounts
	s      *adminServer
	tenant dbmodels.Tenant
}

var _ credentialflow.Store = staffCredentials{}

func (s *adminServer) staffCredentials(tenant dbmodels.Tenant) staffCredentials {
	return staffCredentials{
		TenantAccounts: credentialflow.TenantAccounts{
			TenantID:   tenant.ID,
			Disposable: s.disposable,
			StepUp:     s.login,
			Mail:       s.mail,
		},
		s:      s,
		tenant: tenant,
	}
}

func (c staffCredentials) Queries(ctx context.Context) dbmodels.Querier {
	return c.s.queriesFor(ctx)
}

func (c staffCredentials) Begin(ctx context.Context) (*sql.Tx, error) {
	return c.s.beginTenantTx(ctx)
}

func (c staffCredentials) QueueEmailChangeConfirmation(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side credentialflow.Side, token string) error {
	return enqueueAdminEmailChangeConfirmationEmail(ctx, q, c.tenant.ID, changeID, string(side), token)
}

func (c staffCredentials) QueueEmailChangedNotice(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error {
	return enqueueAdminEmailChangedNoticeEmail(ctx, q, c.tenant.ID, changeID)
}

func (c staffCredentials) QueuePasswordChangedNotice(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, credentialsVersion int32) error {
	return enqueueAdminPasswordChangedNoticeEmail(ctx, q, c.tenant.ID, accountID, credentialsVersion)
}

// AdmitPasswordReset takes only its staff's links. Readers share the reset
// links, so one sent by the site would work here too, and the console answers
// any other as it answers an unknown link.
func (c staffCredentials) AdmitPasswordReset(ctx context.Context, account credentialflow.Account) (string, error) {
	role, err := c.s.tenantRole(ctx, c.s.queriesFor(ctx), c.tenant.ID, account.ID)
	if err != nil {
		return "role_lookup_failed", err
	}
	if role == "" {
		return "no_tenant_role", credentialflow.PasswordResetNotFoundError()
	}
	return "", nil
}

// staffChangeActions names each change in the tenant's audit log.
var staffChangeActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeConfirm:   "admin_email_changed",
	credentialflow.ActionPasswordResetConfirm: "admin_password_reset",
	credentialflow.ActionPasswordChange:       "admin_password_changed",
}

// RecordChange writes nothing for an account with no staff role. Readers share
// the email change links, so one the site mailed works here too, and the
// tenant's audit log is the record of what its staff do.
func (c staffCredentials) RecordChange(ctx context.Context, q dbmodels.Querier, action credentialflow.Action, account credentialflow.Account) error {
	role, err := c.s.tenantRole(ctx, q, c.tenant.ID, account.ID)
	if err != nil || role == "" {
		return err
	}
	return c.s.writeChangeAudit(ctx, q, auditlog.TenantEntry{
		TenantID:    c.tenant.ID,
		ActorUserID: account.ID,
		ActorRole:   role,
		Action:      staffChangeActions[action],
		TargetType:  "user",
		TargetID:    account.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	})
}

var staffCredentialActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeRequest:   "admin_email_change_request",
	credentialflow.ActionEmailChangeConfirm:   "admin_email_change_confirm",
	credentialflow.ActionPasswordResetConfirm: "admin_password_reset_confirm",
	credentialflow.ActionPasswordChange:       "admin_password_change",
}

func (c staffCredentials) Audit(ctx context.Context, action credentialflow.Action, outcome credentialflow.Outcome, accountID, reason string) {
	auth.AuditEvent(ctx, staffCredentialActions[action], string(outcome), c.tenant.PublicID, accountID, reason)
}

func (c staffCredentials) InternalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	return c.s.internalDBError(ctx, msg, err, append([]any{"tenant_id", c.tenant.ID.String()}, keyvals...)...)
}
