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

// beforeEpisodePagesVersion is the migration just before the one that creates
// episode_pages and has the functions the previous release calls read it.
const beforeEpisodePagesVersion = 20261221004357

// seedThreePageEpisode seeds a published episode of three pages, and behind
// them the row a failed upload leaves: an image with no rendition.
func seedThreePageEpisode(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantID uuid.UUID, seed testutil.EpisodeSeed) (testutil.Episode, []uuid.UUID, uuid.UUID) {
	t.Helper()

	series := pg.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "PAGESERIES01", Title: "Series", Published: true})
	seed.PublicID, seed.Title, seed.Status = "PAGEEPISODE1", "Episode", testutil.EpisodeStatusPublished
	episode := pg.SeedEpisode(t, tenantID, series.ID, seed)
	var pages []uuid.UUID
	for order := range int32(3) {
		pages = append(pages, pg.SeedEpisodeImage(t, tenantID, episode.ID, order+1))
	}
	leftover := uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
		VALUES ($1, $2, $3, 4)
	`, leftover, tenantID, episode.ID); err != nil {
		t.Fatalf("insert an image row with no rendition: %v", err)
	}
	return episode, pages, leftover
}

func listBodyPages(t *testing.T, ctx context.Context, q *dbmodels.Queries, tenantID, episodeID uuid.UUID) []uuid.UUID {
	t.Helper()

	rows, err := q.ListEpisodeImagesByEpisodeID(ctx, dbmodels.ListEpisodeImagesByEpisodeIDParams{TenantID: tenantID, EpisodeID: episodeID})
	if err != nil {
		t.Fatalf("ListEpisodeImagesByEpisodeID: %v", err)
	}
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	return ids
}

// The reading position, the drop-off report, and the bound on where a spread
// may start all count the pages the body lists, so none of them reaches the
// page a failed upload left without a rendition.
func TestDBEveryPageCountIsThePagesTheBodyLists(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "PAGETENANT01", "pages.example.com", "Pages")
	reader := pg.SeedEndUser(t, tenant.ID, "PAGEREADER01", "reader@pages.example.com", "Reader")
	episode, pages, _ := seedThreePageEpisode(t, ctx, pg, tenant.ID, testutil.EpisodeSeed{})
	q := dbmodels.New(pg.DB)

	if got := listBodyPages(t, ctx, q, tenant.ID, episode.ID); !slices.Equal(got, pages) {
		t.Fatalf("body pages = %v, want %v", got, pages)
	}

	spreadBound, err := q.CountEpisodeImagesByEpisodeID(ctx, dbmodels.CountEpisodeImagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
	if err != nil {
		t.Fatalf("CountEpisodeImagesByEpisodeID: %v", err)
	}
	if spreadBound != 3 {
		t.Errorf("CountEpisodeImagesByEpisodeID = %d, want 3", spreadBound)
	}

	report, err := q.GetEpisodePageCountByID(ctx, dbmodels.GetEpisodePageCountByIDParams{TenantID: tenant.ID, ID: episode.ID})
	if err != nil {
		t.Fatalf("GetEpisodePageCountByID: %v", err)
	}
	if report.PageCount != 3 {
		t.Errorf("GetEpisodePageCountByID page_count = %d, want 3", report.PageCount)
	}

	for _, position := range []struct {
		pageIndex int32
		saved     bool
	}{{pageIndex: 3}, {pageIndex: 2, saved: true}} {
		row, err := q.SaveEpisodeReadingPosition(ctx, dbmodels.SaveEpisodeReadingPositionParams{
			TenantID:  tenant.ID,
			EpisodeID: episode.ID,
			Surface:   "web",
			UserID:    reader.ID,
			PageIndex: position.pageIndex,
		})
		if err != nil {
			t.Fatalf("SaveEpisodeReadingPosition on page %d: %v", position.pageIndex, err)
		}
		if row.EpisodePageCount != 3 {
			t.Errorf("SaveEpisodeReadingPosition on page %d counts %d pages, want 3", position.pageIndex, row.EpisodePageCount)
		}
		want := sql.NullInt32{}
		if position.saved {
			want = sql.NullInt32{Int32: 3, Valid: true}
		}
		if row.PageCount != want {
			t.Errorf("SaveEpisodeReadingPosition on page %d stored page_count %+v, want %+v", position.pageIndex, row.PageCount, want)
		}
	}
}

// A text body counts as its blocks where a reader's place is measured, as the
// parts the drop-off report files where the report is, and as a body where a
// publication asks for one, on the ticker's connection as well.
func TestDBATextBodyIsCountedWhereItHasNoPages(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TEXTTENANT01", "texts.example.com", "Texts")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TEXTSERIES01", Title: "Series", Published: true})
	novel := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "TEXTEPISODE1", Title: "Novel"})
	pg.SeedEpisodeText(t, tenant.ID, novel.ID, "one", "two")
	bare := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "TEXTEPISODE2", Title: "No body"})

	report, err := dbmodels.New(pg.DB).GetEpisodePageCountByID(ctx, dbmodels.GetEpisodePageCountByIDParams{TenantID: tenant.ID, ID: novel.ID})
	if err != nil {
		t.Fatalf("GetEpisodePageCountByID: %v", err)
	}
	if report.PageCount != 100 {
		t.Errorf("GetEpisodePageCountByID page_count = %d, want 100", report.PageCount)
	}
	ticker := pg.OpenTickerDB(t)
	for _, episode := range []struct {
		id   uuid.UUID
		want bool
	}{{novel.ID, true}, {bare.ID, false}} {
		var hasBody bool
		if err := ticker.QueryRowContext(ctx, "SELECT episode_has_pages($1, $2)", tenant.ID, episode.id).Scan(&hasBody); err != nil {
			t.Fatalf("episode_has_pages as the ticker role: %v", err)
		}
		if hasBody != episode.want {
			t.Errorf("episode_has_pages(%s) = %t, want %t", episode.id, hasBody, episode.want)
		}
	}
}

// Two pages that hold the same place and were written at the same instant come
// out by id, in the body as in the preview.
func TestDBPagesOfTheSamePlaceKeepOneOrder(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "PAGETENANT02", "page-order.example.com", "Page Order")
	episode, pages, _ := seedThreePageEpisode(t, ctx, pg, tenant.ID, testutil.EpisodeSeed{Price: 500, PreviewPageCount: 3})
	// Rewritten last page first, so neither the order the rows were written in
	// nor the order they are stored in is the order of their ids.
	for _, page := range slices.Backward(pages) {
		if _, err := pg.DB.ExecContext(ctx, `
			UPDATE episode_images SET display_order = 1, created_at = '2026-01-01T00:00:00Z' WHERE id = $1
		`, page); err != nil {
			t.Fatalf("give page %s the same place: %v", page, err)
		}
	}
	q := dbmodels.New(pg.DB)

	if got := listBodyPages(t, ctx, q, tenant.ID, episode.ID); !slices.Equal(got, pages) {
		t.Errorf("body pages = %v, want them by id %v", got, pages)
	}

	rows, err := q.ListEpisodePreviewPagesByEpisodeID(ctx, dbmodels.ListEpisodePreviewPagesByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episode.ID})
	if err != nil {
		t.Fatalf("ListEpisodePreviewPagesByEpisodeID: %v", err)
	}
	preview := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		preview = append(preview, row.ID)
	}
	if !slices.Equal(preview, pages) {
		t.Errorf("preview pages = %v, want them by id %v", preview, pages)
	}
}

// An upgrade runs the migrations before db roles, with the previous release's
// processes still serving pages and publishing episodes in between. The
// functions they call keep answering on their own connections, with no grant
// the migration waits for.
func TestDBPageFunctionsAnswerThePreviousReleaseBeforeTheRolesRun(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "PAGETENANT03", "page-upgrade.example.com", "Page Upgrade")
	episode, pages, leftover := seedThreePageEpisode(t, ctx, pg, tenant.ID, testutil.EpisodeSeed{Price: 500, PreviewPageCount: 4})
	pg.MigrateTo(t, beforeEpisodePagesVersion)
	pg.MigrateUp(t)

	public, err := pg.OpenPublicDB(t).Conn(ctx)
	if err != nil {
		t.Fatalf("connect as the storefront's role: %v", err)
	}
	defer public.Close() //nolint:errcheck
	if _, err := public.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, false)", tenant.ID.String()); err != nil {
		t.Fatalf("set app.current_tenant_id: %v", err)
	}
	for _, page := range []struct {
		id   uuid.UUID
		open bool
	}{{pages[0], true}, {pages[2], true}, {leftover, false}} {
		var open bool
		if err := public.QueryRowContext(ctx, "SELECT episode_page_in_preview($1, $2)", episode.ID, page.id).Scan(&open); err != nil {
			t.Fatalf("episode_page_in_preview as the storefront's role: %v", err)
		}
		if open != page.open {
			t.Errorf("episode_page_in_preview(%s) = %t, want %t", page.id, open, page.open)
		}
	}

	var hasPages bool
	if err := pg.OpenTickerDB(t).QueryRowContext(ctx, "SELECT episode_has_pages($1, $2)", tenant.ID, episode.ID).Scan(&hasPages); err != nil {
		t.Fatalf("episode_has_pages as the ticker role: %v", err)
	}
	if !hasPages {
		t.Error("episode_has_pages = false, want true")
	}
}
