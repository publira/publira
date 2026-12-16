package adminapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

// Every rule AdminCommentService enforces is decided by a stored row: the status
// a transition is allowed to move from, and the tenant the comment belongs to.
// These run against a real database on the RLS-bound admin role, the way a
// request does, so a comment of another tenant is out of reach here for the same
// reason it is in production.

// commentModerationFixture is one tenant with a moderator, an episode to comment
// on, and the reader who writes the comments.
type commentModerationFixture struct {
	env            *adminDBEnv
	admin          adminDBTenant
	series         testutil.Series
	episode        testutil.Episode
	reader         uuid.UUID
	readerPublicID string
}

// newCommentModerationFixture seeds that tenant. Public IDs are unique
// database-wide and at most twelve characters, so each one is the fixture's
// three-character prefix followed by nine of its own.
func newCommentModerationFixture(t *testing.T, env *adminDBEnv, prefix, domain string) commentModerationFixture {
	t.Helper()

	admin := env.seedTenantWithAdmin(t, prefix+"TENANT", domain, "Tenant "+prefix, prefix+"ADMIN0001", "admin@"+domain)
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{
		PublicID:  prefix + "SERIES001",
		Title:     "Series " + prefix,
		Published: true,
	})
	episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: prefix + "EPISODE01",
		Title:    "Episode " + prefix,
		Status:   testutil.EpisodeStatusPublished,
	})
	reader := env.PG.SeedEndUser(t, admin.Tenant.ID, prefix+"READER001", "reader@"+domain, "Reader "+prefix)

	return commentModerationFixture{
		env:            env,
		admin:          admin,
		series:         series,
		episode:        episode,
		reader:         reader.ID,
		readerPublicID: reader.PublicID,
	}
}

// seedCommentBy inserts one comment by the given author on the given episode in
// the state the test needs to act on. The superuser connection writes it,
// because no admin RPC creates a comment: only the public API does.
func (f commentModerationFixture) seedCommentBy(t *testing.T, authorID, episodeID uuid.UUID, publicID, status string) dbmodels.EpisodeComment {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	publishedAt := sql.NullTime{}
	if status == "published" {
		publishedAt = sql.NullTime{Time: time.Now().UTC().Add(-time.Hour), Valid: true}
	}
	comment, err := dbmodels.New(f.env.PG.DB).CreateEpisodeComment(ctx, dbmodels.CreateEpisodeCommentParams{
		ID:          uuid.Must(uuid.NewV7()),
		TenantID:    f.admin.Tenant.ID,
		PublicID:    publicID,
		EpisodeID:   episodeID,
		UserID:      authorID,
		Body:        "A comment stored as " + status + ".",
		Status:      status,
		PublishedAt: publishedAt,
	})
	if err != nil {
		t.Fatalf("create %s comment %s: %v", status, publicID, err)
	}
	return comment
}

func (f commentModerationFixture) seedCommentOn(t *testing.T, episodeID uuid.UUID, publicID, status string) dbmodels.EpisodeComment {
	t.Helper()
	return f.seedCommentBy(t, f.reader, episodeID, publicID, status)
}

func (f commentModerationFixture) seedComment(t *testing.T, publicID, status string) dbmodels.EpisodeComment {
	t.Helper()
	return f.seedCommentOn(t, f.episode.ID, publicID, status)
}

// withdrawComment takes a comment down as its own author does, which is the one
// transition no moderator can make and the one no moderator can undo.
func (f commentModerationFixture) withdrawComment(t *testing.T, commentID uuid.UUID) dbmodels.WithdrawEpisodeCommentForUserRow {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	comment, err := dbmodels.New(f.env.PG.DB).WithdrawEpisodeCommentForUser(ctx, dbmodels.WithdrawEpisodeCommentForUserParams{
		TenantID: f.admin.Tenant.ID,
		UserID:   f.reader,
		ID:       commentID,
	})
	if err != nil {
		t.Fatalf("withdraw comment %s: %v", commentID, err)
	}
	return comment
}

func (f commentModerationFixture) list(t *testing.T, req *publiraadminv1.ListCommentsRequest) *publiraadminv1.ListCommentsResponse {
	t.Helper()

	req.Tenant = f.admin.tenantContext()
	res, err := f.env.commentClient().ListComments(testutil.WithBearer(context.Background(), f.admin.token()), req)
	if err != nil {
		t.Fatalf("ListComments %+v: %v", req, err)
	}
	return res
}

func (f commentModerationFixture) countPending(t *testing.T) int32 {
	t.Helper()

	res, err := f.env.commentClient().CountPendingComments(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.CountPendingCommentsRequest{
		Tenant: f.admin.tenantContext(),
	})
	if err != nil {
		t.Fatalf("CountPendingComments: %v", err)
	}
	return res.PendingCount
}

