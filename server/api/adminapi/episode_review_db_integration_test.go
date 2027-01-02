package adminapi

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/testutil"
)

// episodeReviewFixture is a tenant that requires review, its Tenant admin, an
// Editor, and a draft episode of a published series.
type episodeReviewFixture struct {
	admin     adminDBTenant
	editor    adminDBTenant
	auditor   adminDBTenant
	seriesID  uuid.UUID
	episodeID string
	publicID  string
}

func (e *adminDBEnv) seedEpisodeReviewFixture(t *testing.T, prefix string) episodeReviewFixture {
	t.Helper()

	admin := e.seedTenantWithAdmin(t, prefix, strings.ToLower(prefix)+".example.com", "Review "+prefix, prefix+"ADMIN1", "admin@"+prefix+".example.com")
	editor := admin.as(e.PG.SeedTenantUser(t, admin.Tenant.ID, prefix+"EDIT01", "editor@"+prefix+".example.com", "Editor", auth.RoleTenantEditor))
	auditor := admin.as(e.PG.SeedTenantUser(t, admin.Tenant.ID, prefix+"AUDIT1", "auditor@"+prefix+".example.com", "Auditor", auth.RoleTenantAuditor))
	series := e.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: prefix + "SER001", Title: "Series", Published: true})
	episode := e.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: prefix + "EP0001", Title: "Episode", Status: testutil.EpisodeStatusDraft})
	return episodeReviewFixture{admin: admin, editor: editor, auditor: auditor, seriesID: series.ID, episodeID: episode.ID.String(), publicID: episode.PublicID}
}

func (e *adminDBEnv) setEpisodeReviewRequired(t *testing.T, admin adminDBTenant, required bool) {
	t.Helper()
	res, err := e.tenantSettingsClient().UpdateTenantEpisodeReviewSettings(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UpdateTenantEpisodeReviewSettingsRequest{
		Tenant:                admin.tenantContext(),
		EpisodeReviewRequired: required,
	})
	if err != nil {
		t.Fatalf("UpdateTenantEpisodeReviewSettings: %v", err)
	}
	if res.EpisodeReviewRequired != required {
		t.Fatalf("episode_review_required = %v, want %v", res.EpisodeReviewRequired, required)
	}
}

// reviewsToNotify is the round each pending event of eventType names, in the
// order of their ids, which is the order the rounds were opened in.
func (e *adminDBEnv) reviewsToNotify(t *testing.T, eventType string) []string {
	t.Helper()
	ids := []string{}
	for _, event := range e.pendingOutboxEvents(t, eventType) {
		var payload outbox.EpisodeReviewNotificationPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode %s: %v", eventType, err)
		}
		ids = append(ids, payload.ReviewID)
	}
	slices.Sort(ids)
	return ids
}

