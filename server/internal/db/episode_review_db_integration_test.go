package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// ApproveEpisode and ReturnEpisode find the episode they decide on, and close
// its open round, with the tenant of the request, and the queries' own tenant
// condition is what keeps another tenant's episode from being decided. This
// connection is not subject to row-level security, so the condition is the
// only thing that can refuse it here.
func TestDBEpisodeReviewDecisionQueriesRefuseAnotherTenantsEpisode(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	owner := pg.SeedTenant(t, "REVIEWOWNER1", "review-owner.example.com", "Owner Tenant")
	other := pg.SeedTenant(t, "REVIEWOTHER1", "review-other.example.com", "Other Tenant")
	series := pg.SeedSeries(t, owner.ID, testutil.SeriesSeed{PublicID: "REVIEWSER001", Title: "Series", Published: true})
	episode := pg.SeedEpisode(t, owner.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "REVIEWEP0001", Title: "Episode", Status: testutil.EpisodeStatusScheduled, ScheduledAt: time.Now().Add(24 * time.Hour),
	})
	mustExec(t, ctx, db, `UPDATE episode_listings SET review_state = 'in_review' WHERE episode_id = $1`, episode.ID)
	mustExec(t, ctx, db, `INSERT INTO episode_reviews (id, tenant_id, episode_id) VALUES ($1, $2, $3)`, mustUUID(t), owner.ID, episode.ID)

	if _, err := q.LockEpisodeListingForReview(ctx, dbmodels.LockEpisodeListingForReviewParams{
		TenantID: other.ID, EpisodeID: episode.ID,
	}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("lock with another tenant: err = %v, want sql.ErrNoRows", err)
	}
	if _, err := q.LockEpisodeListingForReview(ctx, dbmodels.LockEpisodeListingForReviewParams{
		TenantID: owner.ID, EpisodeID: episode.ID,
	}); err != nil {
		t.Fatalf("lock with the owning tenant: %v", err)
	}

	decide := func(tenant testutil.Tenant) error {
		_, err := q.DecideEpisodeReview(ctx, dbmodels.DecideEpisodeReviewParams{
			Decision:  "approved",
			TenantID:  tenant.ID,
			EpisodeID: episode.ID,
		})
		return err
	}
	if err := decide(other); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("decide with another tenant: err = %v, want sql.ErrNoRows", err)
	}
	var open int
	mustQueryRow(t, ctx, db, `SELECT count(*) FROM episode_reviews WHERE episode_id = $1 AND decision IS NULL`, &open, episode.ID)
	if open != 1 {
		t.Fatalf("open rounds after the other tenant's decision = %d, want 1", open)
	}
	if err := decide(owner); err != nil {
		t.Fatalf("decide with the owning tenant: %v", err)
	}
}