func adminCommentPublicIDs(comments []*publiraadminv1.AdminComment) []string {
	ids := make([]string, 0, len(comments))
	for _, comment := range comments {
		ids = append(ids, comment.PublicId)
	}
	return ids
}

// auditRowCount counts the audit entries one action left about one comment. The
// handler tests run the synchronous recorder on the request's own connection, so
// the row is there by the time the RPC has returned.
func (e *adminDBEnv) auditRowCount(t *testing.T, tenantID uuid.UUID, action, targetID, reason string) int {
	t.Helper()

	return e.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND target_type = 'comment' AND target_id = $3 AND outcome = 'success' AND coalesce(reason, '') = $4",
		tenantID, action, targetID, reason,
	)
}

// drainCommentApprovedNotifications runs, as the worker would, every
// comment_approved_notification event ApproveComment has queued, and answers
// how many there were. The handler files nothing twice, so draining an event a
// second time is harmless.
func (e *adminDBEnv) drainCommentApprovedNotifications(t *testing.T) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	rows, err := e.PG.DB.QueryContext(ctx,
		"SELECT id, tenant_id, event_type, payload, idempotency_key FROM outbox_events WHERE event_type = $1 ORDER BY id",
		outbox.EventTypeCommentApprovedNotification,
	)
	if err != nil {
		t.Fatalf("list comment approved events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var events []dbmodels.OutboxEvent
	for rows.Next() {
		var event dbmodels.OutboxEvent
		if err := rows.Scan(&event.ID, &event.TenantID, &event.EventType, &event.Payload, &event.IdempotencyKey); err != nil {
			t.Fatalf("scan comment approved event: %v", err)
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate comment approved events: %v", err)
	}

	handler := outbox.NewCommentApprovedNotificationHandler(outbox.CommentApprovedNotificationHandlerConfig{DB: e.PG.OpenOutboxDB(t)})
	for _, event := range events {
		if err := handler(ctx, event); err != nil {
			t.Fatalf("handle %s: %v", event.IdempotencyKey, err)
		}
	}
	return len(events)
}

// commentAuthorNotificationCount is how many bell rows one reader has of one
// type. An approval files exactly one for the comment's author, and nobody
// else.
func (e *adminDBEnv) commentAuthorNotificationCount(t *testing.T, tenantID, userID uuid.UUID, notificationType string) int {
	t.Helper()

	return e.countRows(t,
		"SELECT count(*) FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND notification_type = $3",
		tenantID, userID, notificationType,
	)
}

func (e *adminDBEnv) commentAuthorNotificationPayload(t *testing.T, tenantID, userID uuid.UUID, notificationType string) (subjectKey string, payload map[string]string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var raw string
	err := e.PG.DB.QueryRowContext(ctx,
		"SELECT subject_key, payload::text FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND notification_type = $3",
		tenantID, userID, notificationType,
	).Scan(&subjectKey, &raw)
	if err != nil {
		t.Fatalf("read %s notification: %v", notificationType, err)
	}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		t.Fatalf("decode %s notification payload: %v", notificationType, err)
	}
	return subjectKey, payload
}

func TestDBAdminCommentMovesThroughItsStatesAndRecordsEachOne(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "MOD", "moderation.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "MODPENDING01", "pending")

	// The approval queue carries what a moderator needs to judge the comment:
	// who wrote it and what it is about, not only its text.
	queue := fixture.list(t, &publiraadminv1.ListCommentsRequest{Status: "pending"})
	if got := adminCommentPublicIDs(queue.Comments); !slices.Equal(got, []string{comment.PublicID}) {
		t.Fatalf("pending queue = %v, want %s", got, comment.PublicID)
	}
	queued := queue.Comments[0]
	if queued.Id != comment.ID.String() {
		t.Fatalf("comment id = %q, want %s", queued.Id, comment.ID)
	}
	if queued.AuthorPublicId != fixture.readerPublicID {
		t.Fatalf("author public id = %q, want %q", queued.AuthorPublicId, fixture.readerPublicID)
	}
	if queued.EpisodePublicId != fixture.episode.PublicID || queued.SeriesPublicId != fixture.series.PublicID {
		t.Fatalf("comment episode/series = %q/%q, want %q/%q",
			queued.EpisodePublicId, queued.SeriesPublicId, fixture.episode.PublicID, fixture.series.PublicID)
	}
	if queued.PublishedAt != "" || queued.PurgeDueAt != "" {
		t.Fatalf("pending comment published_at/purge_due_at = %q/%q, want both empty", queued.PublishedAt, queued.PurgeDueAt)
	}

	approved, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Reads fine.",
	})
	if err != nil {
		t.Fatalf("ApproveComment: %v", err)
	}
	if approved.Comment.Status != "published" || approved.Comment.PublishedAt == "" {
		t.Fatalf("approved comment = (%s, %q), want published with a published_at", approved.Comment.Status, approved.Comment.PublishedAt)
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_approved", comment.PublicID, "Reads fine."); got != 1 {
		t.Fatalf("comment_approved audit rows = %d, want 1", got)
	}

	// Approval is what first publishes a comment, so nothing else is waiting for
	// it and a second approval is refused rather than repeated.
	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ApproveComment on a published comment error = %v, want failed_precondition", err)
	}

	hidden, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Names a private address.",
	})
	if err != nil {
		t.Fatalf("HideComment: %v", err)
	}
	if hidden.Comment.Status != "hidden" || hidden.Comment.HiddenReason != "staff" || hidden.Comment.HiddenAt == "" {
		t.Fatalf("hidden comment = (%s, %s, %q), want hidden by staff with a hidden_at",
			hidden.Comment.Status, hidden.Comment.HiddenReason, hidden.Comment.HiddenAt)
	}
	if hidden.Comment.PublishedAt == "" {
		t.Fatalf("hidden comment published_at = %q, want the removal to keep it", hidden.Comment.PublishedAt)
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_hidden", comment.PublicID, "Names a private address."); got != 1 {
		t.Fatalf("comment_hidden audit rows = %d, want 1", got)
	}

	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("HideComment on a hidden comment error = %v, want failed_precondition", err)
	}

	restored, err := client.RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Reported in error.",
	})
	if err != nil {
		t.Fatalf("RestoreComment: %v", err)
	}
	// It had been published before the removal, so that is the state it returns
	// to, with nothing left of the removal on the row.
	if restored.Comment.Status != "published" {
		t.Fatalf("restored comment status = %s, want published", restored.Comment.Status)
	}
	if restored.Comment.HiddenAt != "" || restored.Comment.HiddenReason != "" {
		t.Fatalf("restored comment removal stamps = (%q, %q), want both cleared",
			restored.Comment.HiddenAt, restored.Comment.HiddenReason)
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_restored", comment.PublicID, "Reported in error."); got != 1 {
		t.Fatalf("comment_restored audit rows = %d, want 1", got)
	}

	if _, err := client.RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("RestoreComment on a published comment error = %v, want failed_precondition", err)
	}
}