func (e *adminDBEnv) dashboardClient() publiraadminv1connect.AdminDashboardServiceClient {
	return publiraadminv1connect.NewAdminDashboardServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func reviewState(t *testing.T, episode *publiratypesv1.Episode) publiratypesv1.EpisodeReviewState {
	t.Helper()
	if episode.GetReview() == nil {
		return publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_UNSPECIFIED
	}
	return episode.GetReview().GetState()
}

// One episode through every step: saved with a time, sent back with a
// comment, submitted again, approved, and edited after it was approved. The
// time is kept throughout, each step is in the audit log, and the rounds read
// back in order with their comments.
func TestDBEpisodeReviewRoundsFromSubmissionToApproval(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVFLW")
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()
	scheduledAt := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second).Format(time.RFC3339)

	scheduled, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: scheduledAt,
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	if scheduled.Episode.Status != "scheduled" || reviewState(t, scheduled.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW {
		t.Fatalf("saved episode = %s, %v, want scheduled and in review", scheduled.Episode.Status, scheduled.Episode.Review)
	}

	if _, err := series.SubmitEpisodeForReview(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.SubmitEpisodeForReviewRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID,
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SubmitEpisodeForReview while in review: code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if _, err := series.ApproveEpisode(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID,
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ApproveEpisode as an Editor: code = %v, want permission_denied", connect.CodeOf(err))
	}
	if _, err := series.ReturnEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ReturnEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Comment: "  ",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ReturnEpisode without a comment: code = %v, want invalid_argument", connect.CodeOf(err))
	}

	returned, err := series.ReturnEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ReturnEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Comment: "The speech bubble on page 4 is cut off.",
	})
	if err != nil {
		t.Fatalf("ReturnEpisode: %v", err)
	}
	if reviewState(t, returned.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_RETURNED ||
		returned.Episode.Review.Comment != "The speech bubble on page 4 is cut off." ||
		returned.Episode.ScheduledAt != scheduledAt || returned.Episode.Status != "scheduled" {
		t.Fatalf("returned episode = %s at %s, %v, want scheduled at %s and returned with the comment", returned.Episode.Status, returned.Episode.ScheduledAt, returned.Episode.Review, scheduledAt)
	}
	events := env.pendingOutboxEvents(t, outbox.EventTypeEpisodeReviewReturnedNotification)
	if len(events) != 1 {
		t.Fatalf("returned notifications = %d, want 1", len(events))
	}
	var payload outbox.EpisodeReviewNotificationPayload
	if err := json.Unmarshal(events[0].Payload, &payload); err != nil {
		t.Fatalf("decode the returned notification: %v", err)
	}
	if payload.TenantID != f.admin.Tenant.ID.String() || payload.ReviewID == "" {
		t.Fatalf("returned notification payload = %+v", payload)
	}

	resubmitted, err := series.SubmitEpisodeForReview(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.SubmitEpisodeForReviewRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("SubmitEpisodeForReview: %v", err)
	}
	if reviewState(t, resubmitted.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW {
		t.Fatalf("resubmitted episode review = %v, want in review", resubmitted.Episode.Review)
	}

	approved, err := series.ApproveEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	if reviewState(t, approved.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED || approved.Episode.Status != "scheduled" {
		t.Fatalf("approved episode = %s, %v, want scheduled and approved", approved.Episode.Status, approved.Episode.Review)
	}

	// Saving the time it was approved at changes nothing a review looks at.
	if res, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: scheduledAt,
	}); err != nil || reviewState(t, res.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED {
		t.Fatalf("resaving the approved time: %v, %v, want it still approved", err, res.GetEpisode().GetReview())
	}

	edited, err := series.UpdateEpisodeTitle(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, Title: "Episode, revised",
	})
	if err != nil {
		t.Fatalf("UpdateEpisodeTitle: %v", err)
	}
	if reviewState(t, edited.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW {
		t.Fatalf("edited episode review = %v, want it back in review", edited.Episode.Review)
	}

	rounds, err := series.ListEpisodeReviews(testutil.WithBearer(ctx, f.auditor.token()), &publiraadminv1.ListEpisodeReviewsRequest{
		Tenant: f.auditor.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("ListEpisodeReviews: %v", err)
	}
	want := []struct {
		state     publiratypesv1.EpisodeReviewState
		submitter string
		decider   string
		comment   string
	}{
		{publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_RETURNED, f.editor.User.PublicID, f.admin.User.PublicID, "The speech bubble on page 4 is cut off."},
		{publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED, f.editor.User.PublicID, f.admin.User.PublicID, ""},
		{publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW, f.editor.User.PublicID, "", ""},
	}
	if len(rounds.Rounds) != len(want) {
		t.Fatalf("rounds = %v, want %d", rounds.Rounds, len(want))
	}
	for i, round := range rounds.Rounds {
		if round.State != want[i].state || round.SubmittedByUserPublicId != want[i].submitter ||
			round.DecidedByUserPublicId != want[i].decider || round.Comment != want[i].comment {
			t.Fatalf("rounds[%d] = %v, want %+v", i, round, want[i])
		}
	}

	// Each of the three rounds opened owes the Tenant admins one notice, and the
	// one approved owes its submitter one, each naming its own round.
	for eventType, wantRounds := range map[string][]int{
		outbox.EventTypeEpisodeReviewSubmittedNotification: {0, 1, 2},
		outbox.EventTypeEpisodeReviewReturnedNotification:  {0},
		outbox.EventTypeEpisodeReviewApprovedNotification:  {1},
	} {
		want := make([]string, 0, len(wantRounds))
		for _, i := range wantRounds {
			want = append(want, rounds.Rounds[i].Id)
		}
		if got := env.reviewsToNotify(t, eventType); !slices.Equal(got, want) {
			t.Fatalf("%s rounds = %v, want %v", eventType, got, want)
		}
	}

	for action, wantCount := range map[string]int{
		"episode_review_submitted": 3,
		"episode_review_returned":  1,
		"episode_review_approved":  1,
	} {
		if got := env.countRows(t,
			"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND target_type = 'episode' AND target_id = $3",
			f.admin.Tenant.ID, action, f.publicID); got != wantCount {
			t.Fatalf("%s entries = %d, want %d", action, got, wantCount)
		}
	}

	inReview, err := series.ListEpisodes(testutil.WithBearer(ctx, f.auditor.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant: f.auditor.tenantContext(), SeriesId: env.seriesID(t, "REVFLWSER001"), ReviewState: publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW,
	})
	if err != nil {
		t.Fatalf("ListEpisodes in review: %v", err)
	}
	if len(inReview.Episodes) != 1 || inReview.Episodes[0].Id != f.episodeID {
		t.Fatalf("episodes in review = %v, want the edited one", inReview.Episodes)
	}
	approvedList, err := series.ListEpisodes(testutil.WithBearer(ctx, f.auditor.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant: f.auditor.tenantContext(), SeriesId: env.seriesID(t, "REVFLWSER001"), ReviewState: publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED,
	})
	if err != nil {
		t.Fatalf("ListEpisodes approved: %v", err)
	}
	if len(approvedList.Episodes) != 0 {
		t.Fatalf("approved episodes = %v, want none", approvedList.Episodes)
	}
}

// With review on, a time that has passed is saved for review rather than
// published, and the approval of an episode whose time has passed publishes
// it at once.
func TestDBApprovingAnEpisodeWhoseTimeHasPassedPublishesIt(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVPST")
	env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, uuid.MustParse(f.episodeID), 1)
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()

	saved, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	if saved.Episode.Status != "scheduled" || reviewState(t, saved.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW {
		t.Fatalf("saved episode = %s, %v, want scheduled and in review", saved.Episode.Status, saved.Episode.Review)
	}

	approved, err := series.ApproveEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Comment: "Looks good.",
	})
	if err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	if approved.Episode.Status != "published" || approved.Episode.PublishedAt == "" {
		t.Fatalf("approved episode = %s at %q, want published", approved.Episode.Status, approved.Episode.PublishedAt)
	}
	if approved.Episode.Review.GetComment() != "Looks good." {
		t.Fatalf("approval comment = %q, want it kept", approved.Episode.Review.GetComment())
	}
}

