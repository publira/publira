package adminapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/maileventsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretupdate"
)

func (s *adminServer) ListMailEventProviders(
	ctx context.Context,
	req *publiraadminv1.ListMailEventProvidersRequest,
) (*publiraadminv1.ListMailEventProvidersResponse, error) {
	if _, err := s.tenantByContext(ctx, req.Tenant); err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	return &publiraadminv1.ListMailEventProvidersResponse{
		Providers: maileventsettings.ProvidersProto(s.mailEvents),
	}, nil
}

func (s *adminServer) GetTenantMailEventSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantMailEventSettingsRequest,
) (*publiraadminv1.GetTenantMailEventSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	settings, err := maileventsettings.Get(ctx, s.queriesFor(ctx), s.mailEvents, maileventsettings.OfTenant(tenant.ID))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant mail event settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantMailEventSettingsResponse{Settings: settings.Proto()}, nil
}

func (s *adminServer) UpdateTenantMailEventSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantMailEventSettingsRequest,
) (*publiraadminv1.UpdateTenantMailEventSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	fields := make([]maileventsettings.FieldUpdate, 0, len(req.Fields))
	for _, field := range req.Fields {
		fields = append(fields, maileventsettings.FieldUpdate{
			Name:  field.Name,
			Mode:  secretupdate.Mode(field.Mode),
			Value: field.Value,
		})
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant mail event settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)
	saved, changes, err := maileventsettings.Save(ctx, txq, s.mailEvents, s.encryptor, maileventsettings.OfTenant(tenant.ID), maileventsettings.SaveParams{
		Provider:         req.Provider,
		Enabled:          req.Enabled,
		Fields:           fields,
		ExpectedRevision: req.ExpectedRevision,
	})
	if err != nil {
		return nil, s.mailEventSettingsSaveError(ctx, tenant.ID, err)
	}
	if changes != "" {
		if err := auditlog.WriteTenant(ctx, txq, s.logger, auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: session.User.ID,
			ActorRole:   session.Role,
			Action:      maileventsettings.ActionTenantUpdated,
			TargetType:  maileventsettings.TargetType,
			TargetID:    tenant.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			Reason:      changes,
			ClientIP:    clientip.FromContext(ctx),
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to audit tenant mail event settings", err, "tenant_id", tenant.ID.String())
		}
		if err := tx.Commit(); err != nil {
			return nil, s.internalDBError(ctx, "failed to commit tenant mail event settings", err, "tenant_id", tenant.ID.String())
		}
	}
	return &publiraadminv1.UpdateTenantMailEventSettingsResponse{Settings: saved.Proto()}, nil
}

func (s *adminServer) mailEventSettingsSaveError(ctx context.Context, tenantID uuid.UUID, err error) error {
	if errors.Is(err, maileventsettings.ErrConflict) {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantSettingsChanged)
	}
	if refusal := maileventsettings.RefusalError(err); refusal != nil {
		return refusal
	}
	return s.internalDBError(ctx, "failed to save tenant mail event settings", err, "tenant_id", tenantID.String())
}
