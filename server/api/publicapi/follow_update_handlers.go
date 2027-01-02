package publicapi

import (
	"context"
	"database/sql"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultFollowUpdatePageSize = int32(20)
	maxFollowUpdatePageSize     = int32(100)
)

// ListMyFollowUpdates answers what is new in what a member follows: the
// episodes that have arrived in the series and the creators they follow, most
// recently published first.
//
// The keyset scan is kept to the member's own follows and the episode columns
// a row shows; the series card beside each of them is a second query, the way
// ListMyRecentSeries builds its page. One series can carry several of the
// episodes on a page, so the cards are looked up once per series and shared by
// the rows that name it.
func (s *apiServer) ListMyFollowUpdates(
	ctx context.Context,
	req *publirav1.ListMyFollowUpdatesRequest,
) (*publirav1.ListMyFollowUpdatesResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "follow"); err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultFollowUpdatePageSize, maxFollowUpdatePageSize)
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, pagination.DecodeTimeUUID)
	if err != nil {
		return nil, err
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.followUpdatePage(ctx, tenant.ID, user.ID, surface, readerLocale, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list follow updates", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	seriesIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		seriesIDs = append(seriesIDs, row.SeriesID)
	}
	seriesByID, err := s.publishedSeriesByID(ctx, images, tenant.ID, surface, readerLocale, seriesIDs)
	if err != nil {
		return nil, err
	}

	items := make([]*publirav1.FollowUpdate, 0, len(rows))
	episodes := make([]*publiratypesv1.Episode, 0, len(rows))
	for _, row := range rows {
		series, ok := seriesByID[row.SeriesID]
		// Unpublished between the two queries: drop the row rather than name an
		// episode of a series the storefront no longer carries.
		if !ok {
			continue
		}
		episode := protomapper.Episode(protomapper.EpisodeRow{
			ID:          row.EpisodeID,
			PublicID:    row.EpisodePublicID,
			Title:       row.EpisodeTitle,
			Locale:      row.EpisodeTitleLocale,
			OrderIndex:  row.EpisodeOrderIndex,
			PublishedAt: row.PublishedAt,
		})
		items = append(items, &publirav1.FollowUpdate{Series: series, Episode: episode})
		episodes = append(episodes, episode)
	}
	if err := s.fillEpisodeEyeCatches(ctx, images, tenant.ID, episodes...); err != nil {
		return nil, err
	}
	states, err := s.readerEpisodeStates(ctx, tenant, user, episodes...)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		state := states[item.Episode.Id]
		item.Access = state.access
		item.Finished = state.finished
	}

	res := &publirav1.ListMyFollowUpdatesResponse{Updates: items}
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(pagination.ListKey{}, cursor, keys, rows, hasMore, func(row dbmodels.ListMyFollowUpdatesDescRow) (time.Time, uuid.UUID) {
		return row.PublishedAt.Time, row.EpisodeID
	})
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)

	return noStorePrivateResponse(ctx, res), nil
}

// followUpdatePage runs the keyset scan in the direction the cursor asks for.
// The ascending query carries the previous-page direction and returns the same
// columns, so its rows are converted rather than mapped through a third type.
func (s *apiServer) followUpdatePage(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface string,
	locale string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.ListMyFollowUpdatesDescRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListMyFollowUpdatesDescParams{
		TenantID:          tenantID,
		UserID:            userID,
		Surface:           surface,
		Locale:            locale,
		CursorPublishedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		CursorEpisodeID:   uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:             limit,
	}
	if direction == pagination.Backward {
		ascending, err := queries.ListMyFollowUpdatesAsc(ctx, dbmodels.ListMyFollowUpdatesAscParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListMyFollowUpdatesDescRow, 0, len(ascending))
		for _, row := range ascending {
			rows = append(rows, dbmodels.ListMyFollowUpdatesDescRow(row))
		}
		return rows, nil
	}

	return queries.ListMyFollowUpdatesDesc(ctx, params)
}
