package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/catalogindex"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/episodeimages"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/paymentsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/publishepisodes"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

func parseScheduledAtOrZero(value string) (sql.NullTime, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullTime{}, nil
	}
	t, err := time.Parse(time.RFC3339, trimmed)
	if err != nil {
		return sql.NullTime{}, connect.NewError(connect.CodeInvalidArgument, "scheduled_at must be RFC3339")
	}
	return sql.NullTime{Time: t, Valid: true}, nil
}

// episodeRevalidateTags names the public caches that answer with what an
// episode holds and how it reads — its pages, its place and number in its
// series, its credits, its layout, and how it may be bought: the series detail
// every cached episode read is also tagged with. No series list shows any of
// those, so the lists are left standing. Whether an episode is readable at all,
// and where, changes the lists as well, so a publication, a schedule, and a
// surface drop [publishepisodes.RevalidateTags] instead, and a free window
// [freewindows.RevalidateTags].
func episodeRevalidateTags(tenantID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	return []string{
		fmt.Sprintf("tenant:%s:series:detail", normalizedTenantID),
	}
}

const (
	defaultEpisodePageSize = int32(20)
	maxEpisodePageSize     = int32(100)
	episodeInclusiveKey    = "inclusive"
)

// episodeCursorKeys is a decoded ListEpisodes token, in the shape the keyset
// queries take. Its zero value means the request carried no token.
type episodeCursorKeys struct {
	orderIndex sql.NullInt32
	id         uuid.NullUUID
	inclusive  bool
}

// The ListEpisodes cursor carries the series it lists, then the sort keys of
// the boundary row in query order: order_index, then the id that breaks its
// ties. A recovery token adds the inclusive marker so the boundary row itself
// comes back once. Token rules: proto/README.md.
func encodeEpisodeCursor(direction pagination.Direction, listKey pagination.ListKey, row episodePageRow) string {
	return listKey.Encode(direction, strconv.FormatInt(int64(row.orderIndex), 10), row.id.String())
}

func encodeEpisodeRecoveryToken(direction pagination.Direction, listKey pagination.ListKey, keys episodeCursorKeys) string {
	return listKey.Encode(
		direction,
		strconv.FormatInt(int64(keys.orderIndex.Int32), 10),
		keys.id.UUID.String(),
		episodeInclusiveKey,
	)
}

func decodeEpisodeCursorKeys(cursor pagination.Cursor) (episodeCursorKeys, error) {
	if len(cursor.Keys) != 2 && len(cursor.Keys) != 3 {
		return episodeCursorKeys{}, pagination.ErrInvalidToken
	}
	inclusive := len(cursor.Keys) == 3
	if inclusive && cursor.Keys[2] != episodeInclusiveKey {
		return episodeCursorKeys{}, pagination.ErrInvalidToken
	}

	orderIndex, err := strconv.ParseInt(cursor.Keys[0], 10, 32)
	if err != nil {
		return episodeCursorKeys{}, pagination.ErrInvalidToken
	}
	episodeID, err := uuid.Parse(cursor.Keys[1])
	if err != nil {
		return episodeCursorKeys{}, pagination.ErrInvalidToken
	}

	return episodeCursorKeys{
		orderIndex: sql.NullInt32{Int32: int32(orderIndex), Valid: true},
		id:         uuid.NullUUID{UUID: episodeID, Valid: true},
		inclusive:  inclusive,
	}, nil
}

// episodePageRow is one row of an admin episode page, shared by the ascending
// and descending keyset queries so the handler reads a single shape.
type episodePageRow struct {
	id                 uuid.UUID
	publicID           string
	title              string
	orderIndex         int32
	price              int32
	readingPeriodHours sql.NullInt32
	rentalPrice        sql.NullInt32
	rentalPeriodHours  sql.NullInt32
	previewPageCount   int32
	status             string
	scheduledAt        sql.NullTime
	publishedAt        sql.NullTime
	availability       sql.NullString
}

func (r episodePageRow) toProto() (*publirattypesv1.Episode, error) {
	episode := &publirattypesv1.Episode{
		Id:               r.id.String(),
		PublicId:         r.publicID,
		Title:            r.title,
		OrderIndex:       r.orderIndex,
		Price:            r.price,
		Status:           r.status,
		PreviewPageCount: r.previewPageCount,
	}
	if r.readingPeriodHours.Valid {
		episode.ReadingPeriodHours = r.readingPeriodHours.Int32
	}
	protomapper.SetEpisodeRental(episode, r.rentalPrice, r.rentalPeriodHours)
	if r.scheduledAt.Valid {
		episode.ScheduledAt = apitime.Format(r.scheduledAt.Time)
	}
	if r.publishedAt.Valid {
		episode.PublishedAt = apitime.Format(r.publishedAt.Time)
	}
	if err := setEpisodeAvailability(episode, r.availability); err != nil {
		return nil, err
	}
	return episode, nil
}

// setEpisodeAvailability puts the episode's own availability onto it, which
// every console episode read carries so the lists can mark an episode that is
// not on both surfaces.
func setEpisodeAvailability(episode *publirattypesv1.Episode, stored sql.NullString) error {
	availability, err := protomapper.SurfaceAvailabilityOverrideFromStored(stored)
	if err != nil {
		return err
	}
	episode.Availability = availability
	return nil
}

// episodePurchaseAvailability puts where the episode may be bought, resolved,
// onto it and answers the episode's own override beside it, the pair the
// console's single-episode reads respond with.
func episodePurchaseAvailability(
	episode *publirattypesv1.Episode,
	override sql.NullString,
	resolved string,
) (publirattypesv1.SurfaceAvailability, error) {
	resolvedAvailability, err := protomapper.SurfaceAvailabilityFromStored(resolved)
	if err != nil {
		return publirattypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_UNSPECIFIED, err
	}
	episode.PurchaseAvailability = resolvedAvailability
	return protomapper.SurfaceAvailabilityOverrideFromStored(override)
}

func mapEpisodeAscRows(rows []dbmodels.ListEpisodesBySeriesForTenantAscRow) []episodePageRow {
	mapped := make([]episodePageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, episodePageRow{
			id:                 row.ID,
			publicID:           row.PublicID,
			title:              row.Title,
			orderIndex:         row.OrderIndex,
			price:              row.Price,
			readingPeriodHours: row.ReadingPeriodHours,
			rentalPrice:        row.RentalPrice,
			rentalPeriodHours:  row.RentalPeriodHours,
			previewPageCount:   row.PreviewPageCount,
			status:             row.Status,
			scheduledAt:        row.ScheduledAt,
			publishedAt:        row.PublishedAt,
			availability:       row.Availability,
		})
	}
	return mapped
}

func mapEpisodeDescRows(rows []dbmodels.ListEpisodesBySeriesForTenantDescRow) []episodePageRow {
	mapped := make([]episodePageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, episodePageRow{
			id:                 row.ID,
			publicID:           row.PublicID,
			title:              row.Title,
			orderIndex:         row.OrderIndex,
			price:              row.Price,
			readingPeriodHours: row.ReadingPeriodHours,
			rentalPrice:        row.RentalPrice,
			rentalPeriodHours:  row.RentalPeriodHours,
			previewPageCount:   row.PreviewPageCount,
			status:             row.Status,
			scheduledAt:        row.ScheduledAt,
			publishedAt:        row.PublishedAt,
			availability:       row.Availability,
		})
	}
	return mapped
}

