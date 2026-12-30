package dbtest

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

func dueSeriesIDs(t *testing.T, ctx context.Context, q *dbmodels.Queries) []uuid.UUID {
	t.Helper()
	due, err := q.ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil {
		t.Fatalf("ListSeriesPublicationsDueAcrossTenants: %v", err)
	}
	ids := make([]uuid.UUID, 0, len(due))
	for _, row := range due {
		ids = append(ids, row.ID)
	}
	return ids
}

func TestDBListSeriesPublicationsDue(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	q := dbmodels.New(pg.DB)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	now := time.Now().UTC()

	passed := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPAS001", Title: "Passed", Published: true, PublishedAt: now.Add(-time.Minute)})
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESUPC001", Title: "Upcoming", Published: true, PublishedAt: now.Add(time.Hour)})
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRF001", Title: "Draft"})

	if got, want := dueSeriesIDs(t, ctx, q), []uuid.UUID{passed.ID}; !slices.Equal(got, want) {
		t.Fatalf("due series = %v, want only the one whose instant has passed %v", got, want)
	}

	due, err := q.ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil {
		t.Fatalf("ListSeriesPublicationsDueAcrossTenants: %v", err)
	}
	marked, err := q.MarkSeriesPublicationRevalidated(ctx, dbmodels.MarkSeriesPublicationRevalidatedParams{TenantID: tenant.ID, ID: passed.ID, PublishedAt: due[0].PublishedAt.Time})
	if err != nil || marked != 1 {
		t.Fatalf("MarkSeriesPublicationRevalidated = %d, %v, want the series marked", marked, err)
	}
	if got := dueSeriesIDs(t, ctx, q); len(got) != 0 {
		t.Fatalf("due series after marking = %v, want none until the upcoming one is published", got)
	}
}

// Saving a series is what publishes it, so the save decides whether the drop
// is still owed: an instant already passed was dropped by the save itself, and
// one still ahead is left for the batch. The save that makes the series public
// says so, and a save that leaves it public does not; the save that takes a
// public series off the site says that, with the publication it ends.
func TestDBUpdateSeriesPublicationOwesTheDropOnlyForAnInstantAhead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	q := dbmodels.New(pg.DB)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESSAV001", Title: "Saved"})
	now := time.Now().UTC().Truncate(time.Microsecond)

	revalidatedAt := func() sql.NullTime {
		t.Helper()
		var value sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT publication_revalidated_at FROM series WHERE id = $1", series.ID,
		).Scan(&value); err != nil {
			t.Fatalf("read series: %v", err)
		}
		return value
	}
	save := func(publishedAt sql.NullTime) dbmodels.UpdateSeriesPublicationRow {
		t.Helper()
		saved, err := q.UpdateSeriesPublication(ctx, dbmodels.UpdateSeriesPublicationParams{TenantID: tenant.ID, ID: series.ID, PublishedAt: publishedAt})
		if err != nil {
			t.Fatalf("UpdateSeriesPublication: %v", err)
		}
		return saved
	}
	publish := func(publishedAt sql.NullTime) bool {
		t.Helper()
		saved := save(publishedAt)
		if saved.WithdrawsPublication {
			t.Errorf("the save of %+v withdraws a publication: %+v", publishedAt, saved)
		}
		return saved.AppliesPublication
	}
	// withdraw saves publishedAt over the public series and answers the
	// publication the save says it ends.
	withdraw := func(publishedAt sql.NullTime) (sql.NullTime, sql.NullTime) {
		t.Helper()
		saved := save(publishedAt)
		if saved.AppliesPublication || !saved.WithdrawsPublication {
			t.Errorf("the save of %+v over the public series = %+v, want it to withdraw the publication", publishedAt, saved)
		}
		return saved.WithdrawnPublishedAt, saved.WithdrawnPublicationRevalidatedAt
	}

	if !publish(sql.NullTime{Time: now.Add(-time.Minute), Valid: true}) {
		t.Error("the save that published a draft series does not say it applied the publication")
	}
	applied := revalidatedAt()
	if !applied.Valid {
		t.Fatal("a series published at an instant already passed still owes its drop")
	}

	if publish(sql.NullTime{Time: now.Add(-2 * time.Minute), Valid: true}) {
		t.Error("a save of a series that was already public says it applied the publication")
	}
	applied = revalidatedAt()

	ended, endedApplied := withdraw(sql.NullTime{Time: now.Add(time.Hour), Valid: true})
	if !ended.Valid || !ended.Time.Equal(now.Add(-2*time.Minute)) || !endedApplied.Valid || !endedApplied.Time.Equal(applied.Time) {
		t.Errorf("the save rescheduling the public series ahead ends %+v applied %+v, want the publication applied at %+v", ended, endedApplied, applied)
	}
	if revalidatedAt().Valid {
		t.Fatal("a series rescheduled to an instant ahead owes no drop, want one owed for that instant")
	}

	if !publish(sql.NullTime{Time: now.Add(-time.Minute), Valid: true}) {
		t.Error("the save that published a scheduled series at once does not say it applied the publication")
	}

	if _, endedApplied := withdraw(sql.NullTime{}); !endedApplied.Valid || endedApplied.Time.Equal(applied.Time) {
		t.Errorf("the save that unpublished the series ends the publication applied at %+v, want the one applied after %+v", endedApplied, applied)
	}
	if revalidatedAt().Valid {
		t.Fatal("an unpublished series is marked as dropped")
	}
	if got := dueSeriesIDs(t, ctx, q); len(got) != 0 {
		t.Fatalf("due series = %v, want an unpublished series left out", got)
	}
}

// The batch lists and then marks. A series rescheduled into the future between
// the two keeps its drop owed, or it would become public at the new instant
// with nothing left to drop the caches.
func TestDBMarkSeriesPublicationRevalidatedSkipsASeriesRescheduledAhead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	q := dbmodels.New(pg.DB)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	now := time.Now().UTC()
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRES001", Title: "Rescheduled", Published: true, PublishedAt: now.Add(-time.Minute)})

	due, err := q.ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil || len(due) != 1 || due[0].ID != series.ID {
		t.Fatalf("ListSeriesPublicationsDueAcrossTenants = %+v, %v, want the series", due, err)
	}
	if _, err := q.UpdateSeriesPublication(ctx, dbmodels.UpdateSeriesPublicationParams{
		TenantID:    tenant.ID,
		ID:          series.ID,
		PublishedAt: sql.NullTime{Time: now.Add(time.Hour), Valid: true},
	}); err != nil {
		t.Fatalf("UpdateSeriesPublication: %v", err)
	}
	marked, err := q.MarkSeriesPublicationRevalidated(ctx, dbmodels.MarkSeriesPublicationRevalidatedParams{TenantID: tenant.ID, ID: series.ID, PublishedAt: due[0].PublishedAt.Time})
	if err != nil || marked != 0 {
		t.Fatalf("MarkSeriesPublicationRevalidated = %d, %v, want nothing marked", marked, err)
	}

	var revalidatedAt sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT publication_revalidated_at FROM series WHERE id = $1", series.ID,
	).Scan(&revalidatedAt); err != nil {
		t.Fatalf("read series: %v", err)
	}
	if revalidatedAt.Valid {
		t.Fatal("a series rescheduled ahead was marked as dropped, want its drop still owed")
	}
}