func TestDBAdminCommentModerationRefusesAMissingOrMalformedCommentID(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "CID", "moderation-comment-id.example.com")
	client := env.commentClient()

	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: "not-a-uuid",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("HideComment with a malformed comment_id error = %v, want invalid_argument", err)
	}
	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant: fixture.admin.tenantContext(),
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("HideComment naming no comment error = %v, want invalid_argument", err)
	}
}

func TestDBAdminCommentApprovalNotifiesTheAuthorAndHideDoesNot(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "NTF", "notify-author.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "NTFPENDING01", "pending")
	tenantID := fixture.admin.Tenant.ID

	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("ApproveComment: %v", err)
	}

	// The approval queues the notification rather than filing it, because
	// whether it is listed is the author's own preference, which the console's
	// connection cannot read.
	if got := env.commentAuthorNotificationCount(t, tenantID, fixture.reader, outbox.NotificationTypeCommentApproved); got != 0 {
		t.Fatalf("comment_approved rows before the worker drains = %d, want 0", got)
	}
	if got := env.drainCommentApprovedNotifications(t); got != 1 {
		t.Fatalf("comment approved events = %d, want 1", got)
	}
	if got := env.commentAuthorNotificationCount(t, tenantID, fixture.reader, outbox.NotificationTypeCommentApproved); got != 1 {
		t.Fatalf("comment_approved rows for the author = %d, want 1", got)
	}
	if got := env.commentAuthorNotificationCount(t, tenantID, fixture.admin.User.ID, outbox.NotificationTypeCommentApproved); got != 0 {
		t.Fatalf("comment_approved rows for the moderator = %d, want 0", got)
	}
	subjectKey, payload := env.commentAuthorNotificationPayload(t, tenantID, fixture.reader, outbox.NotificationTypeCommentApproved)
	if subjectKey != outbox.CommentAuthorSubjectKey(comment.PublicID) {
		t.Fatalf("comment_approved subject_key = %q, want %q", subjectKey, outbox.CommentAuthorSubjectKey(comment.PublicID))
	}
	wantApproved := map[string]string{
		"episode_id":    fixture.episode.PublicID,
		"episode_title": fixture.episode.Title,
		"series_id":     fixture.series.PublicID,
		"series_title":  fixture.series.Title,
		"comment_id":    comment.PublicID,
	}
	for key, value := range wantApproved {
		if payload[key] != value {
			t.Fatalf("comment_approved payload[%q] = %q, want %q", key, payload[key], value)
		}
	}
	if len(payload) != len(wantApproved) {
		t.Fatalf("comment_approved payload = %v, want exactly %v", payload, wantApproved)
	}

	// A second approval is refused, so it must not write a second row either.
	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ApproveComment on a published comment error = %v, want failed_precondition", err)
	}
	if got := env.drainCommentApprovedNotifications(t); got != 1 {
		t.Fatalf("comment approved events after a refused second approval = %d, want 1", got)
	}
	if got := env.commentAuthorNotificationCount(t, tenantID, fixture.reader, outbox.NotificationTypeCommentApproved); got != 1 {
		t.Fatalf("comment_approved rows after a refused second approval = %d, want 1", got)
	}

	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("HideComment: %v", err)
	}

	// The removal tells the author nothing: the approval stays the only row
	// they have.
	if got := env.countRows(t,
		"SELECT count(*) FROM notifications WHERE tenant_id = $1 AND user_id = $2",
		tenantID, fixture.reader,
	); got != 1 {
		t.Fatalf("notifications for the author after a removal = %d, want 1 (the approval alone)", got)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2",
		tenantID, outbox.EventTypeMemberPushNotification,
	); got != 0 {
		t.Fatalf("member_push_notification events = %d, want 0 (comment_approved is bell-only)", got)
	}
}