// The approval of an episode whose time has passed leaves it scheduled while
// it has no pages, so its followers are not told about an episode with
// nothing to read: the scheduled publication job publishes it once its first
// page is there.
func TestDBApprovingAnEpisodeWithNoPagesLeavesItScheduled(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVNOP")
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()

	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	approved, err := series.ApproveEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	if approved.Episode.Status != "scheduled" || approved.Episode.PublishedAt != "" ||
		reviewState(t, approved.Episode) != publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED {
		t.Fatalf("approved episode = %s at %q, %v, want scheduled, unpublished, and approved", approved.Episode.Status, approved.Episode.PublishedAt, approved.Episode.Review)
	}
	env.assertEpisodeWaitsForItsFirstPage(t, f.admin, f.episodeID)
}

// Turning review on puts every scheduled episode in review, so the Dashboard
// counts and names what it now holds back; a draft has no time to review.
func TestDBTurningReviewOnSubmitsTheScheduledEpisodes(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVTRN")
	series := env.PG.SeedSeries(t, f.admin.Tenant.ID, testutil.SeriesSeed{PublicID: "REVTRNSER002", Title: "Other", Published: true})
	scheduled := env.PG.SeedEpisode(t, f.admin.Tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "REVTRNEP0002", Title: "Scheduled", Status: testutil.EpisodeStatusScheduled, ScheduledAt: time.Now().Add(24 * time.Hour),
	})

	env.setEpisodeReviewRequired(t, f.admin, true)
	// Saving the setting again changes nothing, so it opens no second round.
	env.setEpisodeReviewRequired(t, f.admin, true)

	dashboard, err := env.dashboardClient().GetDashboard(testutil.WithBearer(context.Background(), f.auditor.token()), &publiraadminv1.GetDashboardRequest{
		Tenant: f.auditor.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetDashboard: %v", err)
	}
	if dashboard.Stats.InReviewEpisodeCount != 1 {
		t.Fatalf("in review = %d, want 1", dashboard.Stats.InReviewEpisodeCount)
	}
	for _, item := range dashboard.Queue {
		want := publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_UNSPECIFIED
		if item.EpisodePublicId == scheduled.PublicID {
			want = publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW
		}
		if item.ReviewState != want {
			t.Fatalf("queue item %s review state = %v, want %v", item.EpisodePublicId, item.ReviewState, want)
		}
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_reviews WHERE episode_id = $1 AND decision IS NULL AND submitted_by_user_id IS NULL", scheduled.ID); got != 1 {
		t.Fatalf("open rounds of the scheduled episode = %d, want 1 in no one's name", got)
	}
	if got := env.reviewsToNotify(t, outbox.EventTypeEpisodeReviewSubmittedNotification); len(got) != 0 {
		t.Fatalf("submitted notifications = %v, want none: the Tenant admin who turned review on knows", got)
	}
}

