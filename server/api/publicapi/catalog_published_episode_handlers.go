package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

const (
	defaultPublishedEpisodePageSize = int32(20)
	maxPublishedEpisodePageSize     = int32(100)
)

// publishedEpisodeListKey names the episode list a cursor points into.
func publishedEpisodeListKey(latestPerSeries bool) pagination.ListKey {
	return pagination.NewListKey("published_at_desc").Flag("latest_per_series", latestPerSeries)
}

// ListPublishedEpisodes answers what is new in the whole catalogue: the
// tenant's published episodes, most recently published first, each with the
// card of its series. The cards are a second query, looked up once per series
// however many of its episodes the page holds.
func (s *apiServer) ListPublishedEpisodes(
	ctx context.Context,
	req *publirav1.ListPublishedEpisodesRequest,
) (*publirav1.ListPublishedEpisodesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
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
	limit := pagination.NormalizeLimit(req.Limit, defaultPublishedEpisodePageSize, maxPublishedEpisodePageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := publishedEpisodeListKey(req.LatestPerSeries)
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if errors.Is(err, pagination.ErrListMismatch) {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token was issued for another filter")
		}
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.publishedEpisodePage(ctx, dbmodels.ListPublishedEpisodesDescParams{
		TenantID:          tenant.ID,
		Surface:           surface,
		Locale:            readerLocale,
		LatestPerSeries:   req.LatestPerSeries,
		CursorPublishedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		CursorEpisodeID:   uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:             limit + 1,
	}, cursor.Direction)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published episodes", err, "tenant_id", tenant.ID.String())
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

	items := make([]*publirav1.PublishedEpisode, 0, len(rows))
	episodes := make([]*publirattypesv1.Episode, 0, len(rows))
	for _, row := range rows {
		series, ok := seriesByID[row.SeriesID]
		// Unpublished between the two queries: drop the row rather than name an
		// episode of a series the storefront no longer carries.
		if !ok {
			continue
		}
		episode := protomapper.EpisodeFromListPublishedEpisodesRow(row)
		items = append(items, &publirav1.PublishedEpisode{Series: series, Episode: episode})
		episodes = append(episodes, episode)
	}
	if err := s.fillEpisodeEyeCatches(ctx, images, tenant.ID, episodes...); err != nil {
		return nil, err
	}

	res := &publirav1.ListPublishedEpisodesResponse{Episodes: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			first := rows[0]
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, first.PublishedAt, first.EpisodeID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.PublishedAt, last.EpisodeID)
		}
	// An empty page means the boundary row moved. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)

	return res, nil
}

// publishedEpisodePage runs the keyset scan in the direction the cursor asks
// for. Both queries return the same columns, so the ascending rows are
// converted rather than mapped through a third type.
func (s *apiServer) publishedEpisodePage(
	ctx context.Context,
	params dbmodels.ListPublishedEpisodesDescParams,
	direction pagination.Direction,
) ([]dbmodels.ListPublishedEpisodesDescRow, error) {
	queries := s.queriesFor(ctx)
	if direction != pagination.Backward {
		return queries.ListPublishedEpisodesDesc(ctx, params)
	}
	ascending, err := queries.ListPublishedEpisodesAsc(ctx, dbmodels.ListPublishedEpisodesAscParams(params))
	if err != nil {
		return nil, err
	}
	rows := make([]dbmodels.ListPublishedEpisodesDescRow, 0, len(ascending))
	for _, row := range ascending {
		rows = append(rows, dbmodels.ListPublishedEpisodesDescRow(row))
	}
	return rows, nil
}