func TestDBAdminRestoreCommentReturnsAPendingCommentToTheQueue(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RPQ", "restore-pending.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "RPQPENDING01", "pending")

	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("HideComment: %v", err)
	}

	restored, err := client.RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	})
	if err != nil {
		t.Fatalf("RestoreComment: %v", err)
	}
	// A restore returns the comment to the state the removal interrupted. This
	// one had never been public, so putting it back must not publish it.
	if restored.Comment.Status != "pending" || restored.Comment.PublishedAt != "" {
		t.Fatalf("restored comment = (%s, %q), want it back in the approval queue",
			restored.Comment.Status, restored.Comment.PublishedAt)
	}
}

func TestDBAdminWithdrawnCommentIsReadableButNotMovable(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "WDN", "withdrawn.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "WDNGONE00001", "published")
	withdrawn := fixture.withdrawComment(t, comment.ID)

	// Staff keep reading a comment its author deleted, which is what makes a
	// report raised before the deletion still answerable, and the response says
	// how long that lasts.
	listed := fixture.list(t, &publiraadminv1.ListCommentsRequest{Status: "withdrawn"})
	if got := adminCommentPublicIDs(listed.Comments); !slices.Equal(got, []string{comment.PublicID}) {
		t.Fatalf("withdrawn list = %v, want %s", got, comment.PublicID)
	}
	wantPurgeDueAt := withdrawn.WithdrawnAt.Time.UTC().AddDate(0, 0, retention.Builtin().WithdrawnCommentDays).Format(time.RFC3339)
	if listed.Comments[0].PurgeDueAt != wantPurgeDueAt {
		t.Fatalf("purge_due_at = %q, want %q", listed.Comments[0].PurgeDueAt, wantPurgeDueAt)
	}

	// Only its author put it there, so no moderator takes it out again: a
	// restore would republish text its author deleted.
	if _, err := client.RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("RestoreComment on a withdrawn comment error = %v, want failed_precondition", err)
	}
	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ApproveComment on a withdrawn comment error = %v, want failed_precondition", err)
	}
	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("HideComment on a withdrawn comment error = %v, want failed_precondition", err)
	}

	if got := env.countRows(t,
		"SELECT count(*) FROM episode_comments WHERE tenant_id = $1 AND status = 'withdrawn'", fixture.admin.Tenant.ID,
	); got != 1 {
		t.Fatalf("withdrawn rows = %d, want the refused actions to have changed nothing", got)
	}
}

func TestDBAdminPurgeCommentDeletesTheRowAndKeepsTheReason(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "PRG", "purge.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "PRGTAKEDOWN1", "published")

	// The audit row is the only record that survives the deletion, so a purge
	// with nothing to say for itself is refused.
	if _, err := client.PurgeComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.PurgeCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("PurgeComment with no reason error = %v, want invalid_argument", err)
	}

	if _, err := client.PurgeComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.PurgeCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Court order 2026-0031.",
	}); err != nil {
		t.Fatalf("PurgeComment: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_comments WHERE public_id = $1", comment.PublicID); got != 0 {
		t.Fatalf("purged comment rows = %d, want the row gone", got)
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_purged", comment.PublicID, "Court order 2026-0031."); got != 1 {
		t.Fatalf("comment_purged audit rows = %d, want the reason kept after the row is gone", got)
	}

	if _, err := client.PurgeComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.PurgeCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Court order 2026-0031.",
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("PurgeComment on a purged comment error = %v, want not_found", err)
	}
}