// With review off, submitting is refused, and saving a time opens no round.
func TestDBSubmittingIsRefusedWhileReviewIsOff(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVOFF")
	ctx := context.Background()

	saved, err := env.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	if saved.Episode.Review != nil {
		t.Fatalf("review = %v, want none while review is off", saved.Episode.Review)
	}
	if _, err := env.seriesClient().SubmitEpisodeForReview(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.SubmitEpisodeForReviewRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID,
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SubmitEpisodeForReview: code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_reviews WHERE tenant_id = $1", f.admin.Tenant.ID); got != 0 {
		t.Fatalf("rounds = %d, want none", got)
	}
}

// Taking an episode in review back to a draft withdraws its open round, and a
// return or an approval the Tenant admin makes of their own submission tells
// nobody.
func TestDBDraftWithdrawsTheOpenRoundAndADecisionOnOnesOwnSubmissionTellsNobody(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVDRF")
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()
	at := time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)

	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: at,
	}); err != nil {
		t.Fatalf("schedule: %v", err)
	}
	draft, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("back to a draft: %v", err)
	}
	if draft.Episode.Status != "draft" || draft.Episode.Review != nil {
		t.Fatalf("draft = %s, %v, want a draft with no review", draft.Episode.Status, draft.Episode.Review)
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_reviews WHERE tenant_id = $1", f.admin.Tenant.ID); got != 0 {
		t.Fatalf("rounds = %d, want the withdrawn one gone", got)
	}

	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: at,
	}); err != nil {
		t.Fatalf("schedule as the Tenant admin: %v", err)
	}
	if _, err := series.ReturnEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ReturnEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Comment: "Not yet.",
	}); err != nil {
		t.Fatalf("ReturnEpisode: %v", err)
	}
	if events := env.pendingOutboxEvents(t, outbox.EventTypeEpisodeReviewReturnedNotification); len(events) != 0 {
		t.Fatalf("returned notifications = %d, want none for one's own submission", len(events))
	}

	if _, err := series.SubmitEpisodeForReview(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.SubmitEpisodeForReviewRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	}); err != nil {
		t.Fatalf("SubmitEpisodeForReview: %v", err)
	}
	if _, err := series.ApproveEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	}); err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	if events := env.pendingOutboxEvents(t, outbox.EventTypeEpisodeReviewApprovedNotification); len(events) != 0 {
		t.Fatalf("approved notifications = %d, want none for one's own submission", len(events))
	}
}

func refusingStore() storage.Provider {
	store := &refusingStorageProvider{}
	store.refuse.Store(true)
	return store
}

// approveScheduledEpisode takes the fixture's episode through a round to its
// approval, at a time a day ahead.
func (e *adminDBEnv) approveScheduledEpisode(t *testing.T, f episodeReviewFixture) {
	t.Helper()
	ctx := context.Background()
	if _, err := e.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("schedule: %v", err)
	}
	if _, err := e.seriesClient().ApproveEpisode(testutil.WithBearer(ctx, f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	}); err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
}

func (e *adminDBEnv) storedReviewState(t *testing.T, episodeID string) string {
	t.Helper()
	var state string
	if err := e.PG.DB.QueryRowContext(context.Background(),
		"SELECT coalesce(review_state, '') FROM episode_listings WHERE episode_id = $1", episodeID).Scan(&state); err != nil {
		t.Fatalf("read the review state: %v", err)
	}
	return state
}

