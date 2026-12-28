package adminapi

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The report queue is worked from stored rows the same way the comment queues
// are: which report may still be decided, whose comment it is about, and what
// the decision does to the counter the removal threshold reads. These run
// against a real database on the RLS-bound admin role, so another tenant's
// report is out of reach here for the reason it is in production.

// seedReporter adds one more reader of the fixture's tenant, so a comment can
// collect reports from several accounts: one reader reports one comment once.
func (f commentModerationFixture) seedReporter(t *testing.T, publicID, email, name string) uuid.UUID {
	t.Helper()
	return f.env.PG.SeedEndUser(t, f.admin.Tenant.ID, publicID, email, name).ID
}

// seedReport stores one reader's report the way ReportEpisodeComment does, and
// moves the counter with it. No admin RPC creates a report, so the write is the
// public API's own query run here directly.
func (f commentModerationFixture) seedReport(
	t *testing.T,
	commentID, reporterID uuid.UUID,
	reason, note string,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	queries := dbmodels.New(f.env.PG.DB)
	report, err := queries.CreateEpisodeCommentReport(ctx, dbmodels.CreateEpisodeCommentReportParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       f.admin.Tenant.ID,
		CommentID:      commentID,
		ReporterUserID: reporterID,
		Reason:         reason,
		Note:           sql.NullString{String: note, Valid: note != ""},
	})
	if err != nil {
		t.Fatalf("create report on %s: %v", commentID, err)
	}
	if _, err := queries.RefreshEpisodeCommentOpenReportCount(ctx, dbmodels.RefreshEpisodeCommentOpenReportCountParams{
		TenantID:  f.admin.Tenant.ID,
		CommentID: commentID,
	}); err != nil {
		t.Fatalf("refresh open report count for %s: %v", commentID, err)
	}
	return report.ID
}