func TestDBAdminCommentModerationStopsAtTheTenantBoundary(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	mine := newCommentModerationFixture(t, env, "OWN", "own.example.com")
	theirs := newCommentModerationFixture(t, env, "OTH", "other.example.com")
	client := env.commentClient()

	mine.seedComment(t, "OWNPENDING01", "pending")
	foreign := theirs.seedComment(t, "OTHPENDING01", "pending")

	if got := adminCommentPublicIDs(mine.list(t, &publiraadminv1.ListCommentsRequest{}).Comments); !slices.Equal(got, []string{"OWNPENDING01"}) {
		t.Fatalf("list = %v, want only this tenant's comment", got)
	}

	// Naming another tenant's comment is not found rather than forbidden: a
	// moderator learns nothing about what exists elsewhere.
	actions := map[string]func() error{
		"ApproveComment": func() error {
			_, err := client.ApproveComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.ApproveCommentRequest{
				Tenant:    mine.admin.tenantContext(),
				CommentId: foreign.ID.String(),
			})
			return err
		},
		"HideComment": func() error {
			_, err := client.HideComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.HideCommentRequest{
				Tenant:    mine.admin.tenantContext(),
				CommentId: foreign.ID.String(),
			})
			return err
		},
		"RestoreComment": func() error {
			_, err := client.RestoreComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.RestoreCommentRequest{
				Tenant:    mine.admin.tenantContext(),
				CommentId: foreign.ID.String(),
			})
			return err
		},
		"PurgeComment": func() error {
			_, err := client.PurgeComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.PurgeCommentRequest{
				Tenant:    mine.admin.tenantContext(),
				CommentId: foreign.ID.String(),
				Reason:    "Not mine to purge.",
			})
			return err
		},
	}
	for name, act := range actions {
		if err := act(); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("%s on another tenant's comment error = %v, want not_found", name, err)
		}
	}

	if got := env.countRows(t,
		"SELECT count(*) FROM episode_comments WHERE tenant_id = $1 AND public_id = $2 AND status = 'pending'",
		theirs.admin.Tenant.ID, foreign.PublicID,
	); got != 1 {
		t.Fatalf("the other tenant's comment = %d pending rows, want it untouched", got)
	}
}

