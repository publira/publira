package adminapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/episodeimagesettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func tenantEpisodeImageSettingsToProto(settings episodeimagesettings.Settings) *publiraadminv1.TenantEpisodeImageSettings {
	return &publiraadminv1.TenantEpisodeImageSettings{PagesShuffled: settings.PagesShuffled}
}

// deliversPagesAsPuzzles reports whether the image routes deliver the tenant's
// episode pages as puzzles, which decides the URLs of the pages.
func (s *adminServer) deliversPagesAsPuzzles(ctx context.Context, tenantID uuid.UUID) (bool, error) {
	if s.pageProcessor == nil {
		return false, nil
	}
	settings, err := episodeimagesettings.Get(ctx, s.queriesFor(ctx), tenantID)
	if err != nil {
		return false, s.internalDBError(ctx, "failed to get tenant episode image settings", err, "tenant_id", tenantID.String())
	}
	return settings.PagesShuffled, nil
}

func (s *adminServer) GetTenantEpisodeImageSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantEpisodeImageSettingsRequest,
) (*publiraadminv1.GetTenantEpisodeImageSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	settings, err := episodeimagesettings.Get(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant episode image settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantEpisodeImageSettingsResponse{
		Settings:               tenantEpisodeImageSettingsToProto(settings),
		Revision:               settings.Revision,
		PageShufflingAvailable: s.pageProcessor != nil,
	}, nil
}

func (s *adminServer) UpdateTenantEpisodeImageSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantEpisodeImageSettingsRequest,
) (*publiraadminv1.UpdateTenantEpisodeImageSettingsResponse, error) {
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

	var stored episodeimagesettings.Settings
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		var changed bool
		var err error
		stored, changed, err = episodeimagesettings.Update(txCtx, s.queriesFor(txCtx), tenant.ID, req.Settings.GetPagesShuffled(), req.ExpectedRevision, s.pageProcessor != nil)
		switch {
		case errors.Is(err, episodeimagesettings.ErrRevisionConflict):
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantSettingsChanged)
		case errors.Is(err, episodeimagesettings.ErrNoProcessor):
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonImageProcessorNotConfigured)
		case err != nil:
			return nil, s.internalDBError(ctx, "failed to update tenant episode image settings", err, "tenant_id", tenant.ID.String())
		case !changed:
			return nil, nil
		}
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, episodeimagesettings.ActionSettingsUpdated, episodeimagesettings.AuditTargetType); err != nil {
			return nil, err
		}
		// The site holds the URLs of the pages, which change with the setting.
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.UpdateTenantEpisodeImageSettingsResponse{
		Settings: tenantEpisodeImageSettingsToProto(stored),
		Revision: stored.Revision,
	}, nil
}
