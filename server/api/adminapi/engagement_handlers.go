package adminapi

import (
	"context"
	"database/sql"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/readthrough"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenanttz"
)

const (
	defaultEpisodeReadThroughPageSize = int32(20)
	maxEpisodeReadThroughPageSize     = int32(100)
)

// episodeReadThroughRow is one aggregated episode, from whichever sort
// direction the page was scanned in.
type episodeReadThroughRow struct {
	episodeID       uuid.UUID
	seriesID        uuid.UUID
	completeCount   int64
	memberViewCount int64
	episodePublicID string
	episodeTitle    string
	seriesPublicID  string
	seriesTitle     string
}

func mapEpisodeReadThroughDescRows(rows []dbmodels.ListEpisodeReadThroughDescRow) []episodeReadThroughRow {
	mapped := make([]episodeReadThroughRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, episodeReadThroughRow{
			episodeID:       row.EpisodeID,
			seriesID:        row.SeriesID,
			completeCount:   row.CompleteCount,
			memberViewCount: row.MemberViewCount,
			episodePublicID: row.EpisodePublicID,
			episodeTitle:    row.EpisodeTitle,
			seriesPublicID:  row.SeriesPublicID,
			seriesTitle:     row.SeriesTitle,
		})
	}
	return mapped
}

func mapEpisodeReadThroughAscRows(rows []dbmodels.ListEpisodeReadThroughAscRow) []episodeReadThroughRow {
	mapped := make([]episodeReadThroughRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, episodeReadThroughRow{
			episodeID:       row.EpisodeID,
			seriesID:        row.SeriesID,
			completeCount:   row.CompleteCount,
			memberViewCount: row.MemberViewCount,
			episodePublicID: row.EpisodePublicID,
			episodeTitle:    row.EpisodeTitle,
			seriesPublicID:  row.SeriesPublicID,
			seriesTitle:     row.SeriesTitle,
		})
	}
	return mapped
}

func (s *adminServer) episodeReadThroughPage(
	ctx context.Context,
	tenantID uuid.UUID,
	period readthrough.Period,
	keys pagination.CountUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]episodeReadThroughRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListEpisodeReadThroughAsc(ctx, dbmodels.ListEpisodeReadThroughAscParams{
			TenantID:            tenantID,
			PeriodStart:         period.Start,
			PeriodEnd:           period.End,
			CursorEntityID:      uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorCompleteCount: sql.NullInt64{Int64: keys.Count, Valid: keys.Valid},
			CursorInclusive:     keys.Inclusive,
			Limit:               limit,
		})
		if err != nil {
			return nil, err
		}
		return mapEpisodeReadThroughAscRows(rows), nil
	}

	rows, err := queries.ListEpisodeReadThroughDesc(ctx, dbmodels.ListEpisodeReadThroughDescParams{
		TenantID:            tenantID,
		PeriodStart:         period.Start,
		PeriodEnd:           period.End,
		CursorEntityID:      uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorCompleteCount: sql.NullInt64{Int64: keys.Count, Valid: keys.Valid},
		CursorInclusive:     keys.Inclusive,
		Limit:               limit,
	})
	if err != nil {
		return nil, err
	}
	return mapEpisodeReadThroughDescRows(rows), nil
}

// episodeReadThroughListKey binds the report's tokens to its period: the
// window slides at the tenant's midnight, and a boundary row of one day's
// ranking sits elsewhere in the next.
func episodeReadThroughListKey(period readthrough.Period) pagination.ListKey {
	return pagination.NewListKey("episode_complete_count_desc").
		Value("from", period.Start.Format(time.DateOnly)).
		Value("to", period.End.Format(time.DateOnly))
}

// ListEpisodeReadThrough reports how many members finished each episode over a
// fixed recent window, alongside the member views that finishing was measured
// against.
//
// Both counts read content_daily_stats rather than content_events: the report
// spans weeks, and the raw log is purged long before that window is. Which
// means an episode read today appears here once the daily aggregate has run,
// not the moment the member finishes it.
func (s *adminServer) ListEpisodeReadThrough(
	ctx context.Context,
	req *publiraadminv1.ListEpisodeReadThroughRequest,
) (*publiraadminv1.ListEpisodeReadThroughResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultEpisodeReadThroughPageSize, maxEpisodeReadThroughPageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}

	timeZone := tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx)))
	location, err := time.LoadLocation(timeZone)
	if err != nil {
		// A stored zone nothing can load leaves no honest day to count in.
		// Reporting the period in some other zone would be a different report
		// wearing this one's numbers, so the read fails instead.
		return nil, s.internalError(ctx, "failed to load the tenant time zone", err,
			"tenant_id", tenant.ID.String(), "time_zone", timeZone)
	}
	period := readthrough.Resolve(time.Now(), location)
	listKey := episodeReadThroughListKey(period)
	var keys pagination.CountUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeCountUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	totals, err := s.queriesFor(ctx).GetEpisodeReadThroughTotals(ctx, dbmodels.GetEpisodeReadThroughTotalsParams{
		TenantID:    tenant.ID,
		PeriodStart: period.Start,
		PeriodEnd:   period.End,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to total episode read-through", err, "tenant_id", tenant.ID.String())
	}

	rows, err := s.episodeReadThroughPage(ctx, tenant.ID, period, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode read-through", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	episodes := make([]*publiraadminv1.EpisodeReadThrough, 0, len(rows))
	for _, row := range rows {
		episodes = append(episodes, &publiraadminv1.EpisodeReadThrough{
			SeriesId:        row.seriesID.String(),
			SeriesPublicId:  row.seriesPublicID,
			SeriesTitle:     row.seriesTitle,
			EpisodeId:       row.episodeID.String(),
			EpisodePublicId: row.episodePublicID,
			EpisodeTitle:    row.episodeTitle,
			CompleteCount:   row.completeCount,
			MemberViewCount: row.memberViewCount,
		})
	}

	res := &publiraadminv1.ListEpisodeReadThroughResponse{
		Episodes:             episodes,
		PeriodStart:          period.Start.Format(time.DateOnly),
		PeriodEnd:            period.End.Format(time.DateOnly),
		TotalCompleteCount:   totals.CompleteCount,
		TotalMemberViewCount: totals.MemberViewCount,
		TimeZone:             timeZone,
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeCountUUID(pagination.Backward, rows[0].completeCount, rows[0].episodeID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeCountUUID(pagination.Forward, last.completeCount, last.episodeID)
		}
	// An empty page means the boundary row left the report: a re-aggregation
	// can move an episode's completions within the same period.
	// Hand back a token to where the client came from, and recover only once:
	// a recovery token that also comes back empty leaves both tokens empty so
	// the client falls back to the first page instead of bouncing.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeCountUUIDRecovery(pagination.Backward, keys.Count, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeCountUUIDRecovery(pagination.Forward, keys.Count, keys.ID)
	}

	return res, nil
}
