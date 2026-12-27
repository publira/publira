package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultAnnouncementPageSize = int32(20)
	maxAnnouncementPageSize     = int32(100)
)

type announcementPageRow struct {
	id               uuid.UUID
	announcementType string
	locale           string
	title            string
	body             string
	linkURL          sql.NullString
	isRead           bool
	readAt           sql.NullTime
	// deliveredAt is when the announcement went out to readers: the list's
	// sort key and the instant it is answered as created at. Every row read
	// here has been delivered.
	deliveredAt time.Time
	pinned      bool
	pinnedUntil sql.NullTime
}

// is_read comes back as an untyped SQL boolean expression, so it lands in an
// interface{} column that has to be asserted before it can be sent.
func announcementIsRead(value any) bool {
	read, ok := value.(bool)
	return ok && read
}

func announcementPageRowOf(row dbmodels.ListAnnouncementsForUserDescRow) announcementPageRow {
	return announcementPageRow{
		id:               row.ID,
		announcementType: row.AnnouncementType,
		locale:           row.Locale,
		title:            row.Title,
		body:             row.Body,
		linkURL:          row.LinkUrl,
		isRead:           announcementIsRead(row.IsRead),
		readAt:           row.ReadAt,
		deliveredAt:      row.DeliveredAt.Time,
		pinned:           row.Pinned,
		pinnedUntil:      row.PinnedUntil,
	}
}

func toAnnouncementItem(row announcementPageRow) *publirav1.AnnouncementItem {
	readAt := ""
	if row.readAt.Valid {
		readAt = apitime.Format(row.readAt.Time)
	}
	pinnedUntil := ""
	if row.pinnedUntil.Valid {
		pinnedUntil = apitime.Format(row.pinnedUntil.Time)
	}
	return &publirav1.AnnouncementItem{
		Id:               row.id.String(),
		AnnouncementType: row.announcementType,
		Title:            row.title,
		Body:             row.body,
		LinkUrl:          row.linkURL.String,
		IsRead:           row.isRead,
		ReadAt:           readAt,
		CreatedAt:        apitime.Format(row.deliveredAt),
		Pinned:           row.pinned,
		PinnedUntil:      pinnedUntil,
		Locale:           row.locale,
	}
}

func (s *apiServer) announcementPage(
	ctx context.Context,
	tenantID uuid.UUID,
	userID uuid.NullUUID,
	locale string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]announcementPageRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListAnnouncementsForUserDescParams{
		TenantID:          tenantID,
		UserID:            userID,
		Locale:            locale,
		CursorID:          uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorDeliveredAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		Limit:             limit,
	}
	if direction == pagination.Backward {
		rows, err := queries.ListAnnouncementsForUserAsc(ctx, dbmodels.ListAnnouncementsForUserAscParams(params))
		if err != nil {
			return nil, err
		}
		page := make([]announcementPageRow, 0, len(rows))
		for _, row := range rows {
			page = append(page, announcementPageRowOf(dbmodels.ListAnnouncementsForUserDescRow(row)))
		}
		return page, nil
	}

	rows, err := queries.ListAnnouncementsForUserDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	page := make([]announcementPageRow, 0, len(rows))
	for _, row := range rows {
		page = append(page, announcementPageRowOf(row))
	}
	return page, nil
}

func (s *apiServer) ListAnnouncements(
	ctx context.Context,
	req *publirav1.ListAnnouncementsRequest,
) (*publirav1.ListAnnouncementsResponse, error) {
	tenant, reader, err := s.optionalReaderFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultAnnouncementPageSize, maxAnnouncementPageSize)
	cursor, keys, err := rpcerrors.DecodePageToken(req.Token, pagination.DecodeTimeUUID)
	if err != nil {
		return nil, err
	}

	if reader.Valid {
		if err := s.scopeReaderUser(ctx, reader.UUID, "reader state"); err != nil {
			return nil, err
		}
	}

	rows, err := s.announcementPage(ctx, tenant.ID, reader, locale, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list announcements", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	items := make([]*publirav1.AnnouncementItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toAnnouncementItem(row))
	}

	res := &publirav1.ListAnnouncementsResponse{Announcements: items}
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(pagination.ListKey{}, cursor, keys, rows, hasMore, func(row announcementPageRow) (time.Time, uuid.UUID) {
		return row.deliveredAt, row.id
	})

	return res, nil
}

