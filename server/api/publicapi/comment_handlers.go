package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/commentmode"
	"github.com/publira/publira/server/internal/contentevents"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

const (
	defaultCommentPageSize = int32(20)
	maxCommentPageSize     = int32(100)

	// maxCommentBodyRunes counts Unicode code points rather than bytes, so the
	// same text costs a reader the same length whatever script it is written in.
	maxCommentBodyRunes = 1000

	// The episode_comments.status values this service writes. The removed states
	// belong to moderation and to the author's own withdrawal.
	commentStatusPending   = "pending"
	commentStatusPublished = "published"
)

// resolvePublicEpisode is the entry point of every comment RPC that names an
// episode. Reading, posting, and the author's own list all start from the same
// public query, so an episode of another tenant, an unpublished one, one the
// calling surface may not show, and one that never existed are a single
// not-found answer.
func (s *apiServer) resolvePublicEpisode(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	rawEpisodeID string,
) (dbmodels.GetPublishedEpisodeForTenantRow, error) {
	episodeID, err := requestRecordID("episode_id", rawEpisodeID)
	if err != nil {
		return dbmodels.GetPublishedEpisodeForTenantRow{}, err
	}
	row, err := s.queriesFor(ctx).GetPublishedEpisodeForTenant(ctx, dbmodels.GetPublishedEpisodeForTenantParams{
		TenantID: tenantID,
		Surface:  surface,
		ID:       recordIDKey(episodeID),
	})
	if err == nil {
		return row, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.GetPublishedEpisodeForTenantRow{}, connect.NewError(connect.CodeNotFound, "episode not found")
	}
	return dbmodels.GetPublishedEpisodeForTenantRow{}, s.internalDBError(ctx, "failed to get episode for comments", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
}

// validateCommentBody normalises what is stored and rejects what the column
// should never hold. Trimming happens before the length check, so trailing
// whitespace cannot push a comment over the limit, and a body of nothing but
// whitespace is as empty as one of nothing at all.
func validateCommentBody(body string) (string, error) {
	trimmed := strings.TrimSpace(body)
	if trimmed == "" {
		return "", connect.NewError(connect.CodeInvalidArgument, "body is required")
	}
	if utf8.RuneCountInString(trimmed) > maxCommentBodyRunes {
		return "", connect.Errorf(connect.CodeInvalidArgument, "body must be at most %d characters", maxCommentBodyRunes)
	}
	return trimmed, nil
}

// commentCursor decodes the (created_at, id) keyset token of one episode's
// comment list.
func commentCursor(token string, listKey pagination.ListKey) (pagination.Cursor, pagination.TimeUUIDKeys, error) {
	cursor, err := pagination.Decode(token)
	if err != nil {
		return pagination.Cursor{}, pagination.TimeUUIDKeys{}, rpcerrors.NewPageTokenError(err)
	}
	if cursor.IsZero() {
		return cursor, pagination.TimeUUIDKeys{}, nil
	}
	keys, err := listKey.DecodeTimeUUID(cursor)
	if err != nil {
		return pagination.Cursor{}, pagination.TimeUUIDKeys{}, rpcerrors.NewPageTokenError(err)
	}
	return cursor, keys, nil
}

// publicCommentListKey names the published comment list of one episode.
func publicCommentListKey(episodePublicID string) pagination.ListKey {
	return pagination.NewListKey("created_at_desc").Value("episode_public_id", episodePublicID)
}

// myCommentListKey names the caller's own unpublished comments on one episode,
// a different set of rows from the public list of the same episode.
func myCommentListKey(episodePublicID string) pagination.ListKey {
	return publicCommentListKey(episodePublicID).Flag("own", true)
}

// publicCommentPageRow is one row of either direction of the public list,
// reduced to what both queries have in common.
type publicCommentPageRow struct {
	id             uuid.UUID
	publicID       string
	body           string
	createdAt      time.Time
	authorPublicID string
	authorName     string
	// authorID is the author's account, whose icon is read for the page in
	// one query.
	authorID uuid.UUID
	creator  *publirav1.EpisodeCommentCreator
}

// episodeCommentCreator projects the credit a comment's author holds on its
// episode, which the comment queries read through credited_creator_of_account.
// A NULL id is a comment by anyone the episode does not credit, and leaves the
// message unset.
func episodeCommentCreator(id uuid.NullUUID, publicID, name sql.NullString) *publirav1.EpisodeCommentCreator {
	if !id.Valid {
		return nil
	}
	return &publirav1.EpisodeCommentCreator{
		Id:       id.UUID.String(),
		PublicId: publicID.String,
		Name:     name.String,
	}
}

func (s *apiServer) publicCommentPage(
	ctx context.Context,
	tenantID, episodeID uuid.UUID,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]publicCommentPageRow, error) {
	params := dbmodels.ListPublishedEpisodeCommentsByCreatedAtDescParams{
		TenantID:        tenantID,
		EpisodeID:       episodeID,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:           limit,
	}
	mapped := make([]publicCommentPageRow, 0, limit)
	if direction == pagination.Backward {
		rows, err := s.queriesFor(ctx).ListPublishedEpisodeCommentsByCreatedAtAsc(ctx, dbmodels.ListPublishedEpisodeCommentsByCreatedAtAscParams(params))
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			mapped = append(mapped, publicCommentPageRow{
				id:             row.ID,
				publicID:       row.PublicID,
				body:           row.Body,
				createdAt:      row.CreatedAt,
				authorPublicID: row.AuthorPublicID,
				authorName:     row.AuthorName,
				authorID:       row.UserID,
				creator:        episodeCommentCreator(row.CreatorID, row.CreatorPublicID, row.CreatorName),
			})
		}
		return mapped, nil
	}
	rows, err := s.queriesFor(ctx).ListPublishedEpisodeCommentsByCreatedAtDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		mapped = append(mapped, publicCommentPageRow{
			id:             row.ID,
			publicID:       row.PublicID,
			body:           row.Body,
			createdAt:      row.CreatedAt,
			authorPublicID: row.AuthorPublicID,
			authorName:     row.AuthorName,
			authorID:       row.UserID,
			creator:        episodeCommentCreator(row.CreatorID, row.CreatorPublicID, row.CreatorName),
		})
	}
	return mapped, nil
}

