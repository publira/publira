package adminapi

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// submitEpisode saves the episode's time as the fixture's Editor, which submits
// it for review while its tenant requires one.
func (e *adminDBEnv) submitEpisode(t *testing.T, f episodeReviewFixture, episodeID string, at time.Time) {
	t.Helper()
	if _, err := e.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: episodeID, ScheduledAt: at.Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
}

// The tenant's episodes in review are answered in one list whichever series
// they are in, soonest first, each with the round it waits on. A draft, a
// returned, an approved, and a published episode are not, and neither is
// another tenant's.
func TestDBListEpisodesInReviewAnswersTheOpenRoundsAcrossSeries(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVLST")
	tenantID := f.admin.Tenant.ID
	second := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "REVLSTSER002", Title: "Second Series", Published: true})
	third := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "REVLSTSER003", Title: "Third Series"})
	now := time.Now().UTC().Truncate(time.Second)
	seed := func(seriesID uuid.UUID, publicID string, episode testutil.EpisodeSeed) string {
		t.Helper()
		episode.PublicID, episode.Title = publicID, publicID+" title"
		return env.PG.SeedEpisode(t, tenantID, seriesID, episode).ID.String()
	}
	draft := testutil.EpisodeSeed{Status: testutil.EpisodeStatusDraft}

	seed(third.ID, "REVLSTEP0002", testutil.EpisodeSeed{Status: testutil.EpisodeStatusScheduled, ScheduledAt: now.Add(48 * time.Hour)})
	seed(second.ID, "REVLSTEP0003", testutil.EpisodeSeed{Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-time.Hour)})
	env.setEpisodeReviewRequired(t, f.admin, true)

	env.submitEpisode(t, f, f.episodeID, now.Add(72*time.Hour))
	resubmitted := seed(second.ID, "REVLSTEP0004", draft)
	env.submitEpisode(t, f, resubmitted, now.Add(24*time.Hour))
	if err := env.decideEpisode(f, episodeReviewReturned, resubmitted); err != nil {
		t.Fatalf("return the episode to submit again: %v", err)
	}
	if _, err := env.seriesClient().SubmitEpisodeForReview(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.SubmitEpisodeForReviewRequest{
		Tenant: f.editor.tenantContext(), EpisodeId: resubmitted,
	}); err != nil {
		t.Fatalf("SubmitEpisodeForReview: %v", err)
	}
	edited := seed(second.ID, "REVLSTEP0005", draft)
	env.submitEpisode(t, f, edited, now.Add(96*time.Hour))
	if err := env.decideEpisode(f, episodeReviewApproved, edited); err != nil {
		t.Fatalf("approve the episode to edit: %v", err)
	}
	if _, err := env.seriesClient().UpdateEpisodeTitle(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: edited, Title: "Edited title",
	}); err != nil {
		t.Fatalf("UpdateEpisodeTitle: %v", err)
	}
	for publicID, decision := range map[string]string{"REVLSTEP0006": episodeReviewReturned, "REVLSTEP0007": episodeReviewApproved} {
		decided := seed(second.ID, publicID, draft)
		env.submitEpisode(t, f, decided, now.Add(24*time.Hour))
		if err := env.decideEpisode(f, decision, decided); err != nil {
			t.Fatalf("%s %s: %v", decision, publicID, err)
		}
	}
	seed(second.ID, "REVLSTEP0008", draft)

	other := env.seedEpisodeReviewFixture(t, "REVOTH")
	env.setEpisodeReviewRequired(t, other.admin, true)
	env.submitEpisode(t, other, other.episodeID, now.Add(24*time.Hour))

	res, err := env.seriesClient().ListEpisodesInReview(testutil.WithBearer(context.Background(), f.auditor.token()), &publiraadminv1.ListEpisodesInReviewRequest{
		Tenant: f.auditor.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListEpisodesInReview: %v", err)
	}
	want := []*publiraadminv1.EpisodeInReview{
		{
			SeriesPublicId: "REVLSTSER002", SeriesTitle: "Second Series", EpisodePublicId: "REVLSTEP0004", EpisodeTitle: "REVLSTEP0004 title",
			ScheduledAt:             now.Add(24 * time.Hour).Format(time.RFC3339),
			SubmittedByUserPublicId: f.editor.User.PublicID, SubmittedByName: "Editor", RoundCount: 2, ReturnedRoundCount: 1,
		},
		{
			SeriesPublicId: "REVLSTSER003", SeriesTitle: "Third Series", EpisodePublicId: "REVLSTEP0002", EpisodeTitle: "REVLSTEP0002 title",
			ScheduledAt: now.Add(48 * time.Hour).Format(time.RFC3339), RoundCount: 1,
		},
		{
			SeriesPublicId: "REVLSTSER001", SeriesTitle: "Series", EpisodePublicId: f.publicID, EpisodeTitle: "Episode",
			ScheduledAt:             now.Add(72 * time.Hour).Format(time.RFC3339),
			SubmittedByUserPublicId: f.editor.User.PublicID, SubmittedByName: "Editor", RoundCount: 1,
		},
		{
			SeriesPublicId: "REVLSTSER002", SeriesTitle: "Second Series", EpisodePublicId: "REVLSTEP0005", EpisodeTitle: "Edited title",
			ScheduledAt:             now.Add(96 * time.Hour).Format(time.RFC3339),
			SubmittedByUserPublicId: f.admin.User.PublicID, SubmittedByName: f.admin.User.Name, RoundCount: 2,
		},
	}
	if len(res.Episodes) != len(want) {
		t.Fatalf("episodes = %v, want %v", res.Episodes, want)
	}
	for i, got := range res.Episodes {
		submittedAt, err := time.Parse(time.RFC3339, got.SubmittedAt)
		if err != nil || submittedAt.Before(now.Add(-time.Minute)) || submittedAt.After(time.Now().Add(time.Minute)) {
			t.Errorf("episodes[%d] submitted at %q (%v), want the time its open round was opened", i, got.SubmittedAt, err)
		}
		want[i].SubmittedAt = got.SubmittedAt
		if !proto.Equal(got, want[i]) {
			t.Errorf("episodes[%d] = %v, want %v", i, got, want[i])
		}
	}
	if res.PreviousToken != "" || res.NextToken != "" {
		t.Fatalf("tokens = %q, %q, want none on a list that fits one page", res.PreviousToken, res.NextToken)
	}
}

