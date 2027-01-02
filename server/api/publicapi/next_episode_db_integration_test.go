package publicapi

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// nextEpisodeScheduledAt reads the time of the series' next episode as a client
// on surface does.
func (e *publicDBEnv) nextEpisodeScheduledAt(t *testing.T, tenant testutil.Tenant, series testutil.Series, surface publiratypesv1.ClientSurface) string {
	t.Helper()

	res, err := e.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: series.PublicID,
		Surface:  surface,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	return res.Series.NextEpisodeScheduledAt
}

// seedScheduledEpisode seeds an episode with a page that is to be published at
// scheduledAt.
func (e *publicDBEnv) seedScheduledEpisode(t *testing.T, tenantID, seriesID uuid.UUID, publicID, availability string, scheduledAt time.Time) testutil.Episode {
	t.Helper()

	episode := e.PG.SeedEpisode(t, tenantID, seriesID, testutil.EpisodeSeed{
		PublicID:     publicID,
		Status:       testutil.EpisodeStatusScheduled,
		ScheduledAt:  scheduledAt,
		Availability: availability,
	})
	e.PG.SeedEpisodeImage(t, tenantID, episode.ID, 1)
	return episode
}

func (e *publicDBEnv) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

// The series answers the time of the earliest episode still to be published,
// whatever order the episodes are in, and gives away nothing else of it.
func TestDBSeriesDetailAnswersWhenTheNextEpisodeIsScheduled(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESNEXT01", Title: "Series", Published: true})
	published := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODENXT01", Status: testutil.EpisodeStatusPublished})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODENXT02", Status: testutil.EpisodeStatusDraft})
	web := publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB

	if got := env.nextEpisodeScheduledAt(t, tenant, series, web); got != "" {
		t.Fatalf("next episode with none scheduled = %q, want none", got)
	}

	now := time.Now().UTC().Truncate(time.Second)
	later, sooner := now.Add(14*24*time.Hour), now.Add(7*24*time.Hour)
	env.seedScheduledEpisode(t, tenant.ID, series.ID, "EPISODENXT03", "", later)
	next := env.seedScheduledEpisode(t, tenant.ID, series.ID, "EPISODENXT04", "", sooner)

	// Another series of the tenant, with an episode that comes first.
	other := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESNEXT02", Title: "Other", Published: true})
	env.seedScheduledEpisode(t, tenant.ID, other.ID, "EPISODENXT05", "", now.Add(time.Hour))

	if got, want := env.nextEpisodeScheduledAt(t, tenant, series, web), apitime.Format(sooner); got != want {
		t.Fatalf("next episode = %q, want the earliest %q", got, want)
	}
	res, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(tenant), PublicId: series.PublicID, Surface: web})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	if len(res.Episodes) != 1 || res.Episodes[0].PublicId != published.PublicID {
		t.Fatalf("episodes = %v, want only the published one", res.Episodes)
	}

	env.exec(t, "UPDATE episode_listings SET status = 'draft', scheduled_at = NULL WHERE episode_id = $1", next.ID)
	if got, want := env.nextEpisodeScheduledAt(t, tenant, series, web), apitime.Format(later); got != want {
		t.Fatalf("next episode after the earliest was unscheduled = %q, want %q", got, want)
	}
}

// An episode counts only on the surfaces it will be shown on.
func TestDBSeriesDetailLeavesOutTheNextEpisodeOfAnotherSurface(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESNEXT01", Title: "Series", Published: true})
	now := time.Now().UTC().Truncate(time.Second)
	onApp, onBoth := now.Add(24*time.Hour), now.Add(48*time.Hour)
	env.seedScheduledEpisode(t, tenant.ID, series.ID, "EPISODENXT01", "app", onApp)
	env.seedScheduledEpisode(t, tenant.ID, series.ID, "EPISODENXT02", "", onBoth)

	if got, want := env.nextEpisodeScheduledAt(t, tenant, series, publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB), apitime.Format(onBoth); got != want {
		t.Errorf("next episode on the web = %q, want %q", got, want)
	}
	if got, want := env.nextEpisodeScheduledAt(t, tenant, series, publiratypesv1.ClientSurface_CLIENT_SURFACE_APP), apitime.Format(onApp); got != want {
		t.Errorf("next episode in the app = %q, want %q", got, want)
	}
}

// What the scheduled publication job would hold back is not announced: an
// episode the tenant's review has not approved, and one with no body.
func TestDBSeriesDetailLeavesOutAnEpisodeThatWouldNotBePublished(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESNEXT01", Title: "Series", Published: true})
	web := publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB
	scheduledAt := time.Now().UTC().Truncate(time.Second).Add(24 * time.Hour)
	want := apitime.Format(scheduledAt)

	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODENXT01", Status: testutil.EpisodeStatusScheduled, ScheduledAt: scheduledAt,
	})
	if got := env.nextEpisodeScheduledAt(t, tenant, series, web); got != "" {
		t.Fatalf("next episode with no body = %q, want none", got)
	}
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	if got := env.nextEpisodeScheduledAt(t, tenant, series, web); got != want {
		t.Fatalf("next episode with a page = %q, want %q", got, want)
	}

	env.exec(t, `INSERT INTO tenant_config (tenant_id, episode_review_required) VALUES ($1, true)
		ON CONFLICT (tenant_id) DO UPDATE SET episode_review_required = true`, tenant.ID)
	for _, step := range []struct {
		state string
		want  string
	}{
		{state: "in_review"},
		{state: "returned"},
		{state: "approved", want: want},
	} {
		env.exec(t, `UPDATE episode_listings
			SET review_state = $2::text, review_approved_at = CASE WHEN $2::text = 'approved' THEN now() END
			WHERE episode_id = $1`, episode.ID, step.state)
		if got := env.nextEpisodeScheduledAt(t, tenant, series, web); got != step.want {
			t.Errorf("next episode while %s = %q, want %q", step.state, got, step.want)
		}
	}
}