// ListEpisodeComments returns the published comments of one currently public
// episode, newest first.
//
// It takes no session and answers every reader identically, which is what makes
// it cacheable. A comment in any other state reaches its author through
// ListMyEpisodeComments, so nothing here depends on who is asking.
func (s *apiServer) ListEpisodeComments(
	ctx context.Context,
	req *publirav1.ListEpisodeCommentsRequest,
) (*publirav1.ListEpisodeCommentsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	episode, err := s.resolvePublicEpisode(ctx, tenant.ID, surface, req.EpisodeId)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultCommentPageSize, maxCommentPageSize)
	listKey := publicCommentListKey(episode.PublicID)
	cursor, keys, err := commentCursor(req.Token, listKey)
	if err != nil {
		return nil, err
	}

	rows, err := s.publicCommentPage(ctx, tenant.ID, episode.ID, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode comments", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	// The icons of the page's authors are read in one query rather than joined
	// into the page's: an icon has a row per stored variant, and the page is a
	// row per comment.
	authorIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		if !slices.Contains(authorIDs, row.authorID) {
			authorIDs = append(authorIDs, row.authorID)
		}
	}
	icons, err := s.userIcons(ctx, s.queriesFor(ctx), tenant, authorIDs)
	if err != nil {
		return nil, err
	}

	items := make([]*publirav1.EpisodeComment, 0, len(rows))
	for _, row := range rows {
		items = append(items, &publirav1.EpisodeComment{
			Id:                      row.id.String(),
			PublicId:                row.publicID,
			Body:                    row.body,
			CreatedAt:               row.createdAt.UTC().Format(time.RFC3339),
			AuthorPublicId:          row.authorPublicID,
			AuthorName:              row.authorName,
			Creator:                 row.creator,
			AuthorIconImageVariants: icons[row.authorID].Variants,
		})
	}

	res := &publirav1.ListEpisodeCommentsResponse{Comments: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].createdAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.createdAt, last.id)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return res, nil
}