// Pages added to an approved episode send it back to review, and the approval
// is taken back with the first of them: an upload that fails part way leaves
// the pages it stored waiting for review, never approved, and one that stores
// no page, because the store or the audit log refused it, leaves the approval
// standing.
func TestDBUploadingPagesTakesBackTheApprovalWithTheFirstPage(t *testing.T) {
	t.Parallel()

	secondPageRefused := []*publiraadminv1.EpisodeImageUpload{
		{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG},
		{Filename: "002.png", ContentType: "image/png", Data: []byte("not an image")},
	}
	for _, tc := range []struct {
		name         string
		store        storage.Provider
		images       []*publiraadminv1.EpisodeImageUpload
		refuseAudit  bool
		wantCode     connect.Code
		wantReviewOf string
	}{
		{name: "an upload that completes", store: &recordingStorageProvider{}, wantReviewOf: "in_review"},
		{name: "an upload that fails after its first page", store: &recordingStorageProvider{}, images: secondPageRefused, wantCode: connect.CodeInvalidArgument, wantReviewOf: "in_review"},
		{name: "an upload whose store refuses the first page", store: refusingStore(), wantCode: connect.CodeInternal, wantReviewOf: "approved"},
		{name: "an upload whose first page's entry is refused", store: &recordingStorageProvider{}, refuseAudit: true, wantCode: connect.CodeInternal, wantReviewOf: "approved"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newAdminDBEnvWithStorage(t, tc.store)
			f := env.seedEpisodeReviewFixture(t, "REVUPL")
			env.setEpisodeReviewRequired(t, f.admin, true)
			env.approveScheduledEpisode(t, f)
			if tc.refuseAudit {
				env.refuseAuditEntries(t)
			}
			images := tc.images
			if images == nil {
				images = []*publiraadminv1.EpisodeImageUpload{{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG}}
			}

			_, err := env.seriesClient().UploadEpisodeImages(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.UploadEpisodeImagesRequest{
				Tenant:    f.editor.tenantContext(),
				EpisodeId: f.episodeID,
				Images:    images,
			})
			switch {
			case tc.wantCode == 0 && err != nil:
				t.Fatalf("UploadEpisodeImages: %v", err)
			case tc.wantCode != 0 && connect.CodeOf(err) != tc.wantCode:
				t.Fatalf("UploadEpisodeImages error = %v, want code %v", err, tc.wantCode)
			}
			if got := env.storedReviewState(t, f.episodeID); got != tc.wantReviewOf {
				t.Fatalf("review state = %q, want %s", got, tc.wantReviewOf)
			}
		})
	}
}

// An upload refused before it stores anything leaves the approval standing:
// nothing a reviewer would look at has changed.
func TestDBAnUploadThatStoresNothingKeepsTheApproval(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithStorage(t, &recordingStorageProvider{})
	f := env.seedEpisodeReviewFixture(t, "REVNOP")
	env.setEpisodeReviewRequired(t, f.admin, true)
	env.approveScheduledEpisode(t, f)

	if _, err := env.seriesClient().UploadEpisodeImages(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    f.editor.tenantContext(),
		EpisodeId: f.episodeID,
		Images:    []*publiraadminv1.EpisodeImageUpload{{Filename: "001.txt", ContentType: "text/plain", Data: []byte("not an image")}},
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UploadEpisodeImages error = %v, want invalid_argument", err)
	}
	if got := env.storedReviewState(t, f.episodeID); got != "approved" {
		t.Fatalf("review state = %q, want approved", got)
	}
}

