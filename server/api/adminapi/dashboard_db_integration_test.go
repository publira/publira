package adminapi

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Published series counts what readers can see now: a series scheduled for a
// later time is left out until then, and so is a draft.
func TestDBDashboardCountsOnlySeriesPublishedByNow(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "DASHPB", "dashpb.example.com", "Dashboard", "DASHPBADMIN1", "admin@dashpb.example.com")
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER001", Title: "Published", Published: true})
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER002", Title: "Scheduled", Published: true, PublishedAt: time.Now().Add(7 * 24 * time.Hour)})
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER003", Title: "Draft"})

	dashboard, err := env.dashboardClient().GetDashboard(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.GetDashboardRequest{
		Tenant: admin.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetDashboard: %v", err)
	}
	if got := dashboard.Stats.PublishedSeriesCount; got != 1 {
		t.Fatalf("published series = %d, want 1", got)
	}
}

// setReviewState stores the review state of an episode's listing directly.
func (e *adminDBEnv) setReviewState(t *testing.T, episode testutil.Episode, state string) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `UPDATE episode_listings SET review_state = $1 WHERE episode_id = $2`, state, episode.ID); err != nil {
		t.Fatalf("set the review state of %s to %q: %v", episode.PublicID, state, err)
	}
}

// dashboardQueueRow is a DashboardQueueItem as a comparable value.
type dashboardQueueRow struct {
	seriesPublicID, seriesTitle   string
	episodePublicID, episodeTitle string
	status, scheduledAt           string
	reviewState                   publirattypesv1.EpisodeReviewState
}