// myCommentPageRow is one row of either direction of the caller's own list.
type myCommentPageRow struct {
	id          uuid.UUID
	publicID    string
	body        string
	createdAt   time.Time
	publishedAt sql.NullTime
	creator     *publirav1.EpisodeCommentCreator
}

func (s *apiServer) myCommentPage(
	ctx context.Context,
	tenantID, userID, episodeID uuid.UUID,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]myCommentPageRow, error) {
	params := dbmodels.ListUserPendingOrHiddenEpisodeCommentsByCreatedAtDescParams{
		TenantID:        tenantID,
		UserID:          userID,
		EpisodeID:       episodeID,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:           limit,
	}
	mapped := make([]myCommentPageRow, 0, limit)
	if direction == pagination.Backward {
		rows, err := s.queriesFor(ctx).ListUserPendingOrHiddenEpisodeCommentsByCreatedAtAsc(ctx, dbmodels.ListUserPendingOrHiddenEpisodeCommentsByCreatedAtAscParams(params))
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			mapped = append(mapped, myCommentPageRow{
				id:          row.ID,
				publicID:    row.PublicID,
				body:        row.Body,
				createdAt:   row.CreatedAt,
				publishedAt: row.PublishedAt,
				creator:     episodeCommentCreator(row.CreatorID, row.CreatorPublicID, row.CreatorName),
			})
		}
		return mapped, nil
	}
	rows, err := s.queriesFor(ctx).ListUserPendingOrHiddenEpisodeCommentsByCreatedAtDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		mapped = append(mapped, myCommentPageRow{
			id:          row.ID,
			publicID:    row.PublicID,
			body:        row.Body,
			createdAt:   row.CreatedAt,
			publishedAt: row.PublishedAt,
			creator:     episodeCommentCreator(row.CreatorID, row.CreatorPublicID, row.CreatorName),
		})
	}
	return mapped, nil
}

// myEpisodeComment projects one of the caller's own comments. It carries no
// status: awaiting_approval reports whether the comment has ever been public,
// so a removal — which the author is never told about — changes nothing here.
func myEpisodeComment(
	id uuid.UUID,
	publicID, body string,
	createdAt time.Time,
	publishedAt sql.NullTime,
	creator *publirav1.EpisodeCommentCreator,
) *publirav1.MyEpisodeComment {
	return &publirav1.MyEpisodeComment{
		Id:               id.String(),
		PublicId:         publicID,
		Body:             body,
		CreatedAt:        createdAt.UTC().Format(time.RFC3339),
		AwaitingApproval: !publishedAt.Valid,
		Creator:          creator,
	}
}

// ListMyEpisodeComments returns the caller's own comments on one episode that
// the public list omits: the ones still awaiting approval, and the ones staff
// or the report threshold removed. The author reads a removed comment exactly
// as they left it.
func (s *apiServer) ListMyEpisodeComments(
	ctx context.Context,
	req *publirav1.ListMyEpisodeCommentsRequest,
) (*publirav1.ListMyEpisodeCommentsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	episode, err := s.resolvePublicEpisode(ctx, tenant.ID, surface, req.EpisodeId)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultCommentPageSize, maxCommentPageSize)
	listKey := myCommentListKey(episode.PublicID)
	cursor, keys, err := commentCursor(req.Token, listKey)
	if err != nil {
		return nil, err
	}

	rows, err := s.myCommentPage(ctx, tenant.ID, user.ID, episode.ID, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list own episode comments", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	items := make([]*publirav1.MyEpisodeComment, 0, len(rows))
	for _, row := range rows {
		items = append(items, myEpisodeComment(row.id, row.publicID, row.body, row.createdAt, row.publishedAt, row.creator))
	}

	res := &publirav1.ListMyEpisodeCommentsResponse{Comments: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].createdAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.createdAt, last.id)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return noStorePrivateResponse(ctx, res), nil
}