// A published episode is not reviewed again, so while the tenant requires
// review only a Tenant admin changes it: an Editor's change and a catalog:write
// key's are refused and leave the episode as it was, pages included. With
// review off an Editor changes it as before.
func TestDBOnlyATenantAdminChangesAPublishedEpisodeWhileReviewIsRequired(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithStorage(t, &recordingStorageProvider{})
	f := env.seedEpisodeReviewFixture(t, "REVPUB")
	env.setEpisodeReviewRequired(t, f.admin, true)
	seriesID := env.PG.SeedSeries(t, f.admin.Tenant.ID, testutil.SeriesSeed{PublicID: "REVPUBSER002", Title: "Published series", Published: true}).ID
	published := env.PG.SeedEpisode(t, f.admin.Tenant.ID, seriesID, testutil.EpisodeSeed{PublicID: "REVPUBEP0002", Title: "Published", Status: testutil.EpisodeStatusPublished})
	episodeID := published.ID.String()
	key := createAPIKey(t, env, f.admin, publiraadminv1.ApiKeyScope_API_KEY_SCOPE_CATALOG_WRITE)
	ctx := context.Background()
	series := env.seriesClient()

	rename := func(ctx context.Context, title string) error {
		_, err := series.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{Tenant: f.admin.tenantContext(), EpisodeId: episodeID, Title: title})
		return err
	}
	upload := func(ctx context.Context) error {
		_, err := series.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
			Tenant:    f.admin.tenantContext(),
			EpisodeId: episodeID,
			Images:    []*publiraadminv1.EpisodeImageUpload{{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG}},
		})
		return err
	}

	for name, caller := range map[string]context.Context{
		"an Editor":           testutil.WithBearer(ctx, f.editor.token()),
		"a catalog:write key": testutil.WithBearer(ctx, key.Key),
	} {
		if err := rename(caller, "Renamed by "+name); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("UpdateEpisodeTitle by %s = %v, want permission_denied", name, err)
		}
		if err := upload(caller); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("UploadEpisodeImages by %s = %v, want permission_denied", name, err)
		}
	}
	if count := env.countRows(t, "SELECT count(*) FROM episode_images WHERE episode_id = $1", episodeID); count != 0 {
		t.Fatalf("pages after the refused uploads = %d, want 0", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM episode_translations WHERE episode_id = $1 AND title <> 'Published'", episodeID); count != 0 {
		t.Fatalf("titles changed by the refused renames = %d, want 0", count)
	}

	// The draft beside it is still the Editor's to change.
	if _, err := series.UpdateEpisodeTitle(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, Title: "Draft renamed by an Editor",
	}); err != nil {
		t.Fatalf("UpdateEpisodeTitle of a draft by an Editor: %v", err)
	}

	if err := rename(testutil.WithBearer(ctx, f.admin.token()), "Renamed by a Tenant admin"); err != nil {
		t.Fatalf("UpdateEpisodeTitle by a Tenant admin: %v", err)
	}
	if err := upload(testutil.WithBearer(ctx, f.admin.token())); err != nil {
		t.Fatalf("UploadEpisodeImages by a Tenant admin: %v", err)
	}
	if got := env.storedReviewState(t, episodeID); got != "" {
		t.Fatalf("review state after a Tenant admin's change = %q, want none", got)
	}

	env.setEpisodeReviewRequired(t, f.admin, false)
	if err := rename(testutil.WithBearer(ctx, f.editor.token()), "Renamed by an Editor with review off"); err != nil {
		t.Fatalf("UpdateEpisodeTitle by an Editor with review off: %v", err)
	}
}

// episodeReviewTrail is what a decision leaves in a tenant besides the
// episode itself: the audit entries and the outbox events, among them the
// notifications to followers and to the submitter.
type episodeReviewTrail struct {
	auditEntries int
	outboxEvents int
	openRounds   int
}

func (e *adminDBEnv) episodeReviewTrail(t *testing.T, tenantID uuid.UUID) episodeReviewTrail {
	t.Helper()
	return episodeReviewTrail{
		auditEntries: e.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1", tenantID),
		outboxEvents: e.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1", tenantID),
		openRounds:   e.countRows(t, "SELECT count(*) FROM episode_reviews WHERE tenant_id = $1 AND decision IS NULL", tenantID),
	}
}

// decideEpisode approves the episode, or returns it with a comment, as the
// fixture's Tenant admin in the fixture's tenant.
func (e *adminDBEnv) decideEpisode(f episodeReviewFixture, decision, episodeID string) error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	if decision == episodeReviewApproved {
		_, err := e.seriesClient().ApproveEpisode(ctx, &publiraadminv1.ApproveEpisodeRequest{
			Tenant: f.admin.tenantContext(), EpisodeId: episodeID,
		})
		return err
	}
	_, err := e.seriesClient().ReturnEpisode(ctx, &publiraadminv1.ReturnEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: episodeID, Comment: "Fix the last page.",
	})
	return err
}