func TestDBAdminListCommentsFiltersAndPages(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "FLT", "filter.example.com")

	otherSeries := env.PG.SeedSeries(t, fixture.admin.Tenant.ID, testutil.SeriesSeed{
		PublicID:  "FLTSERIES02",
		Title:     "Second Series",
		Published: true,
	})
	otherEpisode := env.PG.SeedEpisode(t, fixture.admin.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{
		PublicID: "FLTEPISODE2",
		Title:    "Second Episode",
		Status:   testutil.EpisodeStatusPublished,
	})

	first := fixture.seedComment(t, "FLTFIRST0001", "published")
	second := fixture.seedComment(t, "FLTSECOND001", "pending")
	elsewhere := fixture.seedCommentOn(t, otherEpisode.ID, "FLTOTHER0001", "published")

	// No filter at all is the whole history, newest first, which is the only way
	// to read a comment beside its neighbours across states.
	all := fixture.list(t, &publiraadminv1.ListCommentsRequest{})
	if got := adminCommentPublicIDs(all.Comments); !slices.Equal(got, []string{elsewhere.PublicID, second.PublicID, first.PublicID}) {
		t.Fatalf("unfiltered list = %v, want all three newest first", got)
	}

	byStatus := fixture.list(t, &publiraadminv1.ListCommentsRequest{Status: "pending"})
	if got := adminCommentPublicIDs(byStatus.Comments); !slices.Equal(got, []string{second.PublicID}) {
		t.Fatalf("pending list = %v, want %s", got, second.PublicID)
	}

	byEpisode := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String()})
	if got := adminCommentPublicIDs(byEpisode.Comments); !slices.Equal(got, []string{second.PublicID, first.PublicID}) {
		t.Fatalf("episode list = %v, want the two comments on that episode", got)
	}

	bySeries := fixture.list(t, &publiraadminv1.ListCommentsRequest{SeriesId: otherSeries.ID.String()})
	if got := adminCommentPublicIDs(bySeries.Comments); !slices.Equal(got, []string{elsewhere.PublicID}) {
		t.Fatalf("series list = %v, want %s", got, elsewhere.PublicID)
	}

	// Filters compose, so a status inside one series narrows to the intersection
	// rather than to whichever filter was applied last.
	composed := fixture.list(t, &publiraadminv1.ListCommentsRequest{SeriesId: otherSeries.ID.String(), Status: "pending"})
	if got := adminCommentPublicIDs(composed.Comments); len(got) != 0 {
		t.Fatalf("composed list = %v, want no pending comment in that series", got)
	}

	// A filter naming nothing this tenant has is an empty page, not an error:
	// the console reaches this RPC with identifiers read from its own screens.
	if got := adminCommentPublicIDs(fixture.list(t, &publiraadminv1.ListCommentsRequest{SeriesId: uuid.NewString()}).Comments); len(got) != 0 {
		t.Fatalf("unknown series list = %v, want an empty page", got)
	}

	page := fixture.list(t, &publiraadminv1.ListCommentsRequest{Limit: 1})
	if got := adminCommentPublicIDs(page.Comments); !slices.Equal(got, []string{elsewhere.PublicID}) {
		t.Fatalf("first page = %v, want %s", got, elsewhere.PublicID)
	}
	if page.NextToken == "" || page.PreviousToken != "" {
		t.Fatalf("first page tokens = (%q, %q), want a next token only", page.PreviousToken, page.NextToken)
	}
	next := fixture.list(t, &publiraadminv1.ListCommentsRequest{Limit: 1, Token: page.NextToken})
	if got := adminCommentPublicIDs(next.Comments); !slices.Equal(got, []string{second.PublicID}) {
		t.Fatalf("second page = %v, want %s", got, second.PublicID)
	}
	back := fixture.list(t, &publiraadminv1.ListCommentsRequest{Limit: 1, Token: next.PreviousToken})
	if got := adminCommentPublicIDs(back.Comments); !slices.Equal(got, []string{elsewhere.PublicID}) {
		t.Fatalf("page back = %v, want %s", got, elsewhere.PublicID)
	}

	// A filtered list pages within itself, and its tokens name that list alone.
	episodePage := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), Limit: 1})
	if got := adminCommentPublicIDs(episodePage.Comments); !slices.Equal(got, []string{second.PublicID}) {
		t.Fatalf("first episode page = %v, want %s", got, second.PublicID)
	}
	episodeNext := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), Limit: 1, Token: episodePage.NextToken})
	if got := adminCommentPublicIDs(episodeNext.Comments); !slices.Equal(got, []string{first.PublicID}) {
		t.Fatalf("second episode page = %v, want %s", got, first.PublicID)
	}
	episodeBack := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), Limit: 1, Token: episodeNext.PreviousToken})
	if got := adminCommentPublicIDs(episodeBack.Comments); !slices.Equal(got, []string{second.PublicID}) {
		t.Fatalf("episode page back = %v, want %s", got, second.PublicID)
	}

	recovery := pagination.NewListKey("created_at_desc").
		Value("episode_id", fixture.episode.ID.String()).
		EncodeTimeUUIDRecovery(pagination.Backward, time.Now().UTC(), uuid.Must(uuid.NewV7()))
	for _, test := range []struct {
		token string
		req   *publiraadminv1.ListCommentsRequest
	}{
		{token: episodePage.NextToken, req: &publiraadminv1.ListCommentsRequest{}},
		{token: episodePage.NextToken, req: &publiraadminv1.ListCommentsRequest{EpisodeId: otherEpisode.ID.String()}},
		{token: episodePage.NextToken, req: &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), Status: "pending"}},
		{token: episodePage.NextToken, req: &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), SeriesId: fixture.series.ID.String()}},
		{token: episodePage.NextToken, req: &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String(), AuthorId: uuid.NewString()}},
		{token: page.NextToken, req: &publiraadminv1.ListCommentsRequest{EpisodeId: fixture.episode.ID.String()}},
		{token: recovery, req: &publiraadminv1.ListCommentsRequest{EpisodeId: otherEpisode.ID.String()}},
	} {
		test.req.Tenant = fixture.admin.tenantContext()
		test.req.Token = test.token
		if _, err := env.commentClient().ListComments(testutil.WithBearer(context.Background(), fixture.admin.token()), test.req); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ListComments %+v with another filter's token error = %v, want invalid_argument", test.req, err)
		}
	}
}