// staffCommentSubject is the episode a staff alert is about. An alert stands
// for a window's worth of comments rather than for one of them, so it names the
// episode the queue is on and never the comment that happened to raise it.
type staffCommentSubject struct {
	episodePublicID string
	episodeTitle    string
	seriesPublicID  string
	seriesTitle     string
}

// enqueueStaffCommentNotification queues one window's alert for the tenant's
// staff, in the transaction that writes what it announces.
//
// The worker owns the fan-out: the recipients are every member of staff the
// tenant has, and a reader waiting for their comment to be accepted must not
// wait on an insert per person. The idempotency key holds the window open, so
// the second comment of an hour writes nothing here and the staff bell keeps
// one row per episode instead of one per reader. now is when the comment or the
// report was made, and picks the window.
func enqueueStaffCommentNotification(
	ctx context.Context,
	queries *dbmodels.Queries,
	eventType string,
	tenantID uuid.UUID,
	subject staffCommentSubject,
	now time.Time,
) error {
	subjectKey := outbox.StaffCommentSubjectKey(subject.episodePublicID, now)
	payload, err := json.Marshal(outbox.StaffCommentNotificationPayload{
		TenantID:     tenantID.String(),
		SubjectKey:   subjectKey,
		EpisodeID:    subject.episodePublicID,
		EpisodeTitle: subject.episodeTitle,
		SeriesID:     subject.seriesPublicID,
		SeriesTitle:  subject.seriesTitle,
	})
	if err != nil {
		return fmt.Errorf("marshal staff comment notification event: %w", err)
	}
	return insertPublicOutboxEvent(ctx, queries, tenantID, eventType, payload,
		outbox.StaffCommentIdempotencyKey(eventType, tenantID, subjectKey))
}

