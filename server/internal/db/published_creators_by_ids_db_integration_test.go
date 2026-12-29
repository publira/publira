package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// A caller may hold the ids of Authors a search index still lists after their
// last series went away, so the query itself answers only the Authors with a
// series published on the surface it is asked for.
func TestDBListPublishedCreatorsByIDsLeavesOutAuthorsWithoutAPublishedSeries(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "PUBAUTHOR001", "authors.example.com", "Authors")

	var ids []uuid.UUID
	for _, author := range []struct {
		publicID string
		series   testutil.SeriesSeed
	}{
		{"AUTHORSHOWN1", testutil.SeriesSeed{PublicID: "SERIESSHOWN1", Published: true}},
		{"AUTHORDRAFT1", testutil.SeriesSeed{PublicID: "SERIESDRAFT1"}},
		{"AUTHORFUTUR1", testutil.SeriesSeed{PublicID: "SERIESFUTUR1", Published: true, PublishedAt: time.Now().Add(24 * time.Hour)}},
		{"AUTHORAPPON1", testutil.SeriesSeed{PublicID: "SERIESAPPON1", Published: true, Availability: "app"}},
	} {
		creator := pg.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: author.publicID, Name: author.publicID})
		series := pg.SeedSeries(t, tenant.ID, author.series)
		pg.SeedSeriesCreator(t, tenant.ID, series.ID, creator.ID, "")
		ids = append(ids, creator.ID)
	}
	uncredited := pg.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "AUTHORNONE01", Name: "AUTHORNONE01"})
	ids = append(ids, uncredited.ID)

	rows, err := dbmodels.New(pg.DB).ListPublishedCreatorsByIDs(ctx, dbmodels.ListPublishedCreatorsByIDsParams{
		TenantID: tenant.ID,
		Surface:  "web",
		Ids:      ids,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreatorsByIDs: %v", err)
	}
	got := make([]string, 0, len(rows))
	for _, row := range rows {
		got = append(got, row.PublicID)
	}
	if len(got) != 1 || got[0] != "AUTHORSHOWN1" {
		t.Fatalf("authors = %v, want only AUTHORSHOWN1", got)
	}
	if rows[0].PublishedSeriesCount != 1 {
		t.Fatalf("published_series_count = %d, want 1", rows[0].PublishedSeriesCount)
	}
}