// The list is paged on (scheduled time, id), so episodes set to one instant are
// neither repeated nor skipped across a page boundary, and a page emptied by
// decisions leads back to the one before it.
func TestDBListEpisodesInReviewPagesTheList(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVPAG")
	at := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second)
	episodeIDs := make(map[string]string)
	for _, episode := range []struct {
		publicID string
		at       time.Time
	}{
		{"REVPAGEP0002", at.Add(time.Hour)},
		{"REVPAGEP0003", at},
		{"REVPAGEP0004", at},
		{"REVPAGEP0005", at},
	} {
		episodeIDs[episode.publicID] = env.PG.SeedEpisode(t, f.admin.Tenant.ID, f.seriesID, testutil.EpisodeSeed{
			PublicID: episode.publicID, Status: testutil.EpisodeStatusScheduled, ScheduledAt: episode.at,
		}).ID.String()
	}
	env.setEpisodeReviewRequired(t, f.admin, true)

	list := func(token string) *publiraadminv1.ListEpisodesInReviewResponse {
		t.Helper()
		res, err := env.seriesClient().ListEpisodesInReview(testutil.WithBearer(context.Background(), f.auditor.token()), &publiraadminv1.ListEpisodesInReviewRequest{
			Tenant: f.auditor.tenantContext(), Limit: 2, Token: token,
		})
		if err != nil {
			t.Fatalf("ListEpisodesInReview: %v", err)
		}
		return res
	}
	publicIDs := func(res *publiraadminv1.ListEpisodesInReviewResponse) []string {
		ids := make([]string, 0, len(res.Episodes))
		for _, episode := range res.Episodes {
			ids = append(ids, episode.EpisodePublicId)
		}
		return ids
	}

	first := list("")
	if got := publicIDs(first); !slices.Equal(got, []string{"REVPAGEP0003", "REVPAGEP0004"}) || first.PreviousToken != "" || first.NextToken == "" {
		t.Fatalf("first page = %v (previous %q, next %q), want the first two and a next token", got, first.PreviousToken, first.NextToken)
	}
	second := list(first.NextToken)
	if got := publicIDs(second); !slices.Equal(got, []string{"REVPAGEP0005", "REVPAGEP0002"}) || second.PreviousToken == "" || second.NextToken != "" {
		t.Fatalf("second page = %v (previous %q, next %q), want the last two and a previous token", got, second.PreviousToken, second.NextToken)
	}
	back := list(second.PreviousToken)
	if got := publicIDs(back); !slices.Equal(got, []string{"REVPAGEP0003", "REVPAGEP0004"}) || back.PreviousToken != "" || back.NextToken == "" {
		t.Fatalf("page before the second = %v (previous %q, next %q), want the first page again", got, back.PreviousToken, back.NextToken)
	}

	for _, publicID := range []string{"REVPAGEP0005", "REVPAGEP0002"} {
		if err := env.decideEpisode(f, episodeReviewApproved, episodeIDs[publicID]); err != nil {
			t.Fatalf("approve %s: %v", publicID, err)
		}
	}
	emptied := list(first.NextToken)
	if len(emptied.Episodes) != 0 || emptied.PreviousToken == "" || emptied.NextToken != "" {
		t.Fatalf("emptied page = %v (previous %q, next %q), want no episodes and a way back", publicIDs(emptied), emptied.PreviousToken, emptied.NextToken)
	}
	if got := publicIDs(list(emptied.PreviousToken)); !slices.Equal(got, []string{"REVPAGEP0003", "REVPAGEP0004"}) {
		t.Fatalf("page before the emptied one = %v, want the first page again", got)
	}

	if _, err := env.seriesClient().ListEpisodesInReview(testutil.WithBearer(context.Background(), f.auditor.token()), &publiraadminv1.ListEpisodesInReviewRequest{
		Tenant: f.auditor.tenantContext(), Token: "not-a-token",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("a malformed token: error = %v, want invalid_argument", err)
	}
}

