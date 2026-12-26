package adminapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fcmsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/secretcrypto"
)

func (s *adminServer) fcmStore(ctx context.Context) *fcmsettings.Store {
	return fcmsettings.New(s.queriesFor(ctx), s.encryptor, nil)
}

// changeFcmSettings runs change on a store over a transaction of its own,
// which writes the change's entry with the change, and commits the two
// together.
func (s *adminServer) changeFcmSettings(ctx context.Context, tenantID uuid.UUID, change func(*fcmsettings.Store) error) error {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin the fcm settings transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)
	if err := change(fcmsettings.New(txq, s.encryptor, txq)); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the fcm settings", err, "tenant_id", tenantID.String())
	}
	return nil
}

func tenantFcmSettingsToProto(settings fcmsettings.Settings) *publiraadminv1.TenantFcmSettings {
	if !settings.Configured {
		return &publiraadminv1.TenantFcmSettings{}
	}
	return &publiraadminv1.TenantFcmSettings{
		Configured:  true,
		ProjectId:   settings.ProjectID,
		ClientEmail: settings.ClientEmail,
		UpdatedAt:   apitime.Format(settings.UpdatedAt),
	}
}

// mapFcmSettingsSaveError answers a refusal the caller can act on. The
// messages are the package's own, which name a field and never a value.
func mapFcmSettingsSaveError(err error) error {
	switch {
	case errors.Is(err, fcmsettings.ErrProjectIDRequired),
		errors.Is(err, fcmsettings.ErrProjectMismatch),
		errors.Is(err, fcmsettings.ErrInvalidCredentials):
		return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	case errors.Is(err, secretcrypto.ErrUnavailable):
		return connect.NewError(connect.CodeFailedPrecondition, "secret encryption is not configured")
	default:
		return nil
	}
}

func fcmAuditMeta(ctx context.Context, sessionCtx rpcmiddleware.SessionContext, tenantPublicID string) fcmsettings.AuditMeta {
	return fcmsettings.AuditMeta{
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		ClientIP:    clientip.FromContext(ctx),
		TargetID:    tenantPublicID,
	}
}

func (s *adminServer) GetTenantFcmSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantFcmSettingsRequest,
) (*publiraadminv1.GetTenantFcmSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	settings, err := s.fcmStore(ctx).Get(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant fcm settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantFcmSettingsResponse{
		Settings: tenantFcmSettingsToProto(settings),
	}, nil
}

func (s *adminServer) SaveTenantFcmCredentials(
	ctx context.Context,
	req *publiraadminv1.SaveTenantFcmCredentialsRequest,
) (*publiraadminv1.SaveTenantFcmCredentialsResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	audit := fcmAuditMeta(ctx, sessionCtx, tenant.PublicID)

	var settings fcmsettings.Settings
	if err := s.changeFcmSettings(ctx, tenant.ID, func(store *fcmsettings.Store) error {
		saved, err := store.Save(ctx, tenant.ID, req.ProjectId, req.ServiceAccountJson, audit)
		if err != nil {
			if mapped := mapFcmSettingsSaveError(err); mapped != nil {
				return mapped
			}
			return s.internalDBError(ctx, "failed to save tenant fcm credentials", err, "tenant_id", tenant.ID.String())
		}
		settings = saved
		return nil
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.SaveTenantFcmCredentialsResponse{
		Settings: tenantFcmSettingsToProto(settings),
	}, nil
}

func (s *adminServer) DeleteTenantFcmCredentials(
	ctx context.Context,
	req *publiraadminv1.DeleteTenantFcmCredentialsRequest,
) (*publiraadminv1.DeleteTenantFcmCredentialsResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	audit := fcmAuditMeta(ctx, sessionCtx, tenant.PublicID)

	if err := s.changeFcmSettings(ctx, tenant.ID, func(store *fcmsettings.Store) error {
		if err := store.Delete(ctx, tenant.ID, audit); err != nil {
			return s.internalDBError(ctx, "failed to delete tenant fcm credentials", err, "tenant_id", tenant.ID.String())
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.DeleteTenantFcmCredentialsResponse{
		Settings: tenantFcmSettingsToProto(fcmsettings.Settings{}),
	}, nil
}