// episodePage runs the keyset query for one page. The list reads oldest order
// index first, so a backward page is scanned by the descending query and put
// back into display order by pagination.Page.
func (s *adminServer) episodePage(
	ctx context.Context,
	tenantID uuid.UUID,
	seriesID uuid.UUID,
	reviewState sql.NullString,
	keys episodeCursorKeys,
	direction pagination.Direction,
	limit int32,
) ([]episodePageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListEpisodesBySeriesForTenantDesc(ctx, dbmodels.ListEpisodesBySeriesForTenantDescParams{
			TenantID:         tenantID,
			SeriesID:         seriesID,
			ReviewState:      reviewState,
			CursorID:         keys.id,
			CursorInclusive:  keys.inclusive,
			CursorOrderIndex: keys.orderIndex,
			Limit:            limit,
		})
		if err != nil {
			return nil, err
		}
		return mapEpisodeDescRows(rows), nil
	}

	rows, err := queries.ListEpisodesBySeriesForTenantAsc(ctx, dbmodels.ListEpisodesBySeriesForTenantAscParams{
		TenantID:         tenantID,
		SeriesID:         seriesID,
		ReviewState:      reviewState,
		CursorID:         keys.id,
		CursorInclusive:  keys.inclusive,
		CursorOrderIndex: keys.orderIndex,
		Limit:            limit,
	})
	if err != nil {
		return nil, err
	}
	return mapEpisodeAscRows(rows), nil
}

func (s *adminServer) ListEpisodes(
	ctx context.Context,
	req *publiraadminv1.ListEpisodesRequest,
) (*publiraadminv1.ListEpisodesResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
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
	reviewState, err := episodeReviewStateFilter(req.ReviewState)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultEpisodePageSize, maxEpisodePageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := pagination.NewListKey("order_index_asc").
		Value("series_id", seriesID.String()).
		Value("review_state", reviewState)
	var keys episodeCursorKeys
	if !cursor.IsZero() {
		inner, keyErr := listKey.Decode(cursor)
		if keyErr != nil {
			return nil, rpcerrors.NewPageTokenError(keyErr)
		}
		keys, err = decodeEpisodeCursorKeys(inner)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.episodePage(ctx, tenant.ID, seriesID, sql.NullString{String: reviewState, Valid: reviewState != ""}, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episodes", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	episodes := make([]*publirattypesv1.Episode, 0, len(rows))
	for _, row := range rows {
		episode, mapErr := row.toProto()
		if mapErr != nil {
			return nil, s.internalError(ctx, "episode holds an availability this build does not know", mapErr, "tenant_id", tenant.ID.String(), "episode_public_id", row.publicID)
		}
		episodes = append(episodes, episode)
	}

	if err := s.fillEpisodeDetails(ctx, tenant.ID, episodes...); err != nil {
		return nil, err
	}
	res := &publiraadminv1.ListEpisodesResponse{Episodes: episodes}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = encodeEpisodeCursor(pagination.Backward, listKey, rows[0])
		}
		if hasNext {
			res.NextToken = encodeEpisodeCursor(pagination.Forward, listKey, rows[len(rows)-1])
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.inclusive:
		res.PreviousToken = encodeEpisodeRecoveryToken(pagination.Backward, listKey, keys)
	case cursor.Direction == pagination.Backward && !keys.inclusive:
		res.NextToken = encodeEpisodeRecoveryToken(pagination.Forward, listKey, keys)
	}

	return res, nil
}

func (s *adminServer) GetEpisode(
	ctx context.Context,
	req *publiraadminv1.GetEpisodeRequest,
) (*publiraadminv1.GetEpisodeResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.SeriesPublicId) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "series_public_id is required")
	}
	if strings.TrimSpace(req.PublicId) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "public_id is required")
	}

	row, err := s.queriesFor(ctx).GetEpisodeByPublicIDForTenantAndSeries(ctx, dbmodels.GetEpisodeByPublicIDForTenantAndSeriesParams{
		TenantID:   tenant.ID,
		PublicID:   req.SeriesPublicId,
		PublicID_2: req.PublicId,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode", err, "tenant_id", tenant.ID.String())
	}

	episode := protomapper.EpisodeFromGetEpisodeByPublicIDForTenantAndSeriesRow(row)
	readingDirection, spreadStartIndex, err := episodeReadingLayout(episode, protomapper.StoredReadingLayout{
		ReadingDirection:       row.ReadingDirection,
		SpreadStartIndex:       row.SpreadStartIndex,
		SeriesReadingDirection: row.SeriesReadingDirection,
		SeriesSpreadStartIndex: row.SeriesSpreadStartIndex,
	})
	if err != nil {
		return nil, s.internalError(ctx, "episode layout holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", row.PublicID)
	}
	if err := setEpisodeAvailability(episode, row.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", row.PublicID)
	}
	purchaseAvailability, err := episodePurchaseAvailability(episode, row.PurchaseAvailability, row.ResolvedPurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", row.PublicID)
	}

	translations, err := s.episodeTranslations(ctx, tenant.ID, row.ID)
	if err != nil {
		return nil, err
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, episode); err != nil {
		return nil, err
	}
	return &publiraadminv1.GetEpisodeResponse{
		Episode:              episode,
		ReadingDirection:     readingDirection,
		SpreadStartIndex:     spreadStartIndex,
		PurchaseAvailability: purchaseAvailability,
		Translations:         translations,
	}, nil
}

// episodeReadingLayout puts the resolved layout onto the episode and answers
// the episode's own overrides beside it, the pair every admin episode read
// that carries a layout responds with.
func episodeReadingLayout(
	episode *publirattypesv1.Episode,
	stored protomapper.StoredReadingLayout,
) (publirattypesv1.ReadingDirection, *int32, error) {
	if err := protomapper.SetResolvedReadingLayout(episode, stored); err != nil {
		return publirattypesv1.ReadingDirection_READING_DIRECTION_UNSPECIFIED, nil, err
	}
	readingDirection, err := protomapper.ReadingDirectionOverrideFromStored(stored.ReadingDirection)
	if err != nil {
		return publirattypesv1.ReadingDirection_READING_DIRECTION_UNSPECIFIED, nil, err
	}
	return readingDirection, protomapper.SpreadStartIndexOverrideFromStored(stored.SpreadStartIndex), nil
}

func listEpisodeIDs(rows []dbmodels.ListEpisodesBySeriesForTenantRow) []uuid.UUID {
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	return ids
}

// maxReorderEpisodes bounds the episodes one ReorderEpisodes call names. The
// call names every episode of its series, so a series longer than this cannot
// be reordered at all: the bound sits well above maxBulkEpisodeCreditEpisodes,
// whose callers can split a range, and both lists at this length still fit in
// rpcmiddleware.DefaultReadMaxBytes.
const maxReorderEpisodes = 10000

// episodeOrderArg is the order a reorder asks for and the order it was
// composed against.
type episodeOrderArg struct {
	desired  []uuid.UUID
	expected []uuid.UUID
}

func parseEpisodeOrderArg(msg *publiraadminv1.ReorderEpisodesRequest) (episodeOrderArg, error) {
	for _, list := range []struct {
		field string
		ids   []string
	}{
		{field: "episode_ids", ids: msg.EpisodeIds},
		{field: "expected_episode_ids", ids: msg.ExpectedEpisodeIds},
	} {
		if len(list.ids) > maxReorderEpisodes {
			return episodeOrderArg{}, rpcerrors.NewFieldViolationError(
				connect.CodeInvalidArgument,
				fmt.Errorf("%s must name at most %d episodes", list.field, maxReorderEpisodes),
				list.field,
			)
		}
	}
	desired, err := recordIDsArg(msg.EpisodeIds, "episode_ids", "episode")
	if err != nil {
		return episodeOrderArg{}, err
	}
	expected, err := recordIDsArg(msg.ExpectedEpisodeIds, "expected_episode_ids", "episode")
	if err != nil {
		return episodeOrderArg{}, err
	}
	if !samePublicIDSet(uuidStrings(desired), uuidStrings(expected)) {
		return episodeOrderArg{}, connect.NewError(connect.CodeInvalidArgument, "episode_ids must be a permutation of expected_episode_ids")
	}
	return episodeOrderArg{desired: desired, expected: expected}, nil
}