// A page is read in order from the tenant's episodes in review, in either
// direction, rather than sorted out of all it ever published.
func TestDBListEpisodesInReviewWalksTheInReviewIndex(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off; SET LOCAL enable_sort = off"); err != nil {
		t.Fatalf("disable seqscan and sort: %v", err)
	}
	for name, query := range map[string]string{
		"ascending":  dbmodels.ListEpisodesInReviewForTenantAsc,
		"descending": dbmodels.ListEpisodesInReviewForTenantDesc,
	} {
		rows, err := tx.QueryContext(ctx, "EXPLAIN (COSTS OFF) "+query, uuid.New(), nil, false, nil, 20)
		if err != nil {
			t.Fatalf("explain the %s query: %v", name, err)
		}
		var plan strings.Builder
		for rows.Next() {
			var line string
			if err := rows.Scan(&line); err != nil {
				t.Fatalf("scan the %s plan: %v", name, err)
			}
			plan.WriteString(line + "\n")
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("read the %s plan: %v", name, err)
		}
		if err := rows.Close(); err != nil {
			t.Fatalf("close the %s plan: %v", name, err)
		}
		// A bitmap scan, which loses the order, is "on" its index.
		if !strings.Contains(plan.String(), "using idx_episode_listings_tenant_in_review") {
			t.Errorf("the %s plan does not read idx_episode_listings_tenant_in_review in order:\n%s", name, plan.String())
		}
	}
}
