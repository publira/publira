package adminapi

import (
	"context"
	"database/sql"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const (
	defaultReaderWaitFreeStateListLimit = int32(20)
	maxReaderWaitFreeStateListLimit     = int32(100)
)

// readerWaitFreeStateRow is the shape both directions of the list read in.
type readerWaitFreeStateRow = dbmodels.ListReaderWaitFreeStatesDescRow

func (s *adminServer) readerWaitFreeStatePage(
	ctx context.Context,
	tenantID, readerID uuid.UUID,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]readerWaitFreeStateRow, error) {
	params := dbmodels.ListReaderWaitFreeStatesDescParams{
		TenantID:              tenantID,
		UserID:                readerID,
		CursorNextAvailableAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:       keys.Inclusive,
		CursorSeriesID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:                 limit,
	}
	if direction != pagination.Backward {
		return s.queriesFor(ctx).ListReaderWaitFreeStatesDesc(ctx, params)
	}
	rows, err := s.queriesFor(ctx).ListReaderWaitFreeStatesAsc(ctx, dbmodels.ListReaderWaitFreeStatesAscParams(params))
	if err != nil {
		return nil, err
	}
	mapped := make([]readerWaitFreeStateRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, readerWaitFreeStateRow(row))
	}
	return mapped, nil
}

// readerWaitFreeStates projects one page, with the tickets that are still open
// on each of its series.
func (s *adminServer) readerWaitFreeStates(
	ctx context.Context,
	tenantID, readerID uuid.UUID,
	rows []readerWaitFreeStateRow,
) ([]*publiraadminv1.ReaderWaitFreeState, error) {
	if len(rows) == 0 {
		return nil, nil
	}
	seriesIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		seriesIDs = append(seriesIDs, row.SeriesID)
	}
	tickets, err := s.queriesFor(ctx).ListReaderOpenWaitFreeTicketsBySeriesIDs(ctx, dbmodels.ListReaderOpenWaitFreeTicketsBySeriesIDsParams{
		TenantID:  tenantID,
		UserID:    readerID,
		SeriesIds: seriesIDs,
	})
	if err != nil {
		return nil, err
	}
	open := make(map[uuid.UUID][]*publiraadminv1.ReaderWaitFreeTicket, len(rows))
	for _, ticket := range tickets {
		open[ticket.SeriesID] = append(open[ticket.SeriesID], &publiraadminv1.ReaderWaitFreeTicket{
			EpisodeId:       ticket.EpisodeID.String(),
			EpisodePublicId: ticket.EpisodePublicID,
			EpisodeTitle:    ticket.EpisodeTitle,
			ExpiresAt:       formatOptionalTime(ticket.ExpiresAt),
		})
	}

	states := make([]*publiraadminv1.ReaderWaitFreeState, 0, len(rows))
	for _, row := range rows {
		state := &publiraadminv1.ReaderWaitFreeState{
			SeriesId:       row.SeriesID.String(),
			SeriesPublicId: row.SeriesPublicID,
			SeriesTitle:    row.SeriesTitle,
			Offered:        row.Offered,
			OpenTickets:    open[row.SeriesID],
		}
		if row.Charging {
			state.NextAvailableAt = apitime.Format(row.NextAvailableAt)
		}
		states = append(states, state)
	}
	return states, nil
}

// ListReaderWaitFreeStates lists where one reader stands with wait-for-free on
// each series they have used a ticket on.
func (s *adminServer) ListReaderWaitFreeStates(
	ctx context.Context,
	req *publiraadminv1.ListReaderWaitFreeStatesRequest,
) (*publiraadminv1.ListReaderWaitFreeStatesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	readerID, err := parseRecordID(req.ReaderId, "reader_id")
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultReaderWaitFreeStateListLimit, maxReaderWaitFreeStateListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := pagination.NewListKey("next_available_at_desc").Value("reader_id", readerID.String())
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}
	if _, err := s.tenantReaderByID(ctx, tenant.ID, readerID); err != nil {
		return nil, err
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.readerWaitFreeStatePage(ctx, tenant.ID, readerID, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's wait-free states", err, "tenant_id", tenant.ID.String(), "user_id", readerID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)
	states, err := s.readerWaitFreeStates(ctx, tenant.ID, readerID, rows)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's open wait-free tickets", err, "tenant_id", tenant.ID.String(), "user_id", readerID.String())
	}

	res := &publiraadminv1.ListReaderWaitFreeStatesResponse{States: states}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].NextAvailableAt, rows[0].SeriesID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.NextAvailableAt, last.SeriesID)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}
