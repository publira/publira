package dbtest

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// The sweep that removes the tags nothing carries any more runs inside a series
// save, alongside other series saves. These tests pin the two rules that keep it
// from taking a tag another save has just taken: the sweep locks its candidates
// and re-checks them in a second statement, and the foreign key refuses a delete
// that would take a live assignment with it.

// seedTaggedSeries returns a tenant with two series and one tag, carried by the
// first series only.
func seedTaggedSeries(t *testing.T, pg *testutil.PostgresEnv) (tenantID, firstSeriesID, secondSeriesID, tagID uuid.UUID) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	first := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series A", Published: true})
	second := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Series B", Published: true})

	tagID = uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tags (id, tenant_id, name, slug)
		VALUES ($1, $2, 'Time Travel', 'time-travel')
	`, tagID, tenant.ID); err != nil {
		t.Fatalf("insert tag: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO series_tags (tenant_id, series_id, tag_id)
		VALUES ($1, $2, $3)
	`, tenant.ID, first.ID, tagID); err != nil {
		t.Fatalf("insert series tag: %v", err)
	}
	return tenant.ID, first.ID, second.ID, tagID
}

func TestDBUnusedTagSweepKeepsATagAnotherSaveTookWhileItWaited(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	tenantID, firstSeriesID, secondSeriesID, tagID := seedTaggedSeries(t, pg)

	// The save on the first series drops its assignments, which is what makes
	// the tag look unused from this transaction's snapshot.
	sweeping, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the sweeping transaction: %v", err)
	}
	defer sweeping.Rollback() //nolint:errcheck
	sweep := dbmodels.New(sweeping)
	if err := sweep.DeleteSeriesTagsBySeriesID(ctx, dbmodels.DeleteSeriesTagsBySeriesIDParams{TenantID: tenantID, SeriesID: firstSeriesID}); err != nil {
		t.Fatalf("delete the assignments of the first series: %v", err)
	}

	// The save on the second series takes the same tag and holds the row it
	// upserted, without committing yet.
	taking, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the taking transaction: %v", err)
	}
	defer taking.Rollback() //nolint:errcheck
	take := dbmodels.New(taking)
	taken, err := take.UpsertTagForTenant(ctx, dbmodels.UpsertTagForTenantParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: tenantID,
		Name:     "Time Travel",
		Slug:     "time-travel",
	})
	if err != nil {
		t.Fatalf("upsert the tag: %v", err)
	}
	if taken.ID != tagID {
		t.Fatalf("upserted tag = %s, want the tag the first series carries, %s", taken.ID, tagID)
	}
	if err := take.CreateSeriesTag(ctx, dbmodels.CreateSeriesTagParams{TenantID: tenantID, SeriesID: secondSeriesID, TagID: taken.ID}); err != nil {
		t.Fatalf("take the tag on the second series: %v", err)
	}

	// The sweep now blocks on the row the other save holds. It resumes once
	// that save commits, and the assignment it committed has to survive.
	type lockResult struct {
		ids []uuid.UUID
		err error
	}
	locked := make(chan lockResult, 1)
	go func() {
		ids, err := sweep.LockUnusedTagsForTenant(ctx, tenantID)
		locked <- lockResult{ids: ids, err: err}
	}()

	testutil.WaitForBlockedCall(t, pg.DB, locked)
	if err := taking.Commit(); err != nil {
		t.Fatalf("commit the taking transaction: %v", err)
	}

	candidates := <-locked
	if candidates.err != nil {
		t.Fatalf("lock the unused tags: %v", candidates.err)
	}

	// The lock query still answers the tag, because it reads series_tags from
	// the snapshot it started with. Without the tag among the candidates, the
	// delete below would leave it alone whether or not it re-checks.
	if !slices.Equal(candidates.ids, []uuid.UUID{tagID}) {
		t.Fatalf("locked tags = %v, want the tag the other save took, %s", candidates.ids, tagID)
	}

	// The delete is a second statement, so it reads a fresh snapshot, sees the
	// assignment, and leaves the tag alone.
	if err := sweep.DeleteUnusedTagsByIDsForTenant(ctx, dbmodels.DeleteUnusedTagsByIDsForTenantParams{TenantID: tenantID, Ids: candidates.ids}); err != nil {
		t.Fatalf("delete the unused tags: %v", err)
	}
	if err := sweeping.Commit(); err != nil {
		t.Fatalf("commit the sweeping transaction: %v", err)
	}

	var tags, assignments int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM tags WHERE id = $1", tagID).Scan(&tags); err != nil {
		t.Fatalf("count tags: %v", err)
	}
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM series_tags WHERE series_id = $1", secondSeriesID).Scan(&assignments); err != nil {
		t.Fatalf("count assignments: %v", err)
	}
	if tags != 1 {
		t.Fatalf("tag rows = %d, want the tag the second save took to survive", tags)
	}
	if assignments != 1 {
		t.Fatalf("assignments of the second series = %d, want the one it saved", assignments)
	}
}

func TestDBDeletingATagASeriesCarriesIsRefused(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	_, _, _, tagID := seedTaggedSeries(t, pg)

	_, err := pg.DB.ExecContext(ctx, "DELETE FROM tags WHERE id = $1", tagID)
	if !isForeignKeyViolation(err) || checkName(err) != "series_tags_tenant_tag_id_fkey" {
		t.Fatalf("delete of a tag a series carries = %v (%s), want series_tags_tenant_tag_id_fkey", err, checkName(err))
	}
}
