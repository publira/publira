package freeafter

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// A pass takes the row of the series it changes and of no other. FOR SHARE
// writes the locking transaction into the row's xmax and leaves it there after
// the commit, so an xmax that has not moved is a row no pass locked.
func TestDBRunOnceLocksOnlyTheSeriesOutOfLine(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "FREEAFTERTEN", "free-after.example.com", "Free After Tenant")
	seed := func(publicID string, publishedAt time.Time) uuid.UUID {
		t.Helper()
		series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: publicID + "SR", Title: publicID, Published: true})
		pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:    publicID + "EP",
			Title:       publicID,
			Status:      testutil.EpisodeStatusPublished,
			Price:       500,
			PublishedAt: publishedAt,
		})
		if _, err := pg.DB.ExecContext(ctx,
			"INSERT INTO series_free_after_settings (tenant_id, series_id, enabled, days_after_publication) VALUES ($1, $2, true, 30)",
			tenant.ID, series.ID,
		); err != nil {
			t.Fatalf("insert free-after rule: %v", err)
		}
		return series.ID
	}
	xmax := func(seriesID uuid.UUID) string {
		t.Helper()
		var value string
		if err := pg.DB.QueryRowContext(ctx, "SELECT xmax::text FROM series WHERE id = $1", seriesID).Scan(&value); err != nil {
			t.Fatalf("read the series' xmax: %v", err)
		}
		return value
	}
	ruleWindows := func(seriesID uuid.UUID) int {
		t.Helper()
		var count int
		if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM episode_free_windows WHERE rule_series_id = $1", seriesID).Scan(&count); err != nil {
			t.Fatalf("count the rule's windows: %v", err)
		}
		return count
	}

	now := time.Now()
	inLine := seed("FAINLINE01", now.Add(-40*24*time.Hour))
	ahead := seed("FAAHEAD001", now.Add(-10*24*time.Hour))
	runner := New(pg.OpenTickerDB(t), nil, nil, nil)
	runner.RunOnce(ctx)
	if got := ruleWindows(inLine); got != 1 {
		t.Fatalf("rule windows after the first pass = %d, want 1", got)
	}

	due := seed("FADUE00001", now.Add(-40*24*time.Hour))
	before := map[uuid.UUID]string{inLine: xmax(inLine), ahead: xmax(ahead), due: xmax(due)}
	runner.RunOnce(ctx)

	if got := xmax(inLine); got != before[inLine] {
		t.Errorf("xmax of the series whose window is in line went from %s to %s, want the pass not to lock it", before[inLine], got)
	}
	if got := xmax(ahead); got != before[ahead] {
		t.Errorf("xmax of the series whose episode has not reached its day went from %s to %s, want the pass not to lock it", before[ahead], got)
	}
	if got := xmax(due); got == before[due] {
		t.Errorf("xmax of the series due a window stayed %s, want the pass to lock it", got)
	}
	for seriesID, want := range map[uuid.UUID]int{inLine: 1, ahead: 0, due: 1} {
		if got := ruleWindows(seriesID); got != want {
			t.Errorf("rule windows of series %s = %d, want %d", seriesID, got, want)
		}
	}
}