// hideCommentAutomatically has the reports already filed on a comment remove it
// the way ReportEpisodeComment does: the tenant's threshold is set to the
// number still open, and the public API's own query applies it. A comment
// nobody has reported is therefore not hidden, and fails the test.
func (f commentModerationFixture) hideCommentAutomatically(t *testing.T, commentID uuid.UUID) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := f.env.PG.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, comment_auto_hide_report_threshold)
		SELECT tenant_id, open_report_count FROM episode_comments WHERE tenant_id = $1 AND id = $2
		ON CONFLICT (tenant_id) DO UPDATE SET comment_auto_hide_report_threshold = EXCLUDED.comment_auto_hide_report_threshold
	`, f.admin.Tenant.ID, commentID); err != nil {
		t.Fatalf("set the report threshold to the open reports on %s: %v", commentID, err)
	}
	if _, err := dbmodels.New(f.env.PG.DB).AutoHideEpisodeCommentAtReportThreshold(ctx, dbmodels.AutoHideEpisodeCommentAtReportThresholdParams{
		TenantID:  f.admin.Tenant.ID,
		CommentID: commentID,
	}); err != nil {
		t.Fatalf("hide %s at the report threshold: %v", commentID, err)
	}
}

func (f commentModerationFixture) listReports(t *testing.T, req *publiraadminv1.ListCommentReportsRequest) *publiraadminv1.ListCommentReportsResponse {
	t.Helper()

	req.Tenant = f.admin.tenantContext()
	res, err := f.env.commentClient().ListCommentReports(testutil.WithBearer(context.Background(), f.admin.token()), req)
	if err != nil {
		t.Fatalf("ListCommentReports %+v: %v", req, err)
	}
	return res
}

func (f commentModerationFixture) resolveReport(
	t *testing.T,
	reportID uuid.UUID,
	resolution, reason string,
) *publiraadminv1.CommentReport {
	t.Helper()

	res, err := f.env.commentClient().ResolveCommentReport(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     f.admin.tenantContext(),
		ReportId:   reportID.String(),
		Resolution: resolution,
		Reason:     reason,
	})
	if err != nil {
		t.Fatalf("ResolveCommentReport(%s, %s): %v", reportID, resolution, err)
	}
	return res.Report
}

func commentReportIDs(reports []*publiraadminv1.CommentReport) []string {
	ids := make([]string, 0, len(reports))
	for _, report := range reports {
		ids = append(ids, report.ReportId)
	}
	return ids
}

func TestDBAdminCommentReportQueueCarriesTheCommentItIsAbout(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RQU", "report-queue.example.com")
	comment := fixture.seedComment(t, "RQUREPORTED1", "published")
	reporter := fixture.seedReporter(t, "RQUREPORT001", "rqu-reporter@report-queue.example.com", "Report Queue Reader")
	reportID := fixture.seedReport(t, comment.ID, reporter, "spoiler", "Gives away the ending.")

	queue := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open"})
	if got := commentReportIDs(queue.Reports); !slices.Equal(got, []string{reportID.String()}) {
		t.Fatalf("open report queue = %v, want %s", got, reportID)
	}

	// A report cannot be judged from the reason alone: the queue carries what
	// the reader said, who they are, and the comment in the state it is in.
	queued := queue.Reports[0]
	if queued.CommentReportReason != publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPOILER || queued.Note != "Gives away the ending." {
		t.Fatalf("queued report = (%s, %q), want the reason and the note the reader gave", queued.CommentReportReason, queued.Note)
	}
	// The console of the release before reads the reason by its name.
	if queued.Reason != "spoiler" { //nolint:staticcheck // the deprecated field is what this checks is still sent
		t.Fatalf("queued report's reason name = %q, want spoiler", queued.Reason) //nolint:staticcheck // as above
	}
	if queued.Status != "open" || queued.ResolvedAt != "" {
		t.Fatalf("queued report = (%s, %q), want open with no decision on it", queued.Status, queued.ResolvedAt)
	}
	if queued.ReporterPublicId != "RQUREPORT001" || queued.ReporterName != "Report Queue Reader" {
		t.Fatalf("reporter = (%q, %q), want the account that sent the report", queued.ReporterPublicId, queued.ReporterName)
	}
	if queued.Comment.GetPublicId() != comment.PublicID || queued.Comment.GetBody() != comment.Body {
		t.Fatalf("reported comment = (%q, %q), want %q", queued.Comment.GetPublicId(), queued.Comment.GetBody(), comment.PublicID)
	}
	if queued.Comment.GetAuthorPublicId() != fixture.readerPublicID {
		t.Fatalf("comment author = %q, want %q", queued.Comment.GetAuthorPublicId(), fixture.readerPublicID)
	}
	if queued.Comment.GetAuthorIsStaff() {
		t.Fatal("reported comment author_is_staff = true, want false for a reader's comment")
	}
	if queued.Comment.GetEpisodePublicId() != fixture.episode.PublicID || queued.Comment.GetSeriesPublicId() != fixture.series.PublicID {
		t.Fatalf("comment episode/series = %q/%q, want %q/%q",
			queued.Comment.GetEpisodePublicId(), queued.Comment.GetSeriesPublicId(), fixture.episode.PublicID, fixture.series.PublicID)
	}
	if queued.Comment.GetOpenReportCount() != 1 {
		t.Fatalf("open report count = %d, want 1", queued.Comment.GetOpenReportCount())
	}
	// Nothing removed this comment, so the queue says as much rather than
	// leaving staff to assume the threshold got there first.
	if queued.Comment.GetHiddenReason() != "" {
		t.Fatalf("hidden reason = %q, want empty on a comment nothing removed", queued.Comment.GetHiddenReason())
	}
}

func TestDBAdminCommentReportSaysTheCommentAuthorIsStaff(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RAS", "report-author-staff.example.com")
	comment := fixture.seedCommentBy(t, fixture.admin.User.ID, fixture.episode.ID, "RASSTAFF0001", "published")
	reportID := fixture.seedReport(t, comment.ID, fixture.reader, "abuse", "")

	queue := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open"})
	if got := commentReportIDs(queue.Reports); !slices.Equal(got, []string{reportID.String()}) {
		t.Fatalf("open report queue = %v, want %s", got, reportID)
	}
	if !queue.Reports[0].Comment.GetAuthorIsStaff() {
		t.Fatal("queued report comment author_is_staff = false, want true for a staff account's comment")
	}

	resolved := fixture.resolveReport(t, reportID, "rejected", "")
	if !resolved.Comment.GetAuthorIsStaff() {
		t.Fatal("resolved report comment author_is_staff = false, want true for a staff account's comment")
	}
}

func TestDBAdminResolvingAReportLeavesTheCommentAlone(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RRS", "report-resolve.example.com")
	comment := fixture.seedComment(t, "RRSREPORTED1", "published")
	first := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RRSREPORT001", "rrs-reporter-1@report-resolve.example.com", "Reader One"),
		"spam", "")
	second := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RRSREPORT002", "rrs-reporter-2@report-resolve.example.com", "Reader Two"),
		"abuse", "")

	resolved := fixture.resolveReport(t, first, "resolved", "Agreed, this is advertising.")
	if resolved.Status != "resolved" || resolved.ResolvedAt == "" {
		t.Fatalf("decided report = (%s, %q), want resolved with a timestamp", resolved.Status, resolved.ResolvedAt)
	}
	// Agreeing with a report is not the same act as removing what it is about,
	// so the comment is exactly where it was; only the counter follows.
	if resolved.Comment.GetStatus() != "published" || resolved.Comment.GetHiddenAt() != "" {
		t.Fatalf("comment after a resolution = (%s, %q), want it published and untouched",
			resolved.Comment.GetStatus(), resolved.Comment.GetHiddenAt())
	}
	if resolved.Comment.GetOpenReportCount() != 1 {
		t.Fatalf("open report count after one decision = %d, want 1", resolved.Comment.GetOpenReportCount())
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_report_resolved", comment.PublicID, "Agreed, this is advertising."); got != 1 {
		t.Fatalf("comment_report_resolved audit rows = %d, want 1", got)
	}

	rejected := fixture.resolveReport(t, second, "rejected", "")
	if rejected.Status != "rejected" {
		t.Fatalf("second decision = %s, want rejected", rejected.Status)
	}
	if rejected.Comment.GetOpenReportCount() != 0 {
		t.Fatalf("open report count once every report is decided = %d, want 0", rejected.Comment.GetOpenReportCount())
	}
	if got := env.auditRowCount(t, fixture.admin.Tenant.ID, "comment_report_rejected", comment.PublicID, ""); got != 1 {
		t.Fatalf("comment_report_rejected audit rows = %d, want 1", got)
	}

	// A decision is made once. The second attempt is refused rather than
	// overwriting the moderator who got there first.
	_, err := env.commentClient().ResolveCommentReport(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     fixture.admin.tenantContext(),
		ReportId:   first.String(),
		Resolution: "rejected",
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ResolveCommentReport on a decided report error = %v, want failed_precondition", err)
	}
}

func TestDBAdminRejectingEveryReportLeavesAnAutomaticRemovalInPlace(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RAU", "report-auto.example.com")
	comment := fixture.seedComment(t, "RAUREPORTED1", "published")
	first := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RAUREPORT001", "rau-reporter-1@report-auto.example.com", "Reader One"),
		"abuse", "")
	second := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RAUREPORT002", "rau-reporter-2@report-auto.example.com", "Reader Two"),
		"abuse", "")
	fixture.hideCommentAutomatically(t, comment.ID)

	// The queue says which kind of removal is in force, because the two are
	// acted on differently: one is a decision staff made, the other one they
	// are being asked to review.
	queued := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open"}).Reports
	if len(queued) != 2 {
		t.Fatalf("open reports = %d, want 2", len(queued))
	}
	if queued[0].Comment.GetHiddenReason() != "auto_reports" {
		t.Fatalf("hidden reason = %q, want auto_reports", queued[0].Comment.GetHiddenReason())
	}

	fixture.resolveReport(t, first, "rejected", "")
	last := fixture.resolveReport(t, second, "rejected", "")

	// Disagreeing with every report is not the same decision as putting the
	// comment back: the removal stands until someone restores it by name.
	if last.Comment.GetStatus() != "hidden" || last.Comment.GetHiddenReason() != "auto_reports" {
		t.Fatalf("comment after every report was rejected = (%s, %q), want it still removed",
			last.Comment.GetStatus(), last.Comment.GetHiddenReason())
	}
	if last.Comment.GetOpenReportCount() != 0 {
		t.Fatalf("open report count = %d, want 0", last.Comment.GetOpenReportCount())
	}
}

func TestDBAdminRestoringACommentClearsTheReportsThatRemovedIt(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RRE", "report-restore.example.com")
	comment := fixture.seedComment(t, "RREREPORTED1", "published")
	fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RREREPORT001", "rre-reporter-1@report-restore.example.com", "Reader One"),
		"abuse", "")
	fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RREREPORT002", "rre-reporter-2@report-restore.example.com", "Reader Two"),
		"spam", "")
	fixture.hideCommentAutomatically(t, comment.ID)

	restored, err := env.commentClient().RestoreComment(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.RestoreCommentRequest{
		Tenant:    fixture.admin.tenantContext(),
		CommentId: comment.ID.String(),
		Reason:    "Read it in full; it is within the rules.",
	})
	if err != nil {
		t.Fatalf("RestoreComment: %v", err)
	}
	// Putting the comment back is staff saying it stands, so the reports
	// against it do not: leaving them open would let the very same reports
	// carry it past the removal threshold again straight away.
	if restored.Comment.Status != "published" || restored.Comment.OpenReportCount != 0 {
		t.Fatalf("restored comment = (%s, %d open reports), want it published with the counter reset",
			restored.Comment.Status, restored.Comment.OpenReportCount)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM episode_comment_reports WHERE comment_id = $1 AND status = 'open'", comment.ID,
	); got != 0 {
		t.Fatalf("open report rows after the restore = %d, want 0", got)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM episode_comment_reports WHERE comment_id = $1 AND status = 'rejected' AND resolved_at IS NOT NULL", comment.ID,
	); got != 2 {
		t.Fatalf("rejected report rows after the restore = %d, want both of them decided", got)
	}

	// Every report is decided, so there is nothing left in the queue to work.
	if got := commentReportIDs(fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open"}).Reports); len(got) != 0 {
		t.Fatalf("open queue after the restore = %v, want it empty", got)
	}
	if got := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "rejected"}).Reports; len(got) != 2 {
		t.Fatalf("rejected queue after the restore = %d reports, want 2", len(got))
	}
}

func TestDBAdminListCommentReportsFiltersAndPages(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RPG", "report-paging.example.com")
	comment := fixture.seedComment(t, "RPGREPORTED1", "published")
	first := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RPGREPORT001", "rpg-reporter-1@report-paging.example.com", "Reader One"),
		"spam", "")
	second := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RPGREPORT002", "rpg-reporter-2@report-paging.example.com", "Reader Two"),
		"abuse", "")
	third := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RPGREPORT003", "rpg-reporter-3@report-paging.example.com", "Reader Three"),
		"other", "Off topic.")

	// One comment, three reports, three rows: a report is what staff decide on,
	// so each of them is its own entry in the queue.
	all := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{})
	if got := commentReportIDs(all.Reports); !slices.Equal(got, []string{third.String(), second.String(), first.String()}) {
		t.Fatalf("unfiltered queue = %v, want all three newest first", got)
	}

	fixture.resolveReport(t, first, "resolved", "")
	if got := commentReportIDs(fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open"}).Reports); !slices.Equal(got, []string{third.String(), second.String()}) {
		t.Fatalf("open queue = %v, want the two still waiting", got)
	}
	if got := commentReportIDs(fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "resolved"}).Reports); !slices.Equal(got, []string{first.String()}) {
		t.Fatalf("resolved queue = %v, want %s", got, first)
	}

	page := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Limit: 1})
	if got := commentReportIDs(page.Reports); !slices.Equal(got, []string{third.String()}) {
		t.Fatalf("first page = %v, want %s", got, third)
	}
	if page.NextToken == "" || page.PreviousToken != "" {
		t.Fatalf("first page tokens = (%q, %q), want a next token only", page.PreviousToken, page.NextToken)
	}
	next := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Limit: 1, Token: page.NextToken})
	if got := commentReportIDs(next.Reports); !slices.Equal(got, []string{second.String()}) {
		t.Fatalf("second page = %v, want %s", got, second)
	}
	back := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Limit: 1, Token: next.PreviousToken})
	if got := commentReportIDs(back.Reports); !slices.Equal(got, []string{third.String()}) {
		t.Fatalf("page back = %v, want %s", got, third)
	}

	// A filtered queue pages within itself, and its tokens name that queue alone.
	openPage := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open", Limit: 1})
	if got := commentReportIDs(openPage.Reports); !slices.Equal(got, []string{third.String()}) {
		t.Fatalf("first open page = %v, want %s", got, third)
	}
	openNext := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open", Limit: 1, Token: openPage.NextToken})
	if got := commentReportIDs(openNext.Reports); !slices.Equal(got, []string{second.String()}) {
		t.Fatalf("second open page = %v, want %s", got, second)
	}
	openBack := fixture.listReports(t, &publiraadminv1.ListCommentReportsRequest{Status: "open", Limit: 1, Token: openNext.PreviousToken})
	if got := commentReportIDs(openBack.Reports); !slices.Equal(got, []string{third.String()}) {
		t.Fatalf("open page back = %v, want %s", got, third)
	}

	recovery := pagination.NewListKey("created_at_desc").
		Value("status", "open").
		EncodeTimeUUIDRecovery(pagination.Backward, time.Now().UTC(), uuid.Must(uuid.NewV7()))
	for _, test := range []struct {
		token  string
		status string
	}{
		{token: openPage.NextToken, status: ""},
		{token: openPage.NextToken, status: "resolved"},
		{token: page.NextToken, status: "open"},
		{token: recovery, status: "rejected"},
	} {
		_, err := env.commentClient().ListCommentReports(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ListCommentReportsRequest{
			Tenant: fixture.admin.tenantContext(),
			Status: test.status,
			Token:  test.token,
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ListCommentReports status=%q with another filter's token error = %v, want invalid_argument", test.status, err)
		}
	}
}

func TestDBAdminCommentReportsStopAtTheTenantBoundary(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	mine := newCommentModerationFixture(t, env, "ROW", "report-own.example.com")
	theirs := newCommentModerationFixture(t, env, "ROT", "report-other.example.com")

	mineComment := mine.seedComment(t, "ROWREPORTED1", "published")
	mine.seedReport(t,
		mineComment.ID,
		mine.seedReporter(t, "ROWREPORT001", "row-reporter@report-own.example.com", "Own Reader"),
		"spam", "")
	theirComment := theirs.seedComment(t, "ROTREPORTED1", "published")
	foreign := theirs.seedReport(t,
		theirComment.ID,
		theirs.seedReporter(t, "ROTREPORT001", "rot-reporter@report-other.example.com", "Other Reader"),
		"spam", "")

	if got := len(mine.listReports(t, &publiraadminv1.ListCommentReportsRequest{}).Reports); got != 1 {
		t.Fatalf("queue = %d reports, want only this tenant's", got)
	}

	// Naming another tenant's report is not found rather than forbidden.
	_, err := env.commentClient().ResolveCommentReport(testutil.WithBearer(context.Background(), mine.admin.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     mine.admin.tenantContext(),
		ReportId:   foreign.String(),
		Resolution: "resolved",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ResolveCommentReport on another tenant's report error = %v, want not_found", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_comment_reports WHERE id = $1 AND status = 'open'", foreign); got != 1 {
		t.Fatalf("the other tenant's report = %d open rows, want it untouched", got)
	}
}

func TestDBAdminCommentReportsRejectInvalidArguments(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RIV", "report-invalid.example.com")
	comment := fixture.seedComment(t, "RIVREPORTED1", "published")
	reportID := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RIVREPORT001", "riv-reporter@report-invalid.example.com", "Reader"),
		"spam", "")
	client := env.commentClient()

	if _, err := client.ListCommentReports(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ListCommentReportsRequest{
		Tenant: fixture.admin.tenantContext(),
		Status: "closed",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListCommentReports with an unknown status error = %v, want invalid_argument", err)
	}

	// Which way the decision went is the whole content of the call, so neither
	// an empty resolution nor the state the report is already in is accepted.
	for _, resolution := range []string{"", "open", "dismissed"} {
		if _, err := client.ResolveCommentReport(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ResolveCommentReportRequest{
			Tenant:     fixture.admin.tenantContext(),
			ReportId:   reportID.String(),
			Resolution: resolution,
		}); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ResolveCommentReport with resolution %q error = %v, want invalid_argument", resolution, err)
		}
	}

	if _, err := client.ResolveCommentReport(testutil.WithBearer(context.Background(), fixture.admin.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     fixture.admin.tenantContext(),
		ReportId:   "not-an-identifier",
		Resolution: "resolved",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ResolveCommentReport with a malformed report id error = %v, want invalid_argument", err)
	}
}

// Deciding a report is an editor's work: an auditor reads the reports and
// cannot settle one.
func TestDBAdminCommentReportsRequireTheEditorRole(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := newCommentModerationFixture(t, env, "RRO", "report-role.example.com")
	comment := fixture.seedComment(t, "RROREPORTED1", "published")
	reportID := fixture.seedReport(t,
		comment.ID,
		fixture.seedReporter(t, "RROREPORT001", "rro-reporter@report-role.example.com", "Reader"),
		"spam", "")
	editor := fixture.admin.as(env.PG.SeedTenantUser(t, fixture.admin.Tenant.ID, "RROEDITOR001", "editor@report-role.example.com", "Editor", auth.RoleTenantEditor))
	auditor := fixture.admin.as(env.PG.SeedTenantUser(t, fixture.admin.Tenant.ID, "RROAUDITOR01", "auditor@report-role.example.com", "Auditor", auth.RoleTenantAuditor))
	client := env.commentClient()

	listed, err := client.ListCommentReports(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.ListCommentReportsRequest{
		Tenant: auditor.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListCommentReports as an auditor: %v", err)
	}
	if got := len(listed.Reports); got != 1 {
		t.Fatalf("reports listed to an auditor = %d, want 1", got)
	}
	if _, err := client.ResolveCommentReport(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     auditor.tenantContext(),
		ReportId:   reportID.String(),
		Resolution: "resolved",
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ResolveCommentReport as an auditor error = %v, want permission_denied", err)
	}

	if _, err := client.ResolveCommentReport(testutil.WithBearer(context.Background(), editor.token()), &publiraadminv1.ResolveCommentReportRequest{
		Tenant:     editor.tenantContext(),
		ReportId:   reportID.String(),
		Resolution: "resolved",
	}); err != nil {
		t.Fatalf("ResolveCommentReport as an editor: %v", err)
	}
}
