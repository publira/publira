package adminapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// commentChangeAuditFixture is a tenant with a moderator and one comment for
// each moderation action: a pending one to approve, a published one to hide,
// a removed one to restore, and a reported one whose report to resolve.
type commentChangeAuditFixture struct {
	commentModerationFixture
	approved dbmodels.EpisodeComment
	hidden   dbmodels.EpisodeComment
	restored dbmodels.EpisodeComment
	reported dbmodels.EpisodeComment
	report   uuid.UUID
}

func newCommentChangeAuditFixture(t *testing.T) *commentChangeAuditFixture {
	t.Helper()

	f := &commentChangeAuditFixture{commentModerationFixture: newCommentModerationFixture(t, newChangeAuditDBEnv(t), "CAU", "comment-audit.example.com")}
	f.approved = f.seedComment(t, "CAUAPPROVE01", "pending")
	f.hidden = f.seedComment(t, "CAUHIDE00001", "published")
	f.restored = f.seedComment(t, "CAURESTORE01", "published")
	reporter := f.seedReporter(t, "CAUREPORTER1", "reporter@comment-audit.example.com", "Reporter")
	f.seedReport(t, f.restored.ID, reporter, "abuse", "")
	f.hideCommentAutomatically(t, f.restored.ID)
	f.reported = f.seedComment(t, "CAUREPORTED1", "published")
	f.report = f.seedReport(t, f.reported.ID, reporter, "spoiler", "")
	return f
}

// moderateAll takes each moderation action and answers each RPC's error by
// its name.
func (f *commentChangeAuditFixture) moderateAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.commentClient()
	errs := map[string]error{}
	_, errs["ApproveComment"] = client.ApproveComment(ctx, &publiraadminv1.ApproveCommentRequest{Tenant: tenant, CommentId: f.approved.ID.String()})
	_, errs["HideComment"] = client.HideComment(ctx, &publiraadminv1.HideCommentRequest{Tenant: tenant, CommentId: f.hidden.ID.String(), Reason: "Spoils the ending."})
	_, errs["RestoreComment"] = client.RestoreComment(ctx, &publiraadminv1.RestoreCommentRequest{Tenant: tenant, CommentId: f.restored.ID.String()})
	_, errs["ResolveCommentReport"] = client.ResolveCommentReport(ctx, &publiraadminv1.ResolveCommentReportRequest{Tenant: tenant, ReportId: f.report.String(), Resolution: commentReportStatusResolved})
	return errs
}

// Every moderation action lands its entry with nothing from the recorder.
func TestDBCommentModerationWritesItsEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newCommentChangeAuditFixture(t)
	for name, err := range f.moderateAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "comment_approved", f.approved.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "comment_hidden", f.hidden.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "comment_restored", f.restored.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "comment_report_resolved", f.reported.PublicID)
}

// A moderation action whose entry cannot be written changes nothing.
func TestDBCommentModerationRollsBackWhenItsEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newCommentChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.moderateAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		id    uuid.UUID
	}{
		{"SELECT count(*) FROM episode_comments WHERE id = $1 AND status = 'pending'", f.approved.ID},
		{"SELECT count(*) FROM episode_comments WHERE id = $1 AND status = 'published'", f.hidden.ID},
		{"SELECT count(*) FROM episode_comments WHERE id = $1 AND status = 'hidden'", f.restored.ID},
		{"SELECT count(*) FROM episode_comment_reports WHERE id = $1 AND status = 'open'", f.report},
	} {
		if got := f.env.countRows(t, row.query, row.id); got != 1 {
			t.Errorf("%s = %d, want the row unchanged", row.query, got)
		}
	}
}
