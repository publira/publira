package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
)

func (s *adminServer) IssueSeriesPreviewGrant(
	ctx context.Context,
	req *publiraadminv1.IssueSeriesPreviewGrantRequest,
) (*publiraadminv1.IssueSeriesPreviewGrantResponse, error) {
	sessionCtx, err := s.requireTenantAuditor(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}
	series, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenant.ID, ID: seriesID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to get the series to preview", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	if s.tokens == nil {
		return nil, connect.NewError(connect.CodeInternal, "internal server error")
	}
	grant, expiresAt, err := s.tokens.IssueSeriesPreviewGrant(sessionCtx.User.PublicID, tenant.ID, series.ID, time.Now())
	if err != nil {
		return nil, s.internalError(ctx, "failed to issue a series preview grant", err, "tenant_id", tenant.ID.String(), "series_id", series.ID.String())
	}

	// Whoever holds the grant reads the series before it is public, and the
	// entry is the only record of who let them, so the grant is answered only
	// once the entry has landed.
	if err := s.writeChangeAudit(ctx, s.queriesFor(ctx), auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "series_preview_grant_issued",
		TargetType:  "series",
		TargetID:    series.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.IssueSeriesPreviewGrantResponse{
		PreviewGrant: grant,
		ExpiresAt:    apitime.Format(expiresAt),
	}, nil
}