func (s *apiServer) GetAnnouncement(
	ctx context.Context,
	req *publirav1.GetAnnouncementRequest,
) (*publirav1.GetAnnouncementResponse, error) {
	tenant, reader, err := s.optionalReaderFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	announcementID, parseErr := uuid.Parse(strings.TrimSpace(req.AnnouncementId))
	if parseErr != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "announcement_id is invalid")
	}
	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	if reader.Valid {
		if err := s.scopeReaderUser(ctx, reader.UUID, "reader state"); err != nil {
			return nil, err
		}
	}

	row, err := s.queriesFor(ctx).GetAnnouncementForUser(ctx, dbmodels.GetAnnouncementForUserParams{
		ID:       announcementID,
		TenantID: tenant.ID,
		UserID:   reader,
		Locale:   locale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "announcement not found")
		}
		return nil, s.internalDBError(ctx,
			"failed to get announcement",
			err,
			"tenant_id", tenant.ID.String(),
			"announcement_id", announcementID.String(),
		)
	}
	locales, err := s.queriesFor(ctx).ListAnnouncementTranslationLocales(ctx, dbmodels.ListAnnouncementTranslationLocalesParams{
		TenantID:       tenant.ID,
		AnnouncementID: announcementID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx,
			"failed to list announcement locales",
			err,
			"tenant_id", tenant.ID.String(),
			"announcement_id", announcementID.String(),
		)
	}

	return &publirav1.GetAnnouncementResponse{
		Locales: locales,
		Announcement: toAnnouncementItem(announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			isRead:           announcementIsRead(row.IsRead),
			readAt:           row.ReadAt,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		}),
	}, nil
}

// GetPinnedAnnouncement answers the banner the site draws above every page.
//
// It takes no session on purpose: the answer is the same for every reader of a
// tenant, which is what lets a site cache it once instead of per reader.
func (s *apiServer) GetPinnedAnnouncement(
	ctx context.Context,
	req *publirav1.GetPinnedAnnouncementRequest,
) (*publirav1.GetPinnedAnnouncementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	row, err := s.queriesFor(ctx).GetPinnedAnnouncementForTenant(ctx, dbmodels.GetPinnedAnnouncementForTenantParams{
		TenantID: tenant.ID,
		Locale:   locale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirav1.GetPinnedAnnouncementResponse{}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get pinned announcement", err, "tenant_id", tenant.ID.String())
	}

	return &publirav1.GetPinnedAnnouncementResponse{
		Announcement: toAnnouncementItem(announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		}),
	}, nil
}

func (s *apiServer) MarkAnnouncementAsRead(
	ctx context.Context,
	req *publirav1.MarkAnnouncementAsReadRequest,
) (*publirav1.MarkAnnouncementAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	announcementID, parseErr := uuid.Parse(strings.TrimSpace(req.AnnouncementId))
	if parseErr != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "announcement_id is invalid")
	}

	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	_, err = s.queriesFor(ctx).MarkAnnouncementAsRead(ctx, dbmodels.MarkAnnouncementAsReadParams{
		ID:       announcementID,
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "announcement not found")
		}
		return nil, s.internalDBError(ctx, "failed to mark announcement as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String(), "announcement_id", announcementID.String())
	}

	return &publirav1.MarkAnnouncementAsReadResponse{Marked: true}, nil
}

func (s *apiServer) MarkAllAnnouncementsAsRead(
	ctx context.Context,
	req *publirav1.MarkAllAnnouncementsAsReadRequest,
) (*publirav1.MarkAllAnnouncementsAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	marked, err := s.queriesFor(ctx).MarkAllAnnouncementsAsRead(ctx, dbmodels.MarkAllAnnouncementsAsReadParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to mark all announcements as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return &publirav1.MarkAllAnnouncementsAsReadResponse{MarkedCount: int32(marked)}, nil
}