// resolve reads the order against the series' current rows: whether it was
// composed against them, and the desired order.
func (arg episodeOrderArg) resolve(rows []dbmodels.ListEpisodesBySeriesForTenantRow) ([]uuid.UUID, bool) {
	return arg.desired, slices.Equal(listEpisodeIDs(rows), arg.expected)
}

func uuidStrings(ids []uuid.UUID) []string {
	values := make([]string, 0, len(ids))
	for _, id := range ids {
		values = append(values, id.String())
	}
	return values
}

func (s *adminServer) ReorderEpisodes(
	ctx context.Context,
	req *publiraadminv1.ReorderEpisodesRequest,
) (*publiraadminv1.ReorderEpisodesResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	order, err := parseEpisodeOrderArg(req)
	if err != nil {
		return nil, err
	}
	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin reorder episodes transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	series, err := q.LockSeriesByIDForTenant(ctx, dbmodels.LockSeriesByIDForTenantParams{
		TenantID: tenant.ID,
		ID:       seriesID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to lock series for reorder episodes", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}

	// Read after the lock so READ COMMITTED sees rows committed while this
	// transaction waited. Matching expected_episode_ids is what says the
	// client's merge is still based on the current series order.
	rows, err := q.ListEpisodesBySeriesForTenant(ctx, dbmodels.ListEpisodesBySeriesForTenantParams{
		TenantID: tenant.ID,
		SeriesID: seriesID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episodes for reorder", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	desired, current := order.resolve(rows)
	if !current {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "episode order has changed")
	}

	if err := q.ReorderEpisodesForTenantAndSeries(ctx, dbmodels.ReorderEpisodesForTenantAndSeriesParams{
		EpisodeIds: desired,
		TenantID:   tenant.ID,
		SeriesID:   seriesID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to update the episodes' order_index", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}

	updatedRows, err := q.ListEpisodesBySeriesForTenant(ctx, dbmodels.ListEpisodesBySeriesForTenantParams{
		TenantID: tenant.ID,
		SeriesID: seriesID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episodes after reorder", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	// The series page lists the episodes in this order and numbers them by it.
	owed, err := s.reval.Record(ctx, q, tenant.ID, episodeRevalidateTags(tenant.ID.String()))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the reordered episodes", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	// The order is what numbers the episodes for readers, so who changed it is
	// recorded with it.
	if err := s.writeReorderAudit(rpcmiddleware.WithTenantQueries(ctx, q), tenant.ID, "episodes_reordered", "series", series.PublicID, uuidStrings(desired), uuidStrings(order.expected)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit reorder episodes", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	s.reval.Send(ctx, owed)

	episodes := make([]*publirattypesv1.Episode, 0, len(updatedRows))
	for _, row := range updatedRows {
		episode := protomapper.EpisodeFromListEpisodesBySeriesForTenantRow(row)
		if err := setEpisodeAvailability(episode, row.Availability); err != nil {
			return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", row.PublicID)
		}
		episodes = append(episodes, episode)
	}

	if err := s.fillEpisodeDetails(ctx, tenant.ID, episodes...); err != nil {
		return nil, err
	}
	return &publiraadminv1.ReorderEpisodesResponse{Episodes: episodes}, nil
}

// episodeRental validates the rental a request states beside the permanent
// copy's price and answers the two columns to store. Both zero is an episode
// that is not rented. Otherwise both have to be positive, and the rental
// cheaper than the permanent copy, which also keeps a free episode from being
// rented: a rental is the cheaper way to read an episode that has a price.
func episodeRental(price, rentalPrice, rentalPeriodHours int32) (sql.NullInt32, sql.NullInt32, error) {
	if rentalPrice == 0 && rentalPeriodHours == 0 {
		return sql.NullInt32{}, sql.NullInt32{}, nil
	}
	if rentalPrice <= 0 {
		return sql.NullInt32{}, sql.NullInt32{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("rental_price must be greater than 0 when the episode is rented"), "rental_price")
	}
	if rentalPeriodHours <= 0 {
		return sql.NullInt32{}, sql.NullInt32{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("rental_period_hours must be greater than 0 when the episode is rented"), "rental_period_hours")
	}
	if rentalPrice >= price {
		return sql.NullInt32{}, sql.NullInt32{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("rental_price must be less than price"), "rental_price")
	}
	return sql.NullInt32{Int32: rentalPrice, Valid: true}, sql.NullInt32{Int32: rentalPeriodHours, Valid: true}, nil
}

func (s *adminServer) CreateEpisode(
	ctx context.Context,
	req *publiraadminv1.CreateEpisodeRequest,
) (*publiraadminv1.CreateEpisodeResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	title, err := normalizeCatalogLine(req.Title, "title")
	if err != nil {
		return nil, err
	}
	translationLocale, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if req.OrderIndex < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "order_index must be greater than or equal to 0")
	}
	if req.Price < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "price must be greater than or equal to 0")
	}
	if req.ReadingPeriodHours < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "reading_period_hours must be greater than or equal to 0")
	}
	rentalPrice, rentalPeriodHours, err := episodeRental(req.Price, req.RentalPrice, req.RentalPeriodHours)
	if err != nil {
		return nil, err
	}
	if req.PreviewPageCount < 0 {
		return nil, errNegativePreviewPageCount()
	}
	scheduledAt, err := parseScheduledAtOrZero(req.ScheduledAt)
	if err != nil {
		return nil, err
	}
	scheduledAt.Time = scheduledAt.Time.UTC()
	availability, err := protomapper.SurfaceAvailabilityOverrideToStored(req.Availability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "availability")
	}
	purchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideToStored(req.PurchaseAvailability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "purchase_availability")
	}

	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create episode transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	txCtx := rpcmiddleware.WithTenantQueries(ctx, q)
	if _, err := q.LockSeriesByIDForTenant(ctx, dbmodels.LockSeriesByIDForTenantParams{
		TenantID: tenant.ID,
		ID:       seriesID,
	}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to lock series for create episode", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	// While the tenant requires review, a time saves the episode in review
	// rather than scheduling it on its own.
	reviewing := false
	if scheduledAt.Valid {
		reviewing, err = s.episodeReviewRequired(txCtx, tenant.ID)
		if err != nil {
			return nil, err
		}
	}

	// An unset order_index means "append". Resolving it here keeps the client
	// from having to read every page of ListEpisodes to find the end. The MAX
	// is a separate statement from the lock so READ COMMITTED sees rows
	// committed while this transaction waited.
	orderIndex := req.OrderIndex
	if orderIndex == 0 {
		maxOrderIndex, maxErr := q.GetMaxEpisodeOrderIndexBySeriesForTenant(ctx, dbmodels.GetMaxEpisodeOrderIndexBySeriesForTenantParams{
			TenantID: tenant.ID,
			SeriesID: seriesID,
		})
		if maxErr != nil {
			return nil, s.internalDBError(ctx, "failed to resolve episode order_index", maxErr, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
		}
		if maxOrderIndex == math.MaxInt32 {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "episode order_index limit reached")
		}
		orderIndex = maxOrderIndex + 1
	} else {
		// No constraint keeps two episodes of a series off one position, so a
		// position already held is refused here. Every write of order_index
		// holds the series lock taken above, so none lands between this check
		// and the insert.
		taken, takenErr := q.EpisodeOrderIndexTakenForTenantAndSeries(ctx, dbmodels.EpisodeOrderIndexTakenForTenantAndSeriesParams{
			TenantID:   tenant.ID,
			SeriesID:   seriesID,
			OrderIndex: orderIndex,
		})
		if takenErr != nil {
			return nil, s.internalDBError(ctx, "failed to check episode order_index", takenErr, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
		}
		if taken {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeAlreadyExists, errors.New("another episode of the series already holds this order_index"), "order_index")
		}
	}
	episodeID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate an episode ID", err, "tenant_id", tenant.ID.String())
	}
	base, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.Episode, error) {
		return q.CreateEpisodeBase(ctx, dbmodels.CreateEpisodeBaseParams{
			ID:                   episodeID,
			OrderIndex:           orderIndex,
			PublicID:             publicID,
			SeriesID:             seriesID,
			TenantID:             tenant.ID,
			Availability:         availability,
			PurchaseAvailability: purchaseAvailability,
		})
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create episode", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	if err := s.upsertEpisodeTranslation(txCtx, tenant.ID, base.ID, translationLocale, title); err != nil {
		return nil, err
	}
	// A time schedules the episode even when it has already passed: a new
	// episode has no pages, and none is published before its first page is
	// there, so the scheduled publication job publishes it then.
	status := "draft"
	if scheduledAt.Valid {
		status = "scheduled"
	}
	if err := s.checkPriceCurrency(ctx, q, tenant.ID, req.Price, req.Currency); err != nil {
		return nil, err
	}
	listing, err := q.UpsertEpisodeListing(ctx, dbmodels.UpsertEpisodeListingParams{
		EpisodeID:          base.ID,
		Price:              req.Price,
		PublishedAt:        sql.NullTime{},
		ReadingPeriodHours: sql.NullInt32{Int32: req.ReadingPeriodHours, Valid: req.ReadingPeriodHours > 0},
		RentalPrice:        rentalPrice,
		RentalPeriodHours:  rentalPeriodHours,
		PreviewPageCount:   req.PreviewPageCount,
		ScheduledAt:        scheduledAt,
		Status:             status,
		TenantID:           tenant.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to upsert episode listing", err, "tenant_id", tenant.ID.String(), "episode_id", base.ID.String())
	}
	if reviewing {
		if err := s.openEpisodeReview(txCtx, tenant.ID, dbmodels.LockEpisodeListingForReviewRow{EpisodeID: base.ID, EpisodePublicID: base.PublicID}); err != nil {
			return nil, err
		}
	}
	// The episode is credited to the team the series carries at this moment,
	// in the same transaction that creates it, so an episode never exists
	// without credits. Editing the series afterwards changes what the next
	// episode is created with and leaves this one as it shipped.
	err = q.BakeSeriesCreatorsOntoEpisode(ctx, dbmodels.BakeSeriesCreatorsOntoEpisodeParams{
		TenantID:  tenant.ID,
		SeriesID:  seriesID,
		EpisodeID: base.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to bake series credits onto episode", err, "tenant_id", tenant.ID.String(), "episode_id", base.ID.String())
	}
	resolvedPurchaseAvailability, err := q.GetResolvedEpisodePurchaseAvailability(ctx, dbmodels.GetResolvedEpisodePurchaseAvailabilityParams{
		TenantID:  tenant.ID,
		EpisodeID: base.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to resolve created episode purchase availability", err, "tenant_id", tenant.ID.String(), "episode_id", base.ID.String())
	}
	if sessionCtx, ok := rpcmiddleware.SessionContextFromContext(ctx); ok {
		if err := s.writeChangeAudit(ctx, q, auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "episode_created",
			TargetType:  "episode",
			TargetID:    base.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			ClientIP:    clientip.FromContext(ctx),
		}); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create episode", err, "tenant_id", tenant.ID.String(), "episode_id", base.ID.String())
	}
	episode := &publirattypesv1.Episode{Id: base.ID.String(), PublicId: base.PublicID, Title: title, OrderIndex: base.OrderIndex, Price: listing.Price, Status: listing.Status, PreviewPageCount: listing.PreviewPageCount}
	if listing.ReadingPeriodHours.Valid {
		episode.ReadingPeriodHours = listing.ReadingPeriodHours.Int32
	}
	protomapper.SetEpisodeRental(episode, listing.RentalPrice, listing.RentalPeriodHours)
	if listing.ScheduledAt.Valid {
		episode.ScheduledAt = apitime.Format(listing.ScheduledAt.Time)
	}
	if listing.PublishedAt.Valid {
		episode.PublishedAt = apitime.Format(listing.PublishedAt.Time)
	}
	if err := setEpisodeAvailability(episode, base.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", base.PublicID)
	}
	savedPurchaseAvailability, err := episodePurchaseAvailability(episode, base.PurchaseAvailability, resolvedPurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", base.PublicID)
	}
	translations, err := s.episodeTranslations(ctx, tenant.ID, base.ID)
	if err != nil {
		return nil, err
	}
	if err := s.fillEpisodeReviews(ctx, tenant.ID, episode); err != nil {
		return nil, err
	}
	return &publiraadminv1.CreateEpisodeResponse{Episode: episode, PurchaseAvailability: savedPurchaseAvailability, Translations: translations}, nil
}

// recordEpisodePublication writes down, in the transaction that publishes the
// episode, what the scheduled publication job would have written in its own:
// the announcement the episode owes while its series is not public, the sync
// of the series' search document, the notice to the episode's followers,
// which the worker writes because this connection cannot see them, and the
// episode.published event the tenant's webhooks are owed. The drop of
// the caches that list the episode and its series is the caller's to record
// with the rest of its write.
func recordEpisodePublication(txCtx context.Context, q Querier, tenantID, seriesID, episodeID uuid.UUID) error {
	if err := q.OweEpisodeAnnouncementWhileSeriesHidden(txCtx, dbmodels.OweEpisodeAnnouncementWhileSeriesHiddenParams{
		TenantID:  tenantID,
		EpisodeID: episodeID,
	}); err != nil {
		return fmt.Errorf("record the announcement the episode owes: %w", err)
	}
	if _, err := outboxevent.Queue(txCtx, q, outboxevent.Event{
		Type:     outbox.EventTypeEpisodePublishedNotification,
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Payload: outbox.EpisodePublishedNotificationPayload{
			TenantID:  tenantID.String(),
			EpisodeID: episodeID.String(),
		},
		IdempotencyKey: outbox.EpisodePublishedIdempotencyKey(episodeID),
	}); err != nil {
		return fmt.Errorf("queue episode published notification: %w", err)
	}
	if err := catalogindex.Queue(txCtx, q, tenantID, catalogindex.SeriesRef(seriesID)); err != nil {
		return fmt.Errorf("queue catalog index sync: %w", err)
	}
	if err := tenantwebhooks.QueueEpisodePublished(txCtx, q, tenantID, episodeID); err != nil {
		return fmt.Errorf("queue the episode.published webhook: %w", err)
	}
	return nil
}

func (s *adminServer) UploadEpisodeImages(
	ctx context.Context,
	req *publiraadminv1.UploadEpisodeImagesRequest,
) (*publiraadminv1.UploadEpisodeImagesResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	requestEpisodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	seriesID, err := recordIDArg(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}
	items, episodeID, err := episodeimages.Service{Queries: s.queriesFor(ctx), Storage: s.storage, Processor: s.pageProcessor}.Upload(ctx, episodeimages.UploadRequest{
		Tenant:          tenant,
		SeriesID:        seriesID,
		EpisodeID:       requestEpisodeID,
		Images:          req.Images,
		ArchiveData:     req.ArchiveData,
		ArchiveFilename: req.ArchiveFilename,
		ArchiveType:     req.ArchiveContentType,
		// Each page's rows commit with the entry saying who stored the page.
		// The new pages are no longer what was approved, so the first page's
		// transaction also takes the approval back, holding the listing while
		// it reads whether the episode is published: the scheduled publication
		// job must not find the episode approved with pages nobody reviewed,
		// and an upload that stores no page leaves the approval standing.
		WritePage: func(ctx context.Context, page episodeimages.PageTarget, insert func(context.Context, episodeimages.PageWriter) error) error {
			return s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
				q := s.queriesFor(txCtx)
				// Another upload to the episode may have added pages since this
				// one was checked. The episode is locked before its listing, the
				// order every other write to its pages and credits takes them in.
				if _, err := q.LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: page.EpisodeID}); err != nil {
					if errors.Is(err, sql.ErrNoRows) {
						return nil, connect.NewError(connect.CodeNotFound, "episode not found")
					}
					return nil, s.internalDBError(ctx, "failed to lock episode for page upload", err, "tenant_id", tenant.ID.String(), "episode_id", page.EpisodeID.String())
				}
				if err := episodeimages.CheckRoom(txCtx, q, tenant.ID, page.EpisodeID, 1); err != nil {
					return nil, err
				}
				if page.First {
					if err := s.reopenEpisodeReview(txCtx, tenant.ID, page.EpisodeID); err != nil {
						return nil, err
					}
				}
				if err := insert(txCtx, q); err != nil {
					return nil, err
				}
				sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
				if !ok {
					return nil, nil
				}
				return nil, s.writeChangeAudit(txCtx, q, auditlog.TenantEntry{
					TenantID:    tenant.ID,
					ActorUserID: sessionCtx.User.ID,
					ActorRole:   sessionCtx.Role,
					Action:      "episode_image_uploaded",
					TargetType:  "episode",
					TargetID:    page.EpisodePublicID,
					Outcome:     auditlog.OutcomeSuccess,
					ClientIP:    clientip.FromContext(txCtx),
				})
			})
		},
	})
	// The pages are stored one by one, each in a transaction of its own, so no
	// transaction covers the upload for the drop to ride: it is recorded once the
	// upload is over, and a record that fails then has nothing left to undo. An
	// upload that failed part way still stored the pages before the failure,
	// which Upload says by naming the episode beside the error.
	if episodeID != uuid.Nil {
		owed, recordErr := s.recordRevalidation(ctx, tenant.ID, episodeRevalidateTags(tenant.ID.String()))
		if recordErr != nil {
			s.logger.WarnContext(ctx, "failed to record the cache invalidation for uploaded episode images",
				"tenant_id", tenant.ID.String(),
				"episode_id", episodeID.String(),
				"error", recordErr,
			)
		}
		s.reval.Send(ctx, owed)
	}
	if err != nil {
		return nil, s.episodeImageError(ctx, "failed to upload episode images", err, "tenant_id", tenant.ID.String(), "episode_id", requestEpisodeID.String())
	}
	if err := s.attachAdminMediaToken(ctx, tenant.ID, episodeID, items); err != nil {
		return nil, err
	}

	return &publiraadminv1.UploadEpisodeImagesResponse{Images: items}, nil
}