// The console of the previous release names the series, the episode, and the
// author by public ID alone. Those still filter; a primary key sent beside its
// twin wins; and a token pages only the list named the way it was issued for.
func TestDBAdminListCommentsReadsThePreviousReleasesPublicIDFilters(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "PRV", "previous.example.com")
	otherSeries := env.PG.SeedSeries(t, fixture.admin.Tenant.ID, testutil.SeriesSeed{
		PublicID:  "PRVSERIES02",
		Title:     "Second Series",
		Published: true,
	})
	otherEpisode := env.PG.SeedEpisode(t, fixture.admin.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{
		PublicID: "PRVEPISODE2",
		Title:    "Second Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	first := fixture.seedComment(t, "PRVFIRST0001", "published")
	second := fixture.seedComment(t, "PRVSECOND001", "pending")
	elsewhere := fixture.seedCommentOn(t, otherEpisode.ID, "PRVOTHER0001", "published")

	for _, test := range []struct {
		name string
		req  *publiraadminv1.ListCommentsRequest
		want []string
	}{
		{"an episode", &publiraadminv1.ListCommentsRequest{EpisodePublicId: fixture.episode.PublicID}, []string{second.PublicID, first.PublicID}},                                    //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"a series", &publiraadminv1.ListCommentsRequest{SeriesPublicId: otherSeries.PublicID}, []string{elsewhere.PublicID}},                                                        //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"an author", &publiraadminv1.ListCommentsRequest{AuthorPublicId: fixture.readerPublicID}, []string{elsewhere.PublicID, second.PublicID, first.PublicID}},                    //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"a series no one has", &publiraadminv1.ListCommentsRequest{SeriesPublicId: "NOSUCHSERIE"}, nil},                                                                             //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"a key beside another twin", &publiraadminv1.ListCommentsRequest{SeriesId: otherSeries.ID.String(), SeriesPublicId: fixture.series.PublicID}, []string{elsewhere.PublicID}}, //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	} {
		if got := adminCommentPublicIDs(fixture.list(t, test.req).Comments); !slices.Equal(got, test.want) {
			t.Fatalf("%s list = %v, want %v", test.name, got, test.want)
		}
	}

	page := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodePublicId: fixture.episode.PublicID, Limit: 1})                        //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	next := fixture.list(t, &publiraadminv1.ListCommentsRequest{EpisodePublicId: fixture.episode.PublicID, Limit: 1, Token: page.NextToken}) //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	if got := adminCommentPublicIDs(next.Comments); !slices.Equal(got, []string{first.PublicID}) {
		t.Fatalf("second page by public ID = %v, want %s", got, first.PublicID)
	}
	_, err := env.commentClient().ListComments(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ListCommentsRequest{
		Tenant:    fixture.admin.tenantContext(),
		EpisodeId: fixture.episode.ID.String(),
		Limit:     1,
		Token:     page.NextToken,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListComments by primary key with a public ID list's token error = %v, want invalid_argument", err)
	}
	_, err = env.commentClient().ListComments(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ListCommentsRequest{
		Tenant:   fixture.admin.tenantContext(),
		AuthorId: fixture.readerPublicID,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListComments with an author_id that is not an identifier error = %v, want invalid_argument", err)
	}
}

func TestDBAdminListCommentsSaysWhetherTheAuthorIsStaff(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "AUS", "author-staff.example.com")
	readerComment := fixture.seedComment(t, "AUSREADER001", "published")
	staffComment := fixture.seedCommentBy(t, fixture.admin.User.ID, fixture.episode.ID, "AUSSTAFF0001", "published")

	// Only a reader has a reader page, so the console needs to know which
	// commenter it can link there.
	want := map[string]bool{readerComment.PublicID: false, staffComment.PublicID: true}
	listed := fixture.list(t, &publiraadminv1.ListCommentsRequest{})
	if got := len(listed.Comments); got != len(want) {
		t.Fatalf("listed %d comments, want %d", got, len(want))
	}
	for _, comment := range listed.Comments {
		if comment.AuthorIsStaff != want[comment.PublicId] {
			t.Fatalf("comment %s author_is_staff = %t, want %t", comment.PublicId, comment.AuthorIsStaff, want[comment.PublicId])
		}
	}

	hidden, err := env.commentClient().HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: staffComment.ID.String(),
	})
	if err != nil {
		t.Fatalf("HideComment: %v", err)
	}
	if !hidden.Comment.AuthorIsStaff {
		t.Fatal("hidden staff comment author_is_staff = false, want true")
	}
}

func TestDBAdminCountPendingCommentsCountsOneTenantsQueue(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	mine := newCommentModerationFixture(t, env, "CNT", "count.example.com")
	theirs := newCommentModerationFixture(t, env, "CNO", "count-other.example.com")

	if got := mine.countPending(t); got != 0 {
		t.Fatalf("pending count on an empty tenant = %d, want 0", got)
	}

	toApprove := mine.seedComment(t, "CNTPENDING01", "pending")
	mine.seedComment(t, "CNTPENDING02", "pending")
	// Every other state is work already done, so none of them is in the badge.
	mine.seedComment(t, "CNTPUBLISH01", "published")
	toHide := mine.seedComment(t, "CNTHIDDEN001", "published")
	if _, err := env.commentClient().HideComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    mine.admin.tenantContext(),
		CommentId: toHide.ID.String(),
	}); err != nil {
		t.Fatalf("HideComment: %v", err)
	}
	theirs.seedComment(t, "CNOPENDING01", "pending")

	if got := mine.countPending(t); got != 2 {
		t.Fatalf("pending count = %d, want the two pending comments of this tenant", got)
	}
	if got := theirs.countPending(t); got != 1 {
		t.Fatalf("the other tenant's pending count = %d, want 1", got)
	}

	// Approving is what empties the queue, so the count is what a moderator
	// watches shrink as they work through it.
	if _, err := env.commentClient().ApproveComment(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    mine.admin.tenantContext(),
		CommentId: toApprove.ID.String(),
	}); err != nil {
		t.Fatalf("ApproveComment: %v", err)
	}
	if got := mine.countPending(t); got != 1 {
		t.Fatalf("pending count after an approval = %d, want 1", got)
	}
}

