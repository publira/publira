package publicapi

import (
	"context"
	"database/sql"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/signin"
)

// readerCredentials is the site's [credentialflow.Store]: the tenant's users
// rows, the reader mail, and the reader actions of the security log.
type readerCredentials struct {
	credentialflow.TenantAccounts
	s      *apiServer
	tenant dbmodels.Tenant
}

var _ credentialflow.Store = readerCredentials{}

func (s *apiServer) readerCredentials(tenant dbmodels.Tenant) readerCredentials {
	return readerCredentials{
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

func (c readerCredentials) Queries(ctx context.Context) dbmodels.Querier {
	return c.s.queriesFor(ctx)
}

func (c readerCredentials) Begin(ctx context.Context) (*sql.Tx, error) {
	return c.s.beginTenantTx(ctx)
}

func (c readerCredentials) QueueEmailChangeConfirmation(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side credentialflow.Side, token string) error {
	return enqueueReaderEmailChangeConfirmationEmail(ctx, q, c.tenant.ID, changeID, string(side), token)
}

func (c readerCredentials) QueueEmailChangedNotice(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error {
	return enqueueReaderEmailChangedNoticeEmail(ctx, q, c.tenant.ID, changeID)
}

func (c readerCredentials) QueuePasswordChangedNotice(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, credentialsVersion int32) error {
	return enqueueReaderPasswordChangedNoticeEmail(ctx, q, c.tenant.ID, accountID, credentialsVersion)
}

// AdmitPasswordReset takes every link: a reset sets the password a reader and
// a member of staff sign in to the site with alike.
func (readerCredentials) AdmitPasswordReset(context.Context, credentialflow.Account) (string, error) {
	return "", nil
}

// RecordChange writes nothing: the site keeps no audit log of the changes an
// account makes to itself.
func (readerCredentials) RecordChange(context.Context, dbmodels.Querier, credentialflow.Action, credentialflow.Account) error {
	return nil
}

var readerCredentialActions = map[credentialflow.Action]string{
	credentialflow.ActionEmailChangeRequest:   "email_change_request",
	credentialflow.ActionEmailChangeConfirm:   "email_change_confirm",
	credentialflow.ActionPasswordResetConfirm: "password_reset_confirm",
	credentialflow.ActionPasswordChange:       "password_change",
}

func (c readerCredentials) Audit(ctx context.Context, action credentialflow.Action, outcome credentialflow.Outcome, accountID, reason string) {
	auth.AuditEvent(ctx, readerCredentialActions[action], string(outcome), c.tenant.PublicID, accountID, reason)
}

func (c readerCredentials) InternalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	return c.s.internalDBError(ctx, msg, err, append([]any{"tenant_id", c.tenant.ID.String()}, keyvals...)...)
}

// identityProof proves a reader by an ID token from a provider their
// account is linked to. The token is checked before the transaction and its
// nonce spent inside it, since spending the nonce is a write.
type identityProof struct {
	s        *apiServer
	tenantID uuid.UUID
	provider publirav1.IdentityProvider
	idToken  string
	nonce    string
	claims   signin.Claims
}

func (p *identityProof) Verify(ctx context.Context, store credentialflow.Store, account credentialflow.Account) (string, error) {
	claims, err := p.s.verifyIdentityConfirmation(ctx, store.Queries(ctx), p.tenantID, account.ID, p.provider, p.idToken, p.nonce)
	if err != nil {
		return "invalid_identity_confirmation", err
	}
	p.claims = claims
	return "", nil
}

func (p *identityProof) Spend(ctx context.Context, q dbmodels.Querier) (string, error) {
	if err := p.s.spendConfirmationNonce(ctx, q, p.tenantID, p.nonce, p.claims); err != nil {
		return "invalid_identity_confirmation", err
	}
	return "", nil
}

// passkeyProof proves a reader by an assertion from one of their passkeys,
// checked and spent the way an identity confirmation is.
type passkeyProof struct {
	s              *apiServer
	tenant         dbmodels.Tenant
	user           dbmodels.User
	credentialJSON string
	confirmation   passkeyConfirmation
}

func (p *passkeyProof) Verify(ctx context.Context, store credentialflow.Store, _ credentialflow.Account) (string, error) {
	confirmation, err := p.s.verifyPasskeyConfirmation(ctx, store.Queries(ctx), p.tenant, p.user, p.credentialJSON)
	if err != nil {
		return "invalid_passkey_confirmation", err
	}
	p.confirmation = confirmation
	return "", nil
}

func (p *passkeyProof) Spend(ctx context.Context, q dbmodels.Querier) (string, error) {
	if err := p.s.spendPasskeyConfirmation(ctx, q, p.tenant.ID, p.user.ID, p.confirmation); err != nil {
		return "invalid_passkey_confirmation", err
	}
	return "", nil
}