// episodeImageError passes on a failure episodeimages answered with a code of
// its own, and answers any other through internalError.
func (s *adminServer) episodeImageError(ctx context.Context, msg string, err error, keyvals ...any) error {
	if _, ok := errors.AsType[*connect.Error](err); ok {
		return err
	}
	return s.internalError(ctx, msg, err, keyvals...)
}

func (s *adminServer) ListEpisodeImages(
	ctx context.Context,
	req *publiraadminv1.ListEpisodeImagesRequest,
) (*publiraadminv1.ListEpisodeImagesResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for list episode images", err, "tenant_id", tenant.ID.String())
	}
	rows, err := s.queriesFor(ctx).ListEpisodeImagesByEpisodeID(ctx, dbmodels.ListEpisodeImagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode images", err, "tenant_id", tenant.ID.String())
	}

	images := make([]*publirattypesv1.EpisodeImage, 0, len(rows))
	for _, row := range rows {
		images = append(images, protomapper.EpisodeImageFromEpisodeImage(protomapper.HostRelative, row))
	}
	if err := s.attachAdminMediaToken(ctx, tenant.ID, episode.ID, images); err != nil {
		return nil, err
	}

	return &publiraadminv1.ListEpisodeImagesResponse{Images: images}, nil
}

func (s *adminServer) ReorderEpisodeImages(
	ctx context.Context,
	req *publiraadminv1.ReorderEpisodeImagesRequest,
) (*publiraadminv1.ReorderEpisodeImagesResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	imageIDs, err := recordIDsArg(req.ImageIds, "image_ids", "image")
	if err != nil {
		return nil, err
	}

	// The viewer shows the pages in this order, so the new order and the drop
	// of the pages the site holds commit together.
	var episode dbmodels.LockEpisodeByIDForTenantRow
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		// Two reorders of one episode would otherwise write the same pages in
		// different orders, and leave a mix of both or deadlock.
		episode, err = q.LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to lock episode for reorder images", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		// Read after the lock so READ COMMITTED sees the pages committed while
		// this transaction waited.
		rows, err := q.ListEpisodeImagesByEpisodeID(txCtx, dbmodels.ListEpisodeImagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list episode images for reorder", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if len(rows) != len(imageIDs) {
			return nil, connect.NewError(connect.CodeInvalidArgument, "image_ids must include all images in the episode")
		}
		pages := make(map[uuid.UUID]struct{}, len(rows))
		for _, row := range rows {
			pages[row.ID] = struct{}{}
		}
		for _, imageID := range imageIDs {
			if _, ok := pages[imageID]; !ok {
				return nil, connect.NewError(connect.CodeInvalidArgument, "image_ids contains unknown image")
			}
		}

		for index, imageID := range imageIDs {
			moved, err := q.UpdateEpisodeImageDisplayOrderByIDForEpisode(txCtx, dbmodels.UpdateEpisodeImageDisplayOrderByIDForEpisodeParams{
				TenantID:     tenant.ID,
				ID:           imageID,
				EpisodeID:    episode.ID,
				DisplayOrder: int32(index + 1),
			})
			if err != nil {
				return nil, s.internalDBError(ctx, "failed to update episode image order", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
			}
			if moved == 0 {
				return nil, connect.NewError(connect.CodeFailedPrecondition, "episode images have changed")
			}
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	updatedRows, err := s.queriesFor(ctx).ListEpisodeImagesByEpisodeID(ctx, dbmodels.ListEpisodeImagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode images after reorder", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	images := make([]*publirattypesv1.EpisodeImage, 0, len(updatedRows))
	for _, row := range updatedRows {
		images = append(images, protomapper.EpisodeImageFromEpisodeImage(protomapper.HostRelative, row))
	}
	if err := s.attachAdminMediaToken(ctx, tenant.ID, episode.ID, images); err != nil {
		return nil, err
	}

	return &publiraadminv1.ReorderEpisodeImagesResponse{Images: images}, nil
}

func (s *adminServer) DeleteEpisodeImage(
	ctx context.Context,
	req *publiraadminv1.DeleteEpisodeImageRequest,
) (*publiraadminv1.DeleteEpisodeImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	imageID, err := parseRecordID(req.ImageId, "image_id")
	if err != nil {
		return nil, err
	}
	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for delete image", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}

	// The viewer shows the pages that are left, so the delete and the drop of
	// the pages the site holds commit together.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		// Taken before the delete for the reason ReplaceEpisodeImage takes it.
		if _, err := s.queriesFor(txCtx).LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episode.ID}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to lock episode for delete image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if _, err := s.queriesFor(txCtx).DeleteEpisodeImageByIDForEpisode(txCtx, dbmodels.DeleteEpisodeImageByIDForEpisodeParams{
			TenantID:  tenant.ID,
			ID:        imageID,
			EpisodeID: episode.ID,
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode image not found")
			}
			return nil, s.internalDBError(ctx, "failed to delete episode image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	images, err := s.episodeImages(ctx, tenant.ID, episode.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.DeleteEpisodeImageResponse{Images: images}, nil
}

func (s *adminServer) ReplaceEpisodeImage(
	ctx context.Context,
	req *publiraadminv1.ReplaceEpisodeImageRequest,
) (*publiraadminv1.ReplaceEpisodeImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	imageID, err := parseRecordID(req.ImageId, "image_id")
	if err != nil {
		return nil, err
	}
	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for replace image", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	// Looked up before anything is stored, so a page that is not the episode's
	// costs no upload. The delete below is what decides it.
	current, err := s.queriesFor(ctx).GetEpisodeImageByIDForTenant(ctx, dbmodels.GetEpisodeImageByIDForTenantParams{ID: imageID, TenantID: tenant.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode image not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode image for replace", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
	}
	if current.EpisodeID != episode.ID {
		return nil, connect.NewError(connect.CodeNotFound, "episode image not found")
	}

	staged, err := episodeimages.Service{Storage: s.storage, Processor: s.pageProcessor}.Stage(ctx, tenant, episode.PublicID, req.ContentType, req.Data)
	if err != nil {
		return nil, s.episodeImageError(ctx, "failed to stage the replacing episode image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
	}
	// The old page goes and the new one takes its place in one transaction, so
	// the body never shows both or neither, and the drop of the pages the site
	// holds commits with them.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		// Taken before the delete, so a reorder that waited for the episode
		// lists the pages this leaves rather than finding one gone under its
		// update.
		if _, err := q.LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episode.ID}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to lock episode for replace image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		displayOrder, err := q.DeleteEpisodeImageByIDForEpisode(txCtx, dbmodels.DeleteEpisodeImageByIDForEpisodeParams{
			TenantID:  tenant.ID,
			ID:        imageID,
			EpisodeID: episode.ID,
		})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode image not found")
			}
			return nil, s.internalDBError(ctx, "failed to delete the replaced episode image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
		}
		if err := staged.Insert(txCtx, q, tenant.ID, episode.ID, displayOrder); err != nil {
			return nil, s.internalDBError(ctx, "failed to insert the replacing episode image", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String(), "image_id", imageID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	images, err := s.episodeImages(ctx, tenant.ID, episode.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.ReplaceEpisodeImageResponse{Images: images}, nil
}

// episodeImages answers the episode's pages in reading order, as
// ListEpisodeImages does.
func (s *adminServer) episodeImages(ctx context.Context, tenantID, episodeID uuid.UUID) ([]*publirattypesv1.EpisodeImage, error) {
	rows, err := s.queriesFor(ctx).ListEpisodeImagesByEpisodeID(ctx, dbmodels.ListEpisodeImagesByEpisodeIDParams{TenantID: tenantID, EpisodeID: episodeID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode images", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	images := make([]*publirattypesv1.EpisodeImage, 0, len(rows))
	for _, row := range rows {
		images = append(images, protomapper.EpisodeImageFromEpisodeImage(protomapper.HostRelative, row))
	}
	if err := s.attachAdminMediaToken(ctx, tenantID, episodeID, images); err != nil {
		return nil, err
	}
	return images, nil
}

// writeEpisodeUpdated writes the episode_updated audit entry for a write the
// caller's session made, on the querier txCtx carries, so it commits with the
// write.
func (s *adminServer) writeEpisodeAuditAction(txCtx context.Context, tenantID uuid.UUID, episodePublicID, action string) error {
	sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	return s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      action,
		TargetType:  "episode",
		TargetID:    episodePublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	})
}

func (s *adminServer) writeEpisodeUpdated(txCtx context.Context, tenantID uuid.UUID, episodePublicID string) error {
	return s.writeEpisodeAuditAction(txCtx, tenantID, episodePublicID, "episode_updated")
}

// attachAdminMediaToken puts the short-lived credential a browser <img> needs
// onto each image URL. The admin access token cannot travel with that
// request, and without this query token image-server would apply the public
// publish/price rule.
func (s *adminServer) attachAdminMediaToken(
	ctx context.Context,
	tenantID uuid.UUID,
	episodeID uuid.UUID,
	images []*publirattypesv1.EpisodeImage,
) error {
	session, ok := rpcmiddleware.SessionContextFromContext(ctx)
	// A media token names the operator it is issued to, and neither the service
	// principal nor an API key is one. A key's page writes answer the pages as
	// they stand without one, since what a key's system needs from the answer
	// is the pages' ids and order; the service principal has no page write and
	// is refused, even when there is nothing to sign.
	if ok && session.APIKeyID != uuid.Nil {
		return nil
	}
	if ok && session.Unattended() {
		return serviceProcedureDeniedError()
	}
	if len(images) == 0 {
		return nil
	}
	if !ok || s.tokens == nil {
		return connect.NewError(connect.CodeInternal, "internal server error")
	}
	token, _, err := s.tokens.IssueAdminMediaToken(
		session.User.PublicID,
		tenantID.String(),
		episodeID.String(),
		session.User.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to issue episode admin media token",
			"tenant_id", tenantID.String(),
			"episode_id", episodeID.String(),
			"error", err,
		)
		return connect.NewError(connect.CodeInternal, "internal server error")
	}
	for _, image := range images {
		image.ImageUrl = auth.WithMediaTokenQuery(image.ImageUrl, token)
	}
	return nil
}

func (s *adminServer) UpdateEpisodePublishSchedule(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodePublishScheduleRequest,
) (*publiraadminv1.UpdateEpisodePublishScheduleResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	scheduledAt, err := parseScheduledAtOrZero(req.ScheduledAt)
	if err != nil {
		return nil, err
	}
	scheduledAt.Time = scheduledAt.Time.UTC()
	// A time that has already passed publishes the episode now rather than
	// leaving it for the scheduled publication job to reach, unless it has no
	// pages yet: then the time is saved as a schedule, and the job publishes
	// the episode once its first page is there.
	publishNow := scheduledAt.Valid && !scheduledAt.Time.After(time.Now())
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	var ep dbmodels.GetEpisodeByIDForTenantRow
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		reviewing, listing, err := s.scheduleNeedsReview(txCtx, tenant.ID, episodeID, scheduledAt, publishNow)
		if err != nil {
			return nil, err
		}
		published, alreadyPublished := false, false
		var saved dbmodels.UpdateEpisodePublishScheduleByIDForTenantRow
		switch {
		case reviewing:
			// The time is saved as it is, passed or not, and the episode waits
			// for a Tenant admin's approval rather than being published.
			if saved, err = s.saveEpisodePublishSchedule(txCtx, tenant.ID, episodeID, scheduledAt); err != nil {
				return nil, err
			}
			if err := s.openEpisodeReview(txCtx, tenant.ID, listing); err != nil {
				return nil, err
			}
		case publishNow:
			// No row is an episode already published, which a time that has
			// passed leaves as it is.
			published, err = q.PublishEpisodeNowByIDForTenant(txCtx, dbmodels.PublishEpisodeNowByIDForTenantParams{TenantID: tenant.ID, ID: episodeID, ScheduledAt: scheduledAt.Time})
			if errors.Is(err, sql.ErrNoRows) {
				alreadyPublished = true
			} else if err != nil {
				return nil, s.internalDBError(ctx, "failed to publish episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
			}
		default:
			if saved, err = s.saveEpisodePublishSchedule(txCtx, tenant.ID, episodeID, scheduledAt); err != nil {
				return nil, err
			}
			// A draft has no time to review, so a round still waiting on one
			// is withdrawn with it.
			if !scheduledAt.Valid {
				if err := q.WithdrawEpisodeReview(txCtx, dbmodels.WithdrawEpisodeReviewParams{TenantID: tenant.ID, EpisodeID: episodeID}); err != nil {
					return nil, s.internalDBError(ctx, "failed to withdraw the episode review", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
				}
			}
		}
		row, err := q.GetEpisodeByIDForTenant(txCtx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to get episode after schedule update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		ep = row
		auditAction := "episode_updated"
		switch {
		case published:
			auditAction = "episode_published"
			if err := recordEpisodePublication(txCtx, q, tenant.ID, row.SeriesID, episodeID); err != nil {
				return nil, s.internalDBError(ctx, "failed to record the publication of the episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
			}
		case alreadyPublished:
			// A time that has passed leaves a published episode as it is:
			// nothing a reader sees has changed.
			return nil, nil
		default:
			// A schedule saved over a published episode takes it down, which can
			// change its series' latest episode and whether a free one is open.
			if err := catalogindex.Queue(txCtx, q, tenant.ID, catalogindex.SeriesRef(row.SeriesID)); err != nil {
				return nil, s.internalDBError(ctx, "failed to queue the search index sync for the episode's series", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
			}
			if saved.WithdrawsPublication {
				if err := tenantwebhooks.QueueEpisodeUnpublished(txCtx, q, tenant.ID, episodeID, saved.WithdrawnPublishedAt.Time); err != nil {
					return nil, s.internalDBError(ctx, "failed to queue the episode.unpublished webhook", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
				}
			}
			if saved.WithdrawsPublication {
				auditAction = "episode_unpublished"
			} else if reviewing || scheduledAt.Valid {
				auditAction = "episode_scheduled"
			}
		}
		if err := s.writeEpisodeAuditAction(txCtx, tenant.ID, row.PublicID, auditAction); err != nil {
			return nil, err
		}
		return publishepisodes.RevalidateTags(tenant.ID), nil
	}); err != nil {
		return nil, err
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(ep)
	if err := setEpisodeAvailability(mapped, ep.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", ep.PublicID)
	}
	if _, err := episodePurchaseAvailability(mapped, ep.PurchaseAvailability, ep.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", ep.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodePublishScheduleResponse{Episode: mapped}, nil
}

// saveEpisodePublishSchedule saves scheduledAt on an episode without publishing
// it, and answers whether the save took a published episode off the site. The
// listing is locked first, so a publication the job commits while the save
// waits is one the save sees and reports taking back.
func (s *adminServer) saveEpisodePublishSchedule(
	txCtx context.Context,
	tenantID uuid.UUID,
	episodeID uuid.UUID,
	scheduledAt sql.NullTime,
) (dbmodels.UpdateEpisodePublishScheduleByIDForTenantRow, error) {
	var saved dbmodels.UpdateEpisodePublishScheduleByIDForTenantRow
	if err := s.queriesFor(txCtx).LockEpisodeListingForScheduleSave(txCtx, dbmodels.LockEpisodeListingForScheduleSaveParams{TenantID: tenantID, EpisodeID: episodeID}); err != nil {
		return saved, s.internalDBError(txCtx, "failed to lock the episode listing for the schedule save", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	saved, err := s.queriesFor(txCtx).UpdateEpisodePublishScheduleByIDForTenant(txCtx, dbmodels.UpdateEpisodePublishScheduleByIDForTenantParams{TenantID: tenantID, ID: episodeID, ScheduledAt: scheduledAt})
	if errors.Is(err, sql.ErrNoRows) {
		return saved, connect.NewError(connect.CodeNotFound, "episode not found")
	}
	if err != nil {
		return saved, s.internalDBError(txCtx, "failed to update episode publish schedule", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	return saved, nil
}

// scheduleNeedsReview answers whether saving scheduledAt on the episode puts
// it in review rather than scheduling or publishing it, with the listing the
// review is opened on. It does while the tenant requires review and the save
// gives the episode a time, except where the save changes nothing a review
// would look at: a published episode given a time that has passed is left as
// it is, and an approved one saved with the time it was approved at keeps its
// approval.
func (s *adminServer) scheduleNeedsReview(
	txCtx context.Context,
	tenantID uuid.UUID,
	episodeID uuid.UUID,
	scheduledAt sql.NullTime,
	publishNow bool,
) (bool, dbmodels.LockEpisodeListingForReviewRow, error) {
	var listing dbmodels.LockEpisodeListingForReviewRow
	if !scheduledAt.Valid {
		return false, listing, nil
	}
	required, err := s.episodeReviewRequired(txCtx, tenantID)
	if err != nil || !required {
		return false, listing, err
	}
	listing, err = s.lockEpisodeListingForReview(txCtx, tenantID, episodeID)
	if err != nil {
		return false, listing, err
	}
	switch {
	case listing.Status == "published" && publishNow:
		return false, listing, nil
	case listing.Status == "scheduled" &&
		listing.ReviewState.String == episodeReviewApproved &&
		listing.ScheduledAt.Valid &&
		listing.ScheduledAt.Time.Equal(scheduledAt.Time):
		return false, listing, nil
	}
	return true, listing, nil
}

func (s *adminServer) UpdateEpisodeTitle(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodeTitleRequest,
) (*publiraadminv1.UpdateEpisodeTitleResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	title, err := normalizeCatalogLine(req.Title, "title")
	if err != nil {
		return nil, err
	}
	translationLocale, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	// The series page lists its episodes by title, and the viewer heads the body
	// with it. No series list shows it and neither does the search document, so
	// the lists stay cached and no sync is queued.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		// The episode is looked up first, because a translation of an episode
		// that does not exist is a foreign key violation rather than a not_found.
		locked, err := s.queriesFor(txCtx).LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to find episode for title update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := s.upsertEpisodeTranslation(txCtx, tenant.ID, episodeID, translationLocale, title); err != nil {
			return nil, err
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, locked.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}
	updated, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get episode after title update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(updated)
	if err := setEpisodeAvailability(mapped, updated.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if _, err := episodePurchaseAvailability(mapped, updated.PurchaseAvailability, updated.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	translations, err := s.episodeTranslations(ctx, tenant.ID, episodeID)
	if err != nil {
		return nil, err
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodeTitleResponse{Episode: mapped, Translations: translations}, nil
}

func (s *adminServer) UpdateEpisodePricing(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodePricingRequest,
) (*publiraadminv1.UpdateEpisodePricingResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	if req.Price < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "price must be greater than or equal to 0")
	}
	if req.ReadingPeriodHours < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "reading_period_hours must be greater than or equal to 0")
	}
	rentalPrice, rentalPeriodHours, err := episodeRental(req.Price, req.RentalPrice, req.RentalPeriodHours)
	if err != nil {
		return nil, err
	}
	previewPageCount := sql.NullInt32{}
	if req.PreviewPageCount != nil {
		if *req.PreviewPageCount < 0 {
			return nil, errNegativePreviewPageCount()
		}
		previewPageCount = sql.NullInt32{Int32: *req.PreviewPageCount, Valid: true}
	}

	// Purchases, and the checkouts and store purchase intents already started,
	// carry the terms they were made on, so only the listing is written. The
	// store products follow from the listings' prices and need nothing here.
	var updated dbmodels.GetEpisodeByIDForTenantRow
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		if err := s.checkPriceCurrency(txCtx, q, tenant.ID, req.Price, req.Currency); err != nil {
			return nil, err
		}
		rows, err := q.UpdateEpisodePricingByIDForTenant(txCtx, dbmodels.UpdateEpisodePricingByIDForTenantParams{
			TenantID:           tenant.ID,
			EpisodeID:          episodeID,
			Price:              req.Price,
			ReadingPeriodHours: sql.NullInt32{Int32: req.ReadingPeriodHours, Valid: req.ReadingPeriodHours > 0},
			RentalPrice:        rentalPrice,
			RentalPeriodHours:  rentalPeriodHours,
			PreviewPageCount:   previewPageCount,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update episode pricing", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if rows == 0 {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		row, err := q.GetEpisodeByIDForTenant(txCtx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to get episode after pricing update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		updated = row
		// A published episode at no price is a free one, which the series
		// lists filter on and the search document records, so a price moved to
		// or from zero changes its series there as well as on its own page.
		if err := catalogindex.Queue(txCtx, q, tenant.ID, catalogindex.SeriesRef(row.SeriesID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the search index sync for the episode's series", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, row.PublicID); err != nil {
			return nil, err
		}
		return publishepisodes.RevalidateTags(tenant.ID), nil
	}); err != nil {
		return nil, err
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(updated)
	if err := setEpisodeAvailability(mapped, updated.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if _, err := episodePurchaseAvailability(mapped, updated.PurchaseAvailability, updated.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodePricingResponse{Episode: mapped}, nil
}

// errNegativePreviewPageCount is the refusal of a preview that opens fewer
// than no pages, on both RPCs that write one.
func errNegativePreviewPageCount() error {
	return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("preview_page_count must be greater than or equal to 0"), "preview_page_count")
}

// checkPriceCurrency refuses a price above zero entered in a currency the
// tenant no longer sells in, and holds off a change of its currency until q's
// transaction ends. A free episode is free in every currency, so a price of
// zero is not checked.
func (s *adminServer) checkPriceCurrency(ctx context.Context, q paymentsettings.PriceCurrencyQuerier, tenantID uuid.UUID, price int32, currency string) error {
	if price == 0 {
		return nil
	}
	err := paymentsettings.CheckPriceCurrency(ctx, q, tenantID, currency)
	if errors.Is(err, paymentsettings.ErrPriceCurrencyChanged) {
		return rpcerrors.NewFieldViolationError(connect.CodeFailedPrecondition, err, "currency")
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to check the currency of the price", err, "tenant_id", tenantID.String())
	}
	return nil
}

func (s *adminServer) UpdateEpisodeLayout(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodeLayoutRequest,
) (*publiraadminv1.UpdateEpisodeLayoutResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	storedReadingDirection, err := protomapper.ReadingDirectionOverrideToStored(req.ReadingDirection)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "reading_direction")
	}
	storedSpreadStartIndex := sql.NullInt32{}
	if req.SpreadStartIndex != nil {
		if *req.SpreadStartIndex < 0 {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, protomapper.ErrNegativeSpreadStartIndex, "spread_start_index")
		}
		storedSpreadStartIndex = sql.NullInt32{Int32: *req.SpreadStartIndex, Valid: true}
	}

	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for layout update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	// The count is read outside a lock, so a page added or deleted meanwhile
	// can leave it stale either way. Neither is worth one: an index that ends up
	// past the last page lays the episode out without a spread, which is where
	// deleting a page after a valid index was stored leads as well.
	if storedSpreadStartIndex.Valid {
		pageCount, countErr := s.queriesFor(ctx).CountEpisodeImagesByEpisodeID(ctx, dbmodels.CountEpisodeImagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
		if countErr != nil {
			return nil, s.internalDBError(ctx, "failed to count episode pages for layout update", countErr, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if storedSpreadStartIndex.Int32 >= pageCount {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("spread_start_index must name one of the episode's pages"), "spread_start_index")
		}
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		if err := s.queriesFor(txCtx).UpdateEpisodeLayoutByIDForTenant(txCtx, dbmodels.UpdateEpisodeLayoutByIDForTenantParams{
			TenantID:         tenant.ID,
			ID:               episode.ID,
			ReadingDirection: storedReadingDirection,
			SpreadStartIndex: storedSpreadStartIndex,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to update episode layout", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}
	updated, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get episode after layout update", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(updated)
	readingDirection, spreadStartIndex, err := episodeReadingLayout(mapped, protomapper.StoredReadingLayout{
		ReadingDirection:       updated.ReadingDirection,
		SpreadStartIndex:       updated.SpreadStartIndex,
		SeriesReadingDirection: updated.SeriesReadingDirection,
		SeriesSpreadStartIndex: updated.SeriesSpreadStartIndex,
	})
	if err != nil {
		return nil, s.internalError(ctx, "episode layout holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if err := setEpisodeAvailability(mapped, updated.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if _, err := episodePurchaseAvailability(mapped, updated.PurchaseAvailability, updated.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodeLayoutResponse{
		Episode:          mapped,
		ReadingDirection: readingDirection,
		SpreadStartIndex: spreadStartIndex,
	}, nil
}

func (s *adminServer) UpdateEpisodeAvailability(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodeAvailabilityRequest,
) (*publiraadminv1.UpdateEpisodeAvailabilityResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	availability, err := protomapper.SurfaceAvailabilityOverrideToStored(req.Availability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "availability")
	}

	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for availability update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		if err := s.queriesFor(txCtx).UpdateEpisodeAvailabilityByIDForTenant(txCtx, dbmodels.UpdateEpisodeAvailabilityByIDForTenantParams{
			TenantID:     tenant.ID,
			ID:           episode.ID,
			Availability: availability,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to update episode availability", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		// The surfaces an episode is shown on decide where it counts as its
		// series' latest episode and as a free one.
		if err := catalogindex.Queue(txCtx, s.queriesFor(txCtx), tenant.ID, catalogindex.SeriesRef(episode.SeriesID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the search index sync for the episode's series", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return publishepisodes.RevalidateTags(tenant.ID), nil
	}); err != nil {
		return nil, err
	}
	updated, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get episode after availability update", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(updated)
	if err := setEpisodeAvailability(mapped, updated.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if _, err := episodePurchaseAvailability(mapped, updated.PurchaseAvailability, updated.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodeAvailabilityResponse{Episode: mapped}, nil
}

func (s *adminServer) UpdateEpisodePurchaseAvailability(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodePurchaseAvailabilityRequest,
) (*publiraadminv1.UpdateEpisodePurchaseAvailabilityResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	purchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideToStored(req.PurchaseAvailability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "purchase_availability")
	}

	episode, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for purchase availability update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		if err := s.queriesFor(txCtx).UpdateEpisodePurchaseAvailabilityByIDForTenant(txCtx, dbmodels.UpdateEpisodePurchaseAvailabilityByIDForTenantParams{
			TenantID:             tenant.ID,
			ID:                   episode.ID,
			PurchaseAvailability: purchaseAvailability,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to update episode purchase availability", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}
	updated, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get episode after purchase availability update", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	mapped := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(updated)
	if err := setEpisodeAvailability(mapped, updated.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	savedPurchaseAvailability, err := episodePurchaseAvailability(mapped, updated.PurchaseAvailability, updated.ResolvedPurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", updated.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenant.ID, mapped); err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateEpisodePurchaseAvailabilityResponse{
		Episode:              mapped,
		PurchaseAvailability: savedPurchaseAvailability,
	}, nil
}
