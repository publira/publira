package adminapi

import (
	"context"
	"database/sql"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/pagination"
)

// episodePeriodScope is the one episode or series a list of free windows or
// campaign prices covers, and the key its tokens are bound to. Exactly one of
// the two ids is set.
type episodePeriodScope struct {
	episodeID uuid.NullUUID
	seriesID  uuid.NullUUID
	listKey   pagination.ListKey
}

// parseEpisodePeriodScope reads the case of a request's scope oneof that is set:
// its field name, and the primary key it holds. A list of every period of the
// tenant is not something the console shows, so an unset scope, whose field is
// empty, is refused.
func parseEpisodePeriodScope(field, raw string) (episodePeriodScope, error) {
	if field == "" {
		return episodePeriodScope{}, connect.NewError(connect.CodeInvalidArgument, "episode_id or series_id is required")
	}
	id, err := parseRecordID(raw, field)
	if err != nil {
		return episodePeriodScope{}, err
	}
	scope := episodePeriodScope{listKey: pagination.NewListKey("starts_at_desc").Value(field, id.String())}
	if field == "episode_id" {
		scope.episodeID = uuid.NullUUID{UUID: id, Valid: true}
	} else {
		scope.seriesID = uuid.NullUUID{UUID: id, Valid: true}
	}
	return scope, nil
}

// periodsByEpisodeParams and periodsBySeriesParams have the fields of the
// parameters sqlc generates for the queries of episodePeriodQueries, so they
// convert to each of them.
type periodsByEpisodeParams struct {
	TenantID        uuid.UUID
	EpisodeID       uuid.UUID
	CursorID        uuid.NullUUID
	CursorInclusive bool
	CursorStartsAt  sql.NullTime
	Limit           int32
}

type periodsBySeriesParams struct {
	CursorID        uuid.NullUUID
	CursorInclusive bool
	CursorStartsAt  sql.NullTime
	Limit           int32
	TenantID        uuid.UUID
	SeriesID        uuid.UUID
}

// episodePeriodQueries are the queries behind one list of periods. Each scope
// has queries of its own, so neither is planned around a filter it does not use.
type episodePeriodQueries[Row any] struct {
	byEpisodeAsc  func(context.Context, periodsByEpisodeParams) ([]Row, error)
	byEpisodeDesc func(context.Context, periodsByEpisodeParams) ([]Row, error)
	bySeriesAsc   func(context.Context, periodsBySeriesParams) ([]Row, error)
	bySeriesDesc  func(context.Context, periodsBySeriesParams) ([]Row, error)
}

// page runs the keyset query for one page. The list reads latest start first, so
// a backward page is scanned by the ascending query and put back into display
// order by pagination.Page.
func (q episodePeriodQueries[Row]) page(
	ctx context.Context,
	tenantID uuid.UUID,
	scope episodePeriodScope,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]Row, error) {
	cursorID := uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid}
	cursorStartsAt := sql.NullTime{Time: keys.Time, Valid: keys.Valid}

	if scope.episodeID.Valid {
		query := q.byEpisodeDesc
		if direction == pagination.Backward {
			query = q.byEpisodeAsc
		}
		return query(ctx, periodsByEpisodeParams{
			TenantID:        tenantID,
			EpisodeID:       scope.episodeID.UUID,
			CursorID:        cursorID,
			CursorInclusive: keys.Inclusive,
			CursorStartsAt:  cursorStartsAt,
			Limit:           limit,
		})
	}

	query := q.bySeriesDesc
	if direction == pagination.Backward {
		query = q.bySeriesAsc
	}
	return query(ctx, periodsBySeriesParams{
		CursorID:        cursorID,
		CursorInclusive: keys.Inclusive,
		CursorStartsAt:  cursorStartsAt,
		Limit:           limit,
		TenantID:        tenantID,
		SeriesID:        scope.seriesID.UUID,
	})
}