// Only an episode in review is decided on. Approving one again would record a
// second approval and, for one whose time has passed, publish it again, so a
// decision on a draft, an approved, or a returned episode is refused and
// leaves no audit entry and no notification behind.
func TestDBADecisionIsRefusedForAnEpisodeOutOfReview(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVOUT")
	env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, uuid.MustParse(f.episodeID), 1)
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()

	// The fixture's episode is approved with a time that has passed, so the
	// approval publishes it and queues the notification to its followers.
	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("schedule the approved episode: %v", err)
	}
	if err := env.decideEpisode(f, episodeReviewApproved, f.episodeID); err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	if events := env.pendingOutboxEvents(t, outbox.EventTypeEpisodePublishedNotification); len(events) != 1 {
		t.Fatalf("published notifications = %d, want 1 from the approval", len(events))
	}

	returned := env.PG.SeedEpisode(t, f.admin.Tenant.ID, f.seriesID, testutil.EpisodeSeed{PublicID: "REVOUTEP0002", Title: "Returned", Status: testutil.EpisodeStatusDraft})
	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: returned.ID.String(), ScheduledAt: time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("schedule the returned episode: %v", err)
	}
	if err := env.decideEpisode(f, episodeReviewReturned, returned.ID.String()); err != nil {
		t.Fatalf("ReturnEpisode: %v", err)
	}

	draft := env.PG.SeedEpisode(t, f.admin.Tenant.ID, f.seriesID, testutil.EpisodeSeed{PublicID: "REVOUTEP0003", Title: "Draft", Status: testutil.EpisodeStatusDraft})

	before := env.episodeReviewTrail(t, f.admin.Tenant.ID)
	for _, tc := range []struct {
		name      string
		decision  string
		episodeID string
		wantState string
	}{
		{name: "approve an approved episode", decision: episodeReviewApproved, episodeID: f.episodeID, wantState: episodeReviewApproved},
		{name: "return an approved episode", decision: episodeReviewReturned, episodeID: f.episodeID, wantState: episodeReviewApproved},
		{name: "approve a returned episode", decision: episodeReviewApproved, episodeID: returned.ID.String(), wantState: episodeReviewReturned},
		{name: "return a returned episode", decision: episodeReviewReturned, episodeID: returned.ID.String(), wantState: episodeReviewReturned},
		{name: "approve a draft", decision: episodeReviewApproved, episodeID: draft.ID.String(), wantState: ""},
		{name: "return a draft", decision: episodeReviewReturned, episodeID: draft.ID.String(), wantState: ""},
	} {
		if err := env.decideEpisode(f, tc.decision, tc.episodeID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("%s: code = %v, want failed_precondition", tc.name, connect.CodeOf(err))
		}
		if got := env.storedReviewState(t, tc.episodeID); got != tc.wantState {
			t.Fatalf("%s: review state = %q, want %q", tc.name, got, tc.wantState)
		}
	}
	if after := env.episodeReviewTrail(t, f.admin.Tenant.ID); after != before {
		t.Fatalf("trail after the refused decisions = %+v, want %+v", after, before)
	}
}

