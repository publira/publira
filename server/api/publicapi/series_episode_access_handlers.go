package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// GetSeriesEpisodeAccess answers, for every episode GetSeriesDetail lists of one
// series, the access state GetEpisodeDetail answers for that episode alone.
func (s *apiServer) GetSeriesEpisodeAccess(
	ctx context.Context,
	req *publirav1.GetSeriesEpisodeAccessRequest,
) (*publirav1.GetSeriesEpisodeAccessResponse, error) {
	seriesID, err := requestRecordID("series_id", req.SeriesId)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	previewedSeriesID := s.previewedSeriesID(ctx, tenant.ID, req.PreviewGrant)
	series, err := s.queriesFor(ctx).GetPublishedSeriesAgeRating(ctx, dbmodels.GetPublishedSeriesAgeRatingParams{
		TenantID:          tenant.ID,
		Surface:           surface,
		ID:                seriesID,
		PreviewedSeriesID: previewedSeriesID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to get series for episode access", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	requiredMinimumAge, err := s.requiredMinimumAgeForSeries(ctx, tenant.ID, series.AgeRating)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve the tenant age rule for a series", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}

	// A rejected session reads as a guest. Any other failure is reported: a
	// guest's answer would offer a signed-in reader what they already hold.
	var reader dbmodels.User
	userID := uuid.NullUUID{}
	if _, hasBearer := auth.BearerTokenFromHeader(rpcmiddleware.RequestHeader(ctx)); hasBearer {
		session, authErr := s.authenticateAccessToken(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
		if authErr != nil {
			if connect.CodeOf(authErr) != connect.CodeUnauthenticated {
				return nil, authErr
			}
			s.logger.InfoContext(ctx, "series episode access: bearer session rejected, continuing without it",
				"tenant_id", tenant.ID.String(),
				"series_id", seriesID.String(),
				"code", connect.CodeOf(authErr).String(),
			)
		} else {
			reader = session.User
			userID = uuid.NullUUID{UUID: reader.ID, Valid: true}
		}
	}

	clearsAgeGate, err := s.readerClearsMinimumAge(ctx, tenant, requiredMinimumAge, reader.BirthDate)
	if err != nil {
		return nil, s.internalError(ctx, "failed to check the reader against the tenant age rule", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}

	rows, err := s.queriesFor(ctx).ListPublishedEpisodeAccessInSeries(ctx, dbmodels.ListPublishedEpisodeAccessInSeriesParams{
		Surface:           surface,
		UserID:            userID,
		TenantID:          tenant.ID,
		SeriesID:          series.ID,
		PreviewedSeriesID: previewedSeriesID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode access in a series", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	res := &publirav1.GetSeriesEpisodeAccessResponse{
		Episodes: make([]*publirav1.SeriesEpisodeAccess, 0, len(rows)),
	}
	for _, row := range rows {
		access := episodeAccessFor(clearsAgeGate, row.FreeToEveryone, row.GrantKind != "")
		entitlementSource := publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_UNSPECIFIED
		if access == publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
			entitlementSource, err = episodeEntitlementSourceFromGrantKind(row.GrantKind)
			if err != nil {
				return nil, s.internalError(ctx, "episode grant holds a kind this build does not know", err, "tenant_id", tenant.ID.String(), "episode_id", row.ID.String())
			}
		}
		res.Episodes = append(res.Episodes, &publirav1.SeriesEpisodeAccess{
			EpisodeId:         row.ID.String(),
			EpisodePublicId:   row.PublicID,
			Access:            access,
			Owned:             row.Owned,
			EntitlementSource: entitlementSource,
		})
	}
	res.Remainder, err = s.seriesRemainderOffer(ctx, tenant.ID, series.ID, surface, userID, previewedSeriesID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to quote the rest of a series", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	return noStorePrivateResponse(ctx, res), nil
}
