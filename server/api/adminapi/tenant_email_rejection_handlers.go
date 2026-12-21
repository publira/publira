package adminapi

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrejection"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func tenantEmailRejectionSettingsToProto(settings emailrejection.Settings) *publiraadminv1.TenantEmailRejectionSettings {
	entries := settings.Entries
	if entries == nil {
		entries = []string{}
	}
	return &publiraadminv1.TenantEmailRejectionSettings{
		RejectDisposableDomains: settings.RejectDisposableDomains,
		Entries:                 entries,
	}
}

// disposableDomainListAvailable answers whether the platform policy names a
// disposable-domain list, which is what the tenant's switch refuses against.
func (s *adminServer) disposableDomainListAvailable(ctx context.Context) (bool, error) {
	policy, _, err := platformpolicy.Read(ctx, s.queriesFor(ctx))
	if err != nil {
		return false, s.internalDBError(ctx, "failed to read platform policy", err)
	}
	return policy.DisposableEmailDomainsURL != "", nil
}

func (s *adminServer) GetTenantEmailRejectionSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantEmailRejectionSettingsRequest,
) (*publiraadminv1.GetTenantEmailRejectionSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	settings, err := emailrejection.Get(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant email rejection settings", err, "tenant_id", tenant.ID.String())
	}
	available, err := s.disposableDomainListAvailable(ctx)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetTenantEmailRejectionSettingsResponse{
		Settings:                      tenantEmailRejectionSettingsToProto(settings),
		DisposableDomainListAvailable: available,
		Revision:                      settings.Revision,
	}, nil
}

func (s *adminServer) UpdateTenantEmailRejectionSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantEmailRejectionSettingsRequest,
) (*publiraadminv1.UpdateTenantEmailRejectionSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	if req.Settings == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "settings is required")
	}
	input := emailrejection.Settings{
		RejectDisposableDomains: req.Settings.GetRejectDisposableDomains(),
		Entries:                 req.Settings.GetEntries(),
	}
	// Validated before the transaction, so a list with a typo costs no write.
	if _, err := emailrejection.NormalizeEntries(input.Entries); err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "settings.entries")
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant email rejection settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	settings, changed, err := emailrejection.Update(ctx, txq, tenant.ID, input, req.ExpectedRevision)
	if err != nil {
		if errors.Is(err, emailrejection.ErrRevisionConflict) {
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantSettingsChanged)
		}
		return nil, s.internalDBError(ctx, "failed to update tenant email rejection settings", err, "tenant_id", tenant.ID.String())
	}
	if !changed {
		return s.tenantEmailRejectionSettingsResponse(ctx, settings)
	}
	if err := auditlog.WriteTenant(ctx, txq, s.logger, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: session.User.ID,
		ActorRole:   session.Role,
		Action:      emailrejection.ActionSettingsUpdated,
		TargetType:  "tenant_email_rejection_settings",
		TargetID:    tenant.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		Reason:      emailRejectionSettingsAuditReason(settings),
		ClientIP:    clientip.FromContext(ctx),
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to audit tenant email rejection settings", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant email rejection settings", err, "tenant_id", tenant.ID.String())
	}
	return s.tenantEmailRejectionSettingsResponse(ctx, settings)
}

func (s *adminServer) tenantEmailRejectionSettingsResponse(
	ctx context.Context,
	settings emailrejection.Settings,
) (*publiraadminv1.UpdateTenantEmailRejectionSettingsResponse, error) {
	available, err := s.disposableDomainListAvailable(ctx)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateTenantEmailRejectionSettingsResponse{
		Settings:                      tenantEmailRejectionSettingsToProto(settings),
		DisposableDomainListAvailable: available,
		Revision:                      settings.Revision,
	}, nil
}

// emailRejectionSettingsAuditReason names the switch and how long the list
// is, and never an entry: an address a tenant refuses is a reader's address.
func emailRejectionSettingsAuditReason(settings emailrejection.Settings) string {
	return fmt.Sprintf("reject_disposable_domains=%t, entries=%d", settings.RejectDisposableDomains, len(settings.Entries))
}