// The listing says whether an episode is in review and the open round is what
// a decision closes, and a decision needs both. A round already decided under
// a listing still in review is what a concurrent decision leaves the second
// one to find; a round left open under a listing that is not in review is not
// one a Tenant admin can see waiting. Either is refused without a trace.
func TestDBADecisionNeedsTheListingInReviewAndAnOpenRound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVRND")
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := context.Background()
	series := env.seriesClient()
	at := time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)

	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: at,
	}); err != nil {
		t.Fatalf("schedule the decided episode: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx,
		"UPDATE episode_reviews SET decision = 'approved', decided_at = NOW() WHERE episode_id = $1 AND decision IS NULL", f.episodeID); err != nil {
		t.Fatalf("decide the open round: %v", err)
	}

	reopened := env.PG.SeedEpisode(t, f.admin.Tenant.ID, f.seriesID, testutil.EpisodeSeed{PublicID: "REVRNDEP0002", Title: "Reopened", Status: testutil.EpisodeStatusDraft})
	if _, err := series.UpdateEpisodePublishSchedule(testutil.WithBearer(ctx, f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: reopened.ID.String(), ScheduledAt: at,
	}); err != nil {
		t.Fatalf("schedule the returned episode: %v", err)
	}
	if err := env.decideEpisode(f, episodeReviewReturned, reopened.ID.String()); err != nil {
		t.Fatalf("ReturnEpisode: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx,
		"INSERT INTO episode_reviews (id, tenant_id, episode_id) VALUES (uuidv7(), $1, $2)", f.admin.Tenant.ID, reopened.ID); err != nil {
		t.Fatalf("open a round under the returned listing: %v", err)
	}

	before := env.episodeReviewTrail(t, f.admin.Tenant.ID)
	for _, tc := range []struct {
		name      string
		decision  string
		episodeID string
		wantState string
	}{
		{name: "approve with the round decided", decision: episodeReviewApproved, episodeID: f.episodeID, wantState: episodeReviewInReview},
		{name: "return with the round decided", decision: episodeReviewReturned, episodeID: f.episodeID, wantState: episodeReviewInReview},
		{name: "approve with the listing returned", decision: episodeReviewApproved, episodeID: reopened.ID.String(), wantState: episodeReviewReturned},
		{name: "return with the listing returned", decision: episodeReviewReturned, episodeID: reopened.ID.String(), wantState: episodeReviewReturned},
	} {
		if err := env.decideEpisode(f, tc.decision, tc.episodeID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("%s: code = %v, want failed_precondition", tc.name, connect.CodeOf(err))
		}
		if got := env.storedReviewState(t, tc.episodeID); got != tc.wantState {
			t.Fatalf("%s: review state = %q, want %q", tc.name, got, tc.wantState)
		}
	}
	if after := env.episodeReviewTrail(t, f.admin.Tenant.ID); after != before {
		t.Fatalf("trail after the refused decisions = %+v, want %+v", after, before)
	}
}

// A Tenant admin decides on the episodes of their own tenant. Another
// tenant's episode in review answers not_found, as one that does not exist
// does, and stays in review with its round open.
func TestDBADecisionIsRefusedForAnotherTenantsEpisode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVOWN")
	other := env.seedEpisodeReviewFixture(t, "REVOTH")
	env.setEpisodeReviewRequired(t, f.admin, true)
	env.setEpisodeReviewRequired(t, other.admin, true)

	if _, err := env.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), other.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: other.editor.tenantContext(), EpisodeId: other.episodeID, ScheduledAt: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("schedule the other tenant's episode: %v", err)
	}

	ownBefore := env.episodeReviewTrail(t, f.admin.Tenant.ID)
	otherBefore := env.episodeReviewTrail(t, other.admin.Tenant.ID)
	if otherBefore.openRounds != 1 {
		t.Fatalf("open rounds of the other tenant = %d, want its episode in review", otherBefore.openRounds)
	}
	for _, decision := range []string{episodeReviewApproved, episodeReviewReturned} {
		if err := env.decideEpisode(f, decision, other.episodeID); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("%s the other tenant's episode: code = %v, want not_found", decision, connect.CodeOf(err))
		}
	}
	if got := env.storedReviewState(t, other.episodeID); got != episodeReviewInReview {
		t.Fatalf("other tenant's review state = %q, want it still in review", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_listings WHERE episode_id = $1 AND status = 'scheduled'", other.episodeID); got != 1 {
		t.Fatal("other tenant's episode is no longer scheduled, want it left unpublished")
	}
	if after := env.episodeReviewTrail(t, other.admin.Tenant.ID); after != otherBefore {
		t.Fatalf("other tenant's trail = %+v, want %+v", after, otherBefore)
	}
	if after := env.episodeReviewTrail(t, f.admin.Tenant.ID); after != ownBefore {
		t.Fatalf("own tenant's trail = %+v, want %+v", after, ownBefore)
	}
}

// A round past the most the list answers pushes the oldest one out of it,
// never the latest, which is the one the episode's state comes from.
func TestDBListEpisodeReviewsAnswersTheLatestRounds(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVMAX")
	ctx := context.Background()
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO episode_reviews (id, tenant_id, episode_id, submitted_at, decision, decided_at, comment)
		SELECT uuidv7(), $1, $2, now() - make_interval(mins => $3::int - n), 'returned', now(), 'Round ' || n
		FROM generate_series(1, $3::int) AS n
	`, f.admin.Tenant.ID, f.episodeID, maxListedEpisodeReviews+1); err != nil {
		t.Fatalf("seed review rounds: %v", err)
	}

	listed, err := env.seriesClient().ListEpisodeReviews(testutil.WithBearer(ctx, f.auditor.token()), &publiraadminv1.ListEpisodeReviewsRequest{
		Tenant: f.auditor.tenantContext(), EpisodeId: f.episodeID,
	})
	if err != nil {
		t.Fatalf("ListEpisodeReviews: %v", err)
	}
	if len(listed.Rounds) != maxListedEpisodeReviews {
		t.Fatalf("rounds = %d, want %d", len(listed.Rounds), maxListedEpisodeReviews)
	}
	last := fmt.Sprintf("Round %d", maxListedEpisodeReviews+1)
	if first, final := listed.Rounds[0].Comment, listed.Rounds[len(listed.Rounds)-1].Comment; first != "Round 2" || final != last {
		t.Fatalf("rounds run from %q to %q, want from Round 2 to %s", first, final, last)
	}
}