// Moderating comments is an editor's work: an auditor reads the queue and
// cannot act on it.
func TestDBAdminCommentModerationRequiresTheEditorRole(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "ROL", "role.example.com")
	editor := fixture.admin.as(env.PG.SeedTenantUser(t, fixture.admin.Tenant.ID, "ROLEDITOR001", "editor@role.example.com", "Editor", auth.RoleTenantEditor))
	auditor := fixture.admin.as(env.PG.SeedTenantUser(t, fixture.admin.Tenant.ID, "ROLAUDITOR01", "auditor@role.example.com", "Auditor", auth.RoleTenantAuditor))
	comment := fixture.seedComment(t, "ROLPENDING01", "pending")
	client := env.commentClient()

	listed, err := client.ListComments(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.ListCommentsRequest{
		Tenant: auditor.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListComments as an auditor: %v", err)
	}
	if got := len(listed.Comments); got != 1 {
		t.Fatalf("comments listed to an auditor = %d, want 1", got)
	}
	counted, err := client.CountPendingComments(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.CountPendingCommentsRequest{
		Tenant: auditor.tenantContext(),
	})
	if err != nil {
		t.Fatalf("CountPendingComments as an auditor: %v", err)
	}
	if counted.PendingCount != 1 {
		t.Fatalf("pending comments counted for an auditor = %d, want 1", counted.PendingCount)
	}
	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    auditor.tenantContext(),
		CommentId: comment.ID.String(),
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ApproveComment as an auditor error = %v, want permission_denied", err)
	}

	approved, err := client.ApproveComment(testutil.WithBearer(context.Background(), editor.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    editor.tenantContext(),
		CommentId: comment.ID.String(),
	})
	if err != nil {
		t.Fatalf("ApproveComment as an editor: %v", err)
	}
	if approved.Comment.Status != "published" {
		t.Fatalf("status after an editor's approval = %q, want published", approved.Comment.Status)
	}
}

func TestDBAdminListCommentsRejectsAnUnknownStatus(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "STA", "status.example.com")

	_, err := env.commentClient().ListComments(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ListCommentsRequest{
		Tenant: fixture.admin.tenantContext(),
		Status: "removed",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListComments with an unknown status error = %v, want invalid_argument", err)
	}
}

// commentEventCount counts the engagement events filed for one comment, matched
// against the comment row itself: an event only counts here when its actor, its
// target and its instant are the ones that comment carries.
func (f commentModerationFixture) commentEventCount(t *testing.T, commentID uuid.UUID) int {
	t.Helper()

	return f.env.countRows(t, `
		SELECT count(*)
		FROM content_events ce
		JOIN episode_comments c
			ON c.tenant_id = ce.tenant_id AND c.id = ce.source_id
		JOIN episodes ep
			ON ep.tenant_id = c.tenant_id AND ep.id = c.episode_id
		WHERE ce.tenant_id = $1
			AND ce.event_type = 'comment'
			AND ce.source_table = 'episode_comments'
			AND ce.source_id = $2
			AND ce.user_id = c.user_id
			AND ce.episode_id = c.episode_id
			AND ce.series_id = ep.series_id
			AND ce.occurred_at = c.published_at
	`, f.admin.Tenant.ID, commentID)
}

func TestDBAdminApprovingACommentFilesItsEngagementEventOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "CEV", "comment-events.example.com")
	client := env.commentClient()
	comment := fixture.seedComment(t, "CEVPENDING1", "pending")

	// A comment in the approval queue has never been public, so it has earned
	// no engagement event yet.
	if got := fixture.commentEventCount(t, comment.ID); got != 0 {
		t.Fatalf("comment events before approval = %d, want 0", got)
	}

	if _, err := client.ApproveComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ApproveCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("ApproveComment: %v", err)
	}
	if got := fixture.commentEventCount(t, comment.ID); got != 1 {
		t.Fatalf("comment events after approval = %d, want 1", got)
	}

	// A removal and the restore that undoes it leave the event where it is:
	// the comment was public once, and it is public again for the same reason.
	if _, err := client.HideComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.HideCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("HideComment: %v", err)
	}
	if _, err := client.RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
	}); err != nil {
		t.Fatalf("RestoreComment: %v", err)
	}
	if got := fixture.commentEventCount(t, comment.ID); got != 1 {
		t.Fatalf("comment events after a removal and a restore = %d, want 1", got)
	}
}