// The dashboard counts and queues the episodes of the tenant that asks and no
// other's. Each figure of the first tenant differs from the rest, so a count
// that reads another status answers a different number, and the second tenant
// holds an episode of every status, scheduled before the first tenant's, that
// would lead the queue.
func TestDBDashboardShowsOnlyTheTenantsOwnCatalog(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	mine, other := seedTwoTenants(t, env)
	base := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second)

	otherSeries := env.PG.SeedSeries(t, other.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHBSER0001", Title: "Other Series", Published: true})
	env.PG.SeedEpisode(t, other.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "DASHBPUB0001", Title: "Other Published", Status: testutil.EpisodeStatusPublished})
	env.setReviewState(t, env.PG.SeedEpisode(t, other.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{
		PublicID: "DASHBSCH0001", Title: "Other Scheduled", Status: testutil.EpisodeStatusScheduled, ScheduledAt: base.Add(-24 * time.Hour),
	}), episodeReviewInReview)

	series := env.PG.SeedSeries(t, mine.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHASER0001", Title: "First Series", Published: true})
	env.PG.SeedSeries(t, mine.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHASER0002", Title: "Second Series", Published: true})
	env.PG.SeedSeries(t, mine.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHASER0003", Title: "Draft Series"})
	for i := range 3 {
		env.PG.SeedEpisode(t, mine.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: fmt.Sprintf("DASHAPUB%04d", i+1), Title: fmt.Sprintf("Published %d", i+1), Status: testutil.EpisodeStatusPublished})
	}

	// Four scheduled episodes, created in another order than they publish in,
	// lead the queue; the newest six of the seven drafts fill the rest of it.
	var want []dashboardQueueRow
	for i, days := range []int{3, 1, 4, 2} {
		scheduledAt := base.Add(time.Duration(days) * 24 * time.Hour)
		episode := env.PG.SeedEpisode(t, mine.Tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID: fmt.Sprintf("DASHASCH%04d", i+1), Title: fmt.Sprintf("Scheduled %d", i+1), Status: testutil.EpisodeStatusScheduled, ScheduledAt: scheduledAt,
		})
		row := dashboardQueueRow{
			seriesPublicID: series.PublicID, seriesTitle: "First Series",
			episodePublicID: episode.PublicID, episodeTitle: fmt.Sprintf("Scheduled %d", i+1),
			status: testutil.EpisodeStatusScheduled, scheduledAt: scheduledAt.Format(time.RFC3339),
		}
		if days == 1 {
			env.setReviewState(t, episode, episodeReviewInReview)
			row.reviewState = publirattypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW
		}
		want = append(want, row)
	}
	slices.SortFunc(want, func(a, b dashboardQueueRow) int { return cmp.Compare(a.scheduledAt, b.scheduledAt) })
	var drafts []dashboardQueueRow
	for i := range 7 {
		episode := env.PG.SeedEpisode(t, mine.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: fmt.Sprintf("DASHADRF%04d", i+1), Title: fmt.Sprintf("Draft %d", i+1), Status: testutil.EpisodeStatusDraft})
		drafts = append(drafts, dashboardQueueRow{
			seriesPublicID: series.PublicID, seriesTitle: "First Series",
			episodePublicID: episode.PublicID, episodeTitle: fmt.Sprintf("Draft %d", i+1),
			status: testutil.EpisodeStatusDraft,
		})
	}
	slices.Reverse(drafts)
	want = append(want, drafts[:6]...)

	env.PG.SeedEpisode(t, other.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "DASHBDRF0001", Title: "Other Draft", Status: testutil.EpisodeStatusDraft})

	dashboard, err := env.dashboardClient().GetDashboard(testutil.WithBearer(context.Background(), mine.token()), &publiraadminv1.GetDashboardRequest{
		Tenant: mine.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetDashboard: %v", err)
	}

	for _, count := range []struct {
		name      string
		got, want int32
	}{
		{"published series", dashboard.Stats.PublishedSeriesCount, 2},
		{"draft episodes", dashboard.Stats.DraftEpisodeCount, 7},
		{"scheduled episodes", dashboard.Stats.ScheduledEpisodeCount, 4},
		{"episodes in review", dashboard.Stats.InReviewEpisodeCount, 1},
	} {
		if count.got != count.want {
			t.Errorf("%s = %d, want %d", count.name, count.got, count.want)
		}
	}

	got := make([]dashboardQueueRow, 0, len(dashboard.Queue))
	for _, item := range dashboard.Queue {
		got = append(got, dashboardQueueRow{
			seriesPublicID: item.SeriesPublicId, seriesTitle: item.SeriesTitle,
			episodePublicID: item.EpisodePublicId, episodeTitle: item.EpisodeTitle,
			status: item.Status, scheduledAt: item.ScheduledAt, reviewState: item.ReviewState,
		})
	}
	if !slices.Equal(got, want) {
		t.Errorf("queue = %+v\nwant %+v", got, want)
	}

	// Row-level security keeps the other tenant's rows from the console's
	// connection whatever a query asks for. The superuser's bypasses it, which
	// leaves each query's own tenant condition to keep them out.
	ctx := context.Background()
	queries := dbmodels.New(env.PG.DB)
	for _, count := range []struct {
		name  string
		query func(context.Context, uuid.UUID) (int32, error)
		want  int32
	}{
		{"CountPublishedSeriesForTenant", queries.CountPublishedSeriesForTenant, 2},
		{"CountDraftEpisodesForTenant", queries.CountDraftEpisodesForTenant, 7},
		{"CountScheduledEpisodesForTenant", queries.CountScheduledEpisodesForTenant, 4},
		{"CountInReviewEpisodesForTenant", queries.CountInReviewEpisodesForTenant, 1},
	} {
		got, err := count.query(ctx, mine.Tenant.ID)
		if err != nil {
			t.Fatalf("%s: %v", count.name, err)
		}
		if got != count.want {
			t.Errorf("%s past row-level security = %d, want %d", count.name, got, count.want)
		}
	}
	rows, err := queries.ListRecentEpisodesForDashboard(ctx, dbmodels.ListRecentEpisodesForDashboardParams{TenantID: mine.Tenant.ID, Limit: 10})
	if err != nil {
		t.Fatalf("ListRecentEpisodesForDashboard: %v", err)
	}
	if !slices.EqualFunc(rows, want, func(row dbmodels.ListRecentEpisodesForDashboardRow, item dashboardQueueRow) bool {
		return row.EpisodePublicID == item.episodePublicID
	}) {
		t.Errorf("ListRecentEpisodesForDashboard past row-level security = %+v\nwant the episodes of %+v", rows, want)
	}
}

// A review state a later release added fails the dashboard rather than
// reading as an episode outside review.
func TestDBDashboardRefusesAReviewStateItDoesNotKnow(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "DASHRV", "dashrv.example.com", "Dashboard", "DASHRVADMIN1", "admin@dashrv.example.com")
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHRVSER001", Title: "Series", Published: true})
	episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "DASHRVEP0001", Title: "Episode", Status: testutil.EpisodeStatusDraft})
	if _, err := env.PG.DB.ExecContext(context.Background(), `ALTER TABLE episode_listings DROP CONSTRAINT episode_listings_review_state_check`); err != nil {
		t.Fatalf("drop episode_listings_review_state_check: %v", err)
	}
	env.setReviewState(t, episode, "escalated")

	_, err := env.dashboardClient().GetDashboard(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.GetDashboardRequest{
		Tenant: admin.tenantContext(),
	})
	assertConnectCode(t, "GetDashboard over a review state this build does not know", err, connect.CodeInternal)
}
