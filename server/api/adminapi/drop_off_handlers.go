package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenanttz"
)

var errDropOffEpisodeNotFound = errors.New("episode not found")

// GetEpisodeDropOff reports how many of one episode's readers reached each of
// its pages over a period of the tenant's days. The counts are the daily
// aggregates of the readers' saved positions, so a day reaches the report once
// aggregate-content-stats has rebuilt it.
func (s *adminServer) GetEpisodeDropOff(
	ctx context.Context,
	req *publiraadminv1.GetEpisodeDropOffRequest,
) (*publiraadminv1.GetEpisodeDropOffResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	period, err := parseStatsPeriod(req.StartDate, req.EndDate)
	if err != nil {
		return nil, err
	}

	episode, err := s.dropOffEpisodeFor(ctx, tenant, req.EpisodeId, req.EpisodePublicId) //nolint:staticcheck // read the deprecated field for requests from the previous release
	if err != nil {
		return nil, err
	}
	return s.episodeDropOff(ctx, tenant, episode, period)
}

// dropOffEpisode is the episode a drop-off report is read for, by both of its
// identifiers, and the pages it has now.
type dropOffEpisode struct {
	id        uuid.UUID
	publicID  string
	pageCount int32
}

// dropOffEpisodeFor resolves the tenant's episode a request names by rawID,
// or by rawPublicID while that is empty. Naming none is not_found, as naming
// one the tenant does not have is.
func (s *adminServer) dropOffEpisodeFor(
	ctx context.Context,
	tenant dbmodels.Tenant,
	rawID, rawPublicID string,
) (dropOffEpisode, error) {
	id, publicID, err := listFilterID(rawID, rawPublicID, "episode_id")
	if err != nil {
		return dropOffEpisode{}, err
	}
	queries := s.queriesFor(ctx)
	var episode dropOffEpisode
	field := "episode_id"
	if id != uuid.Nil {
		var row dbmodels.GetEpisodePageCountByIDRow
		row, err = queries.GetEpisodePageCountByID(ctx, dbmodels.GetEpisodePageCountByIDParams{
			TenantID: tenant.ID,
			ID:       id,
		})
		episode = dropOffEpisode{id: row.ID, publicID: row.PublicID, pageCount: row.PageCount}
	} else {
		field = "episode_public_id"
		var row dbmodels.GetEpisodePageCountByPublicIDRow
		row, err = queries.GetEpisodePageCountByPublicID(ctx, dbmodels.GetEpisodePageCountByPublicIDParams{
			TenantID: tenant.ID,
			PublicID: publicID,
		})
		episode = dropOffEpisode{id: row.ID, publicID: row.PublicID, pageCount: row.PageCount}
	}
	if errors.Is(err, sql.ErrNoRows) {
		return dropOffEpisode{}, rpcerrors.NewFieldViolationError(connect.CodeNotFound, errDropOffEpisodeNotFound, field)
	}
	if err != nil {
		return dropOffEpisode{}, s.internalDBError(ctx, "failed to resolve episode for drop-off", err, "tenant_id", tenant.ID.String())
	}
	return episode, nil
}

// episodeDropOff reads the page reach of the tenant's episode over the period.
func (s *adminServer) episodeDropOff(
	ctx context.Context,
	tenant dbmodels.Tenant,
	episode dropOffEpisode,
	period statsPeriod,
) (*publiraadminv1.GetEpisodeDropOffResponse, error) {
	queries := s.queriesFor(ctx)
	reach, err := queries.ListEpisodePageReach(ctx, dbmodels.ListEpisodePageReachParams{
		TenantID:  tenant.ID,
		EpisodeID: episode.id,
		PageCount: episode.pageCount,
		StartDate: period.start,
		EndDate:   period.end,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the page reach of an episode", err, "tenant_id", tenant.ID.String())
	}

	pages := make([]*publiraadminv1.EpisodePageReach, 0, len(reach))
	for _, page := range reach {
		pages = append(pages, &publiraadminv1.EpisodePageReach{
			PageIndex:   page.PageIndex,
			ReaderCount: page.ReaderCount,
		})
	}
	return &publiraadminv1.GetEpisodeDropOffResponse{
		Pages:     pages,
		PageCount: episode.pageCount,
		StartDate: period.start.Format(time.DateOnly),
		EndDate:   period.end.Format(time.DateOnly),
		TimeZone:  tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, queries)),
	}, nil
}