// storeComment writes the comment and, in the same transaction, whichever
// follow-on write its status calls for: the alert that tells staff a comment is
// waiting in the approval queue, or, for a comment that is already public, the
// engagement event it has earned and the drop of the episode's cached comment
// list. One transaction, so a queue entry nobody is told about cannot outlive
// the request that made it, and neither can a public comment the reader's own
// history never records or a storefront never shows.
//
// The public ID is generated here rather than by the caller: a collision is
// resolved by retrying the insert, and inside a transaction that retry has to
// roll back to a savepoint, which is what publicid.InsertTx does.
func (s *apiServer) storeComment(
	ctx context.Context,
	params dbmodels.CreateEpisodeCommentParams,
	subject staffCommentSubject,
) (dbmodels.EpisodeComment, error) {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.EpisodeComment{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	comment, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.EpisodeComment, error) {
		params.PublicID = publicID
		return txq.CreateEpisodeComment(ctx, params)
	})
	if err != nil {
		return dbmodels.EpisodeComment{}, err
	}
	var owed revalidate.Owed
	if params.Status == commentStatusPending {
		if err := enqueueStaffCommentNotification(
			ctx, txq, outbox.EventTypeCommentAwaitingApprovalNotification, params.TenantID, subject, s.now(),
		); err != nil {
			return dbmodels.EpisodeComment{}, err
		}
	}
	if params.Status == commentStatusPublished {
		if err := contentevents.ProjectComment(ctx, txq, params.TenantID, comment.ID); err != nil {
			return dbmodels.EpisodeComment{}, err
		}
		if err := tenantwebhooks.QueueCommentPosted(ctx, txq, params.TenantID, comment.ID); err != nil {
			return dbmodels.EpisodeComment{}, err
		}
		if owed, err = s.reval.Record(ctx, txq, params.TenantID, commentListRevalidateTags(params.TenantID, subject.episodePublicID)); err != nil {
			return dbmodels.EpisodeComment{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.EpisodeComment{}, err
	}
	s.reval.Send(ctx, owed)
	return comment, nil
}

// postedCommentCreator is the mark a comment the reader posts on this episode
// carries, or nil when the episode credits no creator the reader is linked to.
func (s *apiServer) postedCommentCreator(
	ctx context.Context,
	tenantID, userID, episodeID uuid.UUID,
) (*publirav1.EpisodeCommentCreator, error) {
	row, err := s.queriesFor(ctx).GetEpisodeCommentCreatorForUser(ctx, dbmodels.GetEpisodeCommentCreatorForUserParams{
		TenantID:  tenantID,
		UserID:    userID,
		EpisodeID: episodeID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get comment creator", err, "tenant_id", tenantID.String(), "user_id", userID.String())
	}
	return &publirav1.EpisodeCommentCreator{
		Id:       row.ID.String(),
		PublicId: row.PublicID,
		Name:     row.Name,
	}, nil
}

// PostEpisodeComment stores one comment by the authenticated reader.
//
// The episode is resolved before the mode is, because the mode is a property of
// the series the episode is in: a tenant with commenting off can still have
// opened it on one series, and which one is not known until the episode says
// so. That order tells a reader whose target does not exist from one whose
// target takes no comments — which is what the public list, taking no session
// at all, already tells them.
func (s *apiServer) PostEpisodeComment(
	ctx context.Context,
	req *publirav1.PostEpisodeCommentRequest,
) (*publirav1.PostEpisodeCommentResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	body, err := validateCommentBody(req.Body)
	if err != nil {
		return nil, err
	}
	// Charged before the stored policy is read, so a reader hammering this RPC
	// is stopped at the allowance rather than at a query per attempt.
	if err := s.chargeReaderAction(ctx, actionPostComment, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	episode, err := s.resolvePublicEpisode(ctx, tenant.ID, surface, req.EpisodeId)
	if err != nil {
		return nil, err
	}
	mode, err := s.effectiveCommentMode(ctx, tenant.ID, episode.SeriesCommentMode)
	if err != nil {
		return nil, err
	}

	var status string
	var publishedAt sql.NullTime
	switch mode {
	case commentmode.Immediate:
		status = commentStatusPublished
		publishedAt = sql.NullTime{Time: time.Now().UTC(), Valid: true}
	case commentmode.ApprovalRequired:
		status = commentStatusPending
	case commentmode.Disabled:
		return nil, connect.NewError(connect.CodeFailedPrecondition, "comments are disabled")
	default:
		// Both columns carry a CHECK constraint listing the three modes, so any
		// other value is a stored value this build cannot act on. Guessing a mode
		// would either publish text the tenant wanted reviewed or silently
		// swallow it.
		return nil, s.internalError(ctx, "comment mode is not a supported mode", fmt.Errorf("unsupported comment mode %q", mode), "tenant_id", tenant.ID.String(), "series_id", episode.SeriesID.String())
	}

	// A reader who cannot open the body has not read what they would be
	// commenting on.
	bodyRule, err := s.episodeBodyRuleFor(ctx, tenant.ID, episode.ID, episode.SeriesAgeRating, episode.IsFree)
	if err != nil {
		return nil, err
	}
	access, _, err := s.readerEpisodeAccess(ctx, tenant, bodyRule, &user)
	if err != nil {
		return nil, err
	}
	switch access {
	case publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED:
		return nil, ageRestrictedError()
	case publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED:
		return nil, connect.NewError(connect.CodePermissionDenied, "episode body is not readable")
	}
	// Read before anything is written, so a failure here leaves no comment
	// behind that the reader would then be refused as a repeat of.
	creator, err := s.postedCommentCreator(ctx, tenant.ID, user.ID, episode.ID)
	if err != nil {
		return nil, err
	}

	// The reader takes their place for this body before it is written, so two
	// requests carrying the same text cannot both find nothing to repeat.
	duplicateKey := duplicateCommentKey(tenant.ID, user.ID, episode.ID, body)
	if err := s.claimCommentBody(ctx, tenant.ID, duplicateKey); err != nil {
		return nil, err
	}

	commentID, err := uuid.NewV7()
	if err != nil {
		// The claim is given back only here, before anything has been sent to the
		// database: the write provably did not happen, so the reader may say the
		// same thing again straight away.
		s.guards.limiter.Release(ctx, duplicateKey)
		return nil, s.internalDBError(ctx, "failed to allocate comment id", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	comment, err := s.storeComment(ctx, dbmodels.CreateEpisodeCommentParams{
		ID:          commentID,
		TenantID:    tenant.ID,
		EpisodeID:   episode.ID,
		UserID:      user.ID,
		Body:        body,
		Status:      status,
		PublishedAt: publishedAt,
	}, staffCommentSubject{
		episodePublicID: episode.PublicID,
		episodeTitle:    episode.Title,
		seriesPublicID:  episode.SeriesPublicID,
		seriesTitle:     episode.SeriesTitle,
	})
	if err != nil {
		// The claim stands. An INSERT that reports a failure has not necessarily
		// failed — a connection lost after the commit and before the returned row
		// arrives looks exactly like one that stored nothing — and of the two
		// wrong answers, a duplicate comment is the permanent, public one while a
		// reader held off for the rest of the window is temporary.
		return nil, s.internalDBError(ctx, "failed to create episode comment", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return noStorePrivateResponse(ctx, &publirav1.PostEpisodeCommentResponse{
		Comment: myEpisodeComment(comment.ID, comment.PublicID, comment.Body, comment.CreatedAt, comment.PublishedAt, creator),
	}), nil
}

// WithdrawEpisodeComment deletes one of the caller's own comments.
//
// The row is kept in the 'withdrawn' state instead of being removed, so staff
// can still read a comment whose author took it down while a report about it is
// open; the retention purge is what finally deletes it.
//
// Withdrawing a published comment owes the drop of the episode's cached comment
// list, recorded in the transaction of the withdrawal. A comment awaiting
// approval or removed by staff was never on that list, so it owes none.
func (s *apiServer) WithdrawEpisodeComment(
	ctx context.Context,
	req *publirav1.WithdrawEpisodeCommentRequest,
) (*publirav1.WithdrawEpisodeCommentResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionWithdrawComment, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	commentID, err := requestRecordID("comment_id", req.CommentId)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin comment withdrawal transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	withdrawn, err := txq.WithdrawEpisodeCommentForUser(ctx, dbmodels.WithdrawEpisodeCommentForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		ID:       commentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Another reader's comment, a comment of another tenant, one already
		// withdrawn, and one that never existed share this answer: the caller has
		// nothing here to take down, and no way to tell which case they hit.
		return nil, connect.NewError(connect.CodeNotFound, "comment not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to withdraw episode comment", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	var owed revalidate.Owed
	if withdrawn.WithdrawsPublication {
		if owed, err = s.reval.Record(ctx, txq, tenant.ID, commentListRevalidateTags(tenant.ID, withdrawn.EpisodePublicID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to record the cache invalidation for a withdrawn comment", err, "tenant_id", tenant.ID.String(), "comment_id", commentID.String())
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit comment withdrawal", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	s.reval.Send(ctx, owed)

	return noStorePrivateResponse(ctx, &publirav1.WithdrawEpisodeCommentResponse{}), nil
}

// The episode_comment_reports.reason values, matching the CHECK constraint on
// the column.
const (
	// maxCommentReportNoteRunes counts Unicode code points, as the body limit
	// does, so a note costs the same length whatever script it is written in.
	maxCommentReportNoteRunes = 1000
)

// commentReportReason maps the wire enum onto the stored value. UNSPECIFIED is
// rejected rather than read as 'other': a reporter who picked nothing has not
// said what is wrong, and the queue is worked from the reason.
func commentReportReason(reason publirav1.CommentReportReason) (string, error) {
	if reason == publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED {
		return "", connect.NewError(connect.CodeInvalidArgument, "reason is required")
	}
	stored, err := protomapper.CommentReportReasonToStored(reason)
	if err != nil {
		return "", connect.NewError(connect.CodeInvalidArgument, "reason is not a supported reason")
	}
	return stored, nil
}

// validateCommentReportNote normalises the reporter's own sentence. It is
// optional, so a blank one is stored as no note rather than as an empty string
// the report queue would render as a line with nothing on it.
func validateCommentReportNote(note string) (sql.NullString, error) {
	trimmed := strings.TrimSpace(note)
	if trimmed == "" {
		return sql.NullString{}, nil
	}
	if utf8.RuneCountInString(trimmed) > maxCommentReportNoteRunes {
		return sql.NullString{}, connect.Errorf(connect.CodeInvalidArgument, "note must be at most %d characters", maxCommentReportNoteRunes)
	}
	return sql.NullString{String: trimmed, Valid: true}, nil
}

// autoHideReportedComment applies the tenant's report threshold to the comment
// the caller has just reported, and reports whether it took the comment down.
//
// The removal and its audit row are written on the transaction that holds the
// report, so a tenant never ends up with a comment hidden by a threshold no
// stored report reached, nor with reports that reached it and a comment still
// on the site. The audit entry names no actor: the reader pressed "report",
// and what removed the comment is the number the tenant itself saved. The
// author is not told, as with a removal by staff.
func (s *apiServer) autoHideReportedComment(
	ctx context.Context,
	txq *dbmodels.Queries,
	tenantID uuid.UUID,
	comment dbmodels.GetReportableEpisodeCommentForTenantRow,
) (bool, error) {
	hiddenPublicID, err := txq.AutoHideEpisodeCommentAtReportThreshold(ctx, dbmodels.AutoHideEpisodeCommentAtReportThresholdParams{
		TenantID:  tenantID,
		CommentID: comment.ID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, s.internalDBError(ctx, "failed to apply the comment report threshold", err, "tenant_id", tenantID.String(), "comment_id", comment.ID.String())
	}

	if err := auditlog.WriteTenant(ctx, txq, s.logger, auditlog.TenantEntry{
		TenantID:   tenantID,
		ActorRole:  auditlog.RoleSystem,
		Action:     "comment_auto_hidden",
		TargetType: "comment",
		TargetID:   hiddenPublicID,
		Outcome:    auditlog.OutcomeSuccess,
	}); err != nil {
		return false, s.internalDBError(ctx, "failed to record the automatic comment removal", err, "tenant_id", tenantID.String(), "comment_public_id", hiddenPublicID)
	}

	return true, nil
}

// commentListRevalidateTags names the storefront's cached comment list for one
// episode.
//
// A comment published, withdrawn, or removed by the report threshold changes
// the answer this API gives at once, but the section a reader sees is served
// from a cached page, so the change only reaches them once that entry is
// dropped. The storefront's own actions drop it too; the record here is for
// every other client of this API, such as the mobile app.
func commentListRevalidateTags(tenantID uuid.UUID, episodePublicID string) []string {
	return []string{fmt.Sprintf("tenant:%s:episode:%s:comments", tenantID.String(), episodePublicID)}
}

// ReportEpisodeComment flags one published comment as breaking the rules.
//
// The report, the counter it moves, and the tenant's threshold applied to that
// counter are one write. open_report_count is what the threshold checks and
// what the moderation queues show, so a report stored without the counter
// following it would be a report nothing acts on, and a threshold checked
// after the commit would let two reports arriving together each see a count
// below it.
//
// The reporter is told the same thing either way. Whether their report was
// the one that removed the comment is not something the answer to a report
// may reveal.
func (s *apiServer) ReportEpisodeComment(
	ctx context.Context,
	req *publirav1.ReportEpisodeCommentRequest,
) (*publirav1.ReportEpisodeCommentResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	commentID, err := requestRecordID("comment_id", req.CommentId)
	if err != nil {
		return nil, err
	}
	reason, err := commentReportReason(req.Reason)
	if err != nil {
		return nil, err
	}
	note, err := validateCommentReportNote(req.Note)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	// A reporter who has spent their allowance is stopped before the lookup, so
	// this RPC cannot be walked to find out which comments exist.
	if err := s.chargeReaderAction(ctx, actionReportComment, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	comment, err := s.queriesFor(ctx).GetReportableEpisodeCommentForTenant(ctx, dbmodels.GetReportableEpisodeCommentForTenantParams{
		TenantID: tenant.ID,
		ID:       commentID,
		Surface:  surface,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// A comment awaiting approval, one staff removed, one its author withdrew,
		// one of another tenant, one on an episode that is no longer public or
		// that the calling surface may not show, and one that never existed share
		// this answer: the reporter can see none of
		// them, so none of them may be confirmed to exist either.
		return nil, connect.NewError(connect.CodeNotFound, "comment not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get comment to report", err, "tenant_id", tenant.ID.String(), "comment_id", commentID.String())
	}
	if comment.UserID == user.ID {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "cannot report your own comment")
	}

	reportID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to allocate comment report id", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin comment report transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	_, err = txq.CreateEpisodeCommentReport(ctx, dbmodels.CreateEpisodeCommentReportParams{
		ID:             reportID,
		TenantID:       tenant.ID,
		CommentID:      comment.ID,
		ReporterUserID: user.ID,
		Reason:         reason,
		Note:           note,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// This reader has already reported this comment. Nothing is written, the
		// count does not move, and they are told what the reader whose report was
		// the first is told: what the platform has since done with that earlier
		// report is not something a second submission may reveal.
		return noStorePrivateResponse(ctx, &publirav1.ReportEpisodeCommentResponse{}), nil
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create comment report", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	if err := txq.LockEpisodeCommentForReportCount(ctx, dbmodels.LockEpisodeCommentForReportCountParams{
		TenantID:  tenant.ID,
		CommentID: comment.ID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock comment for its open report count", err, "tenant_id", tenant.ID.String(), "comment_id", comment.ID.String())
	}
	if _, err := txq.RefreshEpisodeCommentOpenReportCount(ctx, dbmodels.RefreshEpisodeCommentOpenReportCountParams{
		TenantID:  tenant.ID,
		CommentID: comment.ID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to refresh comment open report count", err, "tenant_id", tenant.ID.String(), "comment_id", comment.ID.String())
	}

	autoHidden, err := s.autoHideReportedComment(ctx, txq, tenant.ID, comment)
	if err != nil {
		return nil, err
	}

	if err := enqueueStaffCommentNotification(ctx, txq, outbox.EventTypeCommentReportedNotification, tenant.ID, staffCommentSubject{
		episodePublicID: comment.EpisodePublicID,
		episodeTitle:    comment.EpisodeTitle,
		seriesPublicID:  comment.SeriesPublicID,
		seriesTitle:     comment.SeriesTitle,
	}, s.now()); err != nil {
		return nil, s.internalDBError(ctx, "failed to enqueue comment report notification", err, "tenant_id", tenant.ID.String(), "comment_id", comment.ID.String())
	}

	var owed revalidate.Owed
	if autoHidden {
		if owed, err = s.reval.Record(ctx, txq, tenant.ID, commentListRevalidateTags(tenant.ID, comment.EpisodePublicID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to record the cache invalidation for an automatically hidden comment", err, "tenant_id", tenant.ID.String(), "comment_id", comment.ID.String())
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit comment report", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	s.reval.Send(ctx, owed)

	return noStorePrivateResponse(ctx, &publirav1.ReportEpisodeCommentResponse{}), nil
}
