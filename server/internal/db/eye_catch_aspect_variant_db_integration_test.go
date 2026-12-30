package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// An eye-catch holds one image per aspect ratio and the ratios are
// independent, so replacing one has to leave the others exactly as they were.
// That isolation is the clearing query's job: it is scoped to a single
// variant_type, and everything else about the eye-catch is untouched.
func TestDBDeleteSeriesImageVariantsByTypeLeavesTheOtherRatios(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR001", "var.example.com", "admin-var.example.com", "Variant Tenant")
	seriesID := mustInsertSeries(t, ctx, db, tenantID, "SERIESVAR001")
	imageID := mustInsertSeriesImage(t, ctx, db, tenantID, seriesID)

	mustInsertSeriesImageVariant(t, ctx, db, tenantID, imageID, "landscape", 800, 450)
	mustInsertSeriesImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	mustInsertSeriesImageVariant(t, ctx, db, tenantID, imageID, "portrait", 1200, 1600)

	removed, err := q.DeleteSeriesImageVariantsByType(ctx, dbmodels.DeleteSeriesImageVariantsByTypeParams{
		TenantID:      tenantID,
		SeriesImageID: imageID,
		VariantType:   "landscape",
	})
	if err != nil {
		t.Fatalf("DeleteSeriesImageVariantsByType: %v", err)
	}
	if removed != 2 {
		t.Fatalf("deleted %d rows, want 2", removed)
	}

	rows, err := q.ListSeriesImageVariantsByImageIDs(ctx, dbmodels.ListSeriesImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: []uuid.UUID{imageID}})
	if err != nil {
		t.Fatalf("ListSeriesImageVariantsByImageIDs: %v", err)
	}
	if len(rows) != 1 || rows[0].VariantType != "portrait" {
		t.Fatalf("remaining variants = %v, want only the portrait one", rows)
	}

	// The replacement lands under the same (image, ratio, width) the delivery
	// URL names, so the URL keeps resolving after a ratio is swapped.
	mustInsertSeriesImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	variant, err := q.GetSeriesImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams{
		SeriesImageID: imageID,
		TenantID:      tenantID,
		VariantType:   "landscape",
		Width:         1600,
	})
	if err != nil {
		t.Fatalf("GetSeriesImageVariantByTypeAndWidthForTenant: %v", err)
	}
	if variant.ObjectKey != objectKeyFor("landscape", 1600) {
		t.Fatalf("object_key = %q, want the replacement", variant.ObjectKey)
	}

	// The image routes pass the tenant they resolved from the request's host,
	// so the same image ID asked for under another tenant reads nothing.
	otherTenantID := mustInsertTenant(t, ctx, db, "TENANTVAR101", "var101.example.com", "admin-var101.example.com", "Other Variant Tenant")
	_, err = q.GetSeriesImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams{
		SeriesImageID: imageID,
		TenantID:      otherTenantID,
		VariantType:   "landscape",
		Width:         1600,
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("GetSeriesImageVariantByTypeAndWidthForTenant with another tenant: err = %v, want sql.ErrNoRows", err)
	}
}

// A ratio upload bumps the eye-catch's updated_at, which the console compares
// with the instant it rendered. The delivered URL is cache-busted from the
// variant row, not from this instant, so the other ratios keep their URLs.
func TestDBTouchSeriesImageMovesUpdatedAt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR002", "var2.example.com", "admin-var2.example.com", "Variant Tenant 2")
	seriesID := mustInsertSeries(t, ctx, db, tenantID, "SERIESVAR002")
	imageID := mustInsertSeriesImage(t, ctx, db, tenantID, seriesID)

	var before time.Time
	if err := db.QueryRowContext(ctx, `SELECT updated_at FROM series_images WHERE id = $1`, imageID).Scan(&before); err != nil {
		t.Fatalf("read updated_at: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE series_images SET updated_at = updated_at - interval '1 hour' WHERE id = $1`, imageID); err != nil {
		t.Fatalf("age the row: %v", err)
	}

	if err := q.TouchSeriesImage(ctx, dbmodels.TouchSeriesImageParams{TenantID: tenantID, ID: imageID}); err != nil {
		t.Fatalf("TouchSeriesImage: %v", err)
	}

	var after time.Time
	if err := db.QueryRowContext(ctx, `SELECT updated_at FROM series_images WHERE id = $1`, imageID).Scan(&after); err != nil {
		t.Fatalf("read updated_at after touch: %v", err)
	}
	if !after.After(before.Add(-time.Minute)) {
		t.Fatalf("updated_at = %v, want it moved back up to about %v", after, before)
	}
}

// The genre side of the ratio isolation above, over the genre's own tables.
func TestDBDeleteGenreImageVariantsByTypeLeavesTheOtherRatios(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR003", "var3.example.com", "admin-var3.example.com", "Variant Tenant 3")
	genreID := mustInsertGenre(t, ctx, db, tenantID, "GENREVAR0001")
	imageID := mustInsertGenreImage(t, ctx, db, tenantID, genreID)

	mustInsertGenreImageVariant(t, ctx, db, tenantID, imageID, "landscape", 800, 450)
	mustInsertGenreImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	mustInsertGenreImageVariant(t, ctx, db, tenantID, imageID, "portrait", 1200, 1600)

	removed, err := q.DeleteGenreImageVariantsByType(ctx, dbmodels.DeleteGenreImageVariantsByTypeParams{
		TenantID:     tenantID,
		GenreImageID: imageID,
		VariantType:  "landscape",
	})
	if err != nil {
		t.Fatalf("DeleteGenreImageVariantsByType: %v", err)
	}
	if removed != 2 {
		t.Fatalf("deleted %d rows, want 2", removed)
	}

	rows, err := q.ListGenreImageVariantsByImageIDs(ctx, dbmodels.ListGenreImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: []uuid.UUID{imageID}})
	if err != nil {
		t.Fatalf("ListGenreImageVariantsByImageIDs: %v", err)
	}
	if len(rows) != 1 || rows[0].VariantType != "portrait" {
		t.Fatalf("remaining variants = %v, want only the portrait one", rows)
	}

	mustInsertGenreImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	variant, err := q.GetGenreImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetGenreImageVariantByTypeAndWidthForTenantParams{
		GenreImageID: imageID,
		TenantID:     tenantID,
		VariantType:  "landscape",
		Width:        1600,
	})
	if err != nil {
		t.Fatalf("GetGenreImageVariantByTypeAndWidthForTenant: %v", err)
	}
	if variant.ObjectKey != objectKeyFor("landscape", 1600) {
		t.Fatalf("object_key = %q, want the replacement", variant.ObjectKey)
	}

	// The image routes pass the tenant they resolved from the request's host,
	// so the same image ID asked for under another tenant reads nothing.
	otherTenantID := mustInsertTenant(t, ctx, db, "TENANTVAR103", "var103.example.com", "admin-var103.example.com", "Other Variant Tenant")
	_, err = q.GetGenreImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetGenreImageVariantByTypeAndWidthForTenantParams{
		GenreImageID: imageID,
		TenantID:     otherTenantID,
		VariantType:  "landscape",
		Width:        1600,
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("GetGenreImageVariantByTypeAndWidthForTenant with another tenant: err = %v, want sql.ErrNoRows", err)
	}
}

// A genre owns the eye-catches uploaded for it, so deleting the genre leaves
// no image row or variant row behind.
func TestDBDeletingAGenreDeletesItsEyeCatch(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR004", "var4.example.com", "admin-var4.example.com", "Variant Tenant 4")
	genreID := mustInsertGenre(t, ctx, db, tenantID, "GENREVAR0002")
	imageID := mustInsertGenreImage(t, ctx, db, tenantID, genreID)
	mustInsertGenreImageVariant(t, ctx, db, tenantID, imageID, "portrait", 1200, 1600)

	if _, err := db.ExecContext(ctx, `DELETE FROM genres WHERE id = $1`, genreID); err != nil {
		t.Fatalf("delete genre: %v", err)
	}

	var images, variants int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM genre_images WHERE id = $1`, imageID).Scan(&images); err != nil {
		t.Fatalf("count genre images: %v", err)
	}
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM genre_image_variants WHERE genre_image_id = $1`, imageID).Scan(&variants); err != nil {
		t.Fatalf("count genre image variants: %v", err)
	}
	if images != 0 || variants != 0 {
		t.Fatalf("left %d image rows and %d variant rows, want none", images, variants)
	}
}

func objectKeyFor(variantType string, width int) string {
	return "tenants/TENANT/" + variantType + "/" + strconv.Itoa(width)
}

func mustInsertSeriesImage(t *testing.T, ctx context.Context, db *sql.DB, tenantID, seriesID uuid.UUID) uuid.UUID {
	t.Helper()
	imageID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO series_images (id, tenant_id, series_id) VALUES ($1, $2, $3)
	`, imageID, tenantID, seriesID)
	if err != nil {
		t.Fatalf("insert series image: %v", err)
	}
	_, err = db.ExecContext(ctx, `UPDATE series SET eye_catch_image_id = $2 WHERE id = $1`, seriesID, imageID)
	if err != nil {
		t.Fatalf("point series at its eye catch image: %v", err)
	}
	return imageID
}

func mustInsertSeriesImageVariant(t *testing.T, ctx context.Context, db *sql.DB, tenantID, imageID uuid.UUID, variantType string, width, height int32) {
	t.Helper()
	variantID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO series_image_variants (
			id, tenant_id, series_image_id, label, variant_type,
			storage_provider, object_key, content_type, file_size_bytes, width, height
		)
		VALUES ($1, $2, $3, $4, $5, 's3', $6, 'image/jpeg', 4096, $7, $8)
	`,
		variantID, tenantID, imageID,
		variantType, variantType,
		objectKeyFor(variantType, int(width)),
		width, height,
	)
	if err != nil {
		t.Fatalf("insert %s variant: %v", variantType, err)
	}
}

func mustInsertGenre(t *testing.T, ctx context.Context, db *sql.DB, tenantID uuid.UUID, publicID string) uuid.UUID {
	t.Helper()
	genreID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO genres (id, tenant_id, public_id, slug) VALUES ($1, $2, $3, $4)
	`, genreID, tenantID, publicID, strings.ToLower(publicID))
	if err != nil {
		t.Fatalf("insert genre: %v", err)
	}
	return genreID
}

func mustInsertGenreImage(t *testing.T, ctx context.Context, db *sql.DB, tenantID, genreID uuid.UUID) uuid.UUID {
	t.Helper()
	imageID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO genre_images (id, tenant_id, genre_id) VALUES ($1, $2, $3)
	`, imageID, tenantID, genreID)
	if err != nil {
		t.Fatalf("insert genre image: %v", err)
	}
	_, err = db.ExecContext(ctx, `UPDATE genres SET eye_catch_image_id = $2 WHERE id = $1`, genreID, imageID)
	if err != nil {
		t.Fatalf("point genre at its eye catch image: %v", err)
	}
	return imageID
}

func mustInsertGenreImageVariant(t *testing.T, ctx context.Context, db *sql.DB, tenantID, imageID uuid.UUID, variantType string, width, height int32) {
	t.Helper()
	variantID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO genre_image_variants (
			id, tenant_id, genre_image_id, label, variant_type,
			storage_provider, object_key, content_type, file_size_bytes, width, height
		)
		VALUES ($1, $2, $3, $4, $5, 's3', $6, 'image/jpeg', 4096, $7, $8)
	`,
		variantID, tenantID, imageID,
		variantType, variantType,
		objectKeyFor(variantType, int(width)),
		width, height,
	)
	if err != nil {
		t.Fatalf("insert %s variant: %v", variantType, err)
	}
}

// The episode side of the ratio isolation above, over the episode's own
// eye-catch tables, read back the way every episode response is filled.
func TestDBDeleteEpisodeEyeCatchImageVariantsByTypeLeavesTheOtherRatios(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR005", "var5.example.com", "admin-var5.example.com", "Variant Tenant 5")
	episodeID := mustInsertEpisode(t, ctx, db, tenantID, "EPISODEVAR01", "Variant Episode")
	imageID := mustInsertEpisodeEyeCatchImage(t, ctx, db, tenantID, episodeID)

	mustInsertEpisodeEyeCatchImageVariant(t, ctx, db, tenantID, imageID, "landscape", 800, 450)
	mustInsertEpisodeEyeCatchImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	mustInsertEpisodeEyeCatchImageVariant(t, ctx, db, tenantID, imageID, "portrait", 1200, 1600)

	removed, err := q.DeleteEpisodeEyeCatchImageVariantsByType(ctx, dbmodels.DeleteEpisodeEyeCatchImageVariantsByTypeParams{
		TenantID:               tenantID,
		EpisodeEyeCatchImageID: imageID,
		VariantType:            "landscape",
	})
	if err != nil {
		t.Fatalf("DeleteEpisodeEyeCatchImageVariantsByType: %v", err)
	}
	if removed != 2 {
		t.Fatalf("deleted %d rows, want 2", removed)
	}

	rows, err := q.ListEpisodeEyeCatchVariantsByEpisodeIDs(ctx, dbmodels.ListEpisodeEyeCatchVariantsByEpisodeIDsParams{
		TenantID:   tenantID,
		EpisodeIds: []uuid.UUID{episodeID},
	})
	if err != nil {
		t.Fatalf("ListEpisodeEyeCatchVariantsByEpisodeIDs: %v", err)
	}
	if len(rows) != 1 || rows[0].VariantType != "portrait" || rows[0].EpisodeID != episodeID || rows[0].EpisodeEyeCatchImageID != imageID {
		t.Fatalf("remaining variants = %v, want only the portrait one of the episode's image", rows)
	}

	mustInsertEpisodeEyeCatchImageVariant(t, ctx, db, tenantID, imageID, "landscape", 1600, 900)
	variant, err := q.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantParams{
		EpisodeEyeCatchImageID: imageID,
		TenantID:               tenantID,
		VariantType:            "landscape",
		Width:                  1600,
	})
	if err != nil {
		t.Fatalf("GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant: %v", err)
	}
	if variant.ObjectKey != objectKeyFor("landscape", 1600) {
		t.Fatalf("object_key = %q, want the replacement", variant.ObjectKey)
	}

	// The image routes pass the tenant they resolved from the request's host,
	// so the same image ID asked for under another tenant reads nothing.
	otherTenantID := mustInsertTenant(t, ctx, db, "TENANTVAR105", "var105.example.com", "admin-var105.example.com", "Other Variant Tenant")
	_, err = q.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantParams{
		EpisodeEyeCatchImageID: imageID,
		TenantID:               otherTenantID,
		VariantType:            "landscape",
		Width:                  1600,
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant with another tenant: err = %v, want sql.ErrNoRows", err)
	}
}

// An episode owns the eye-catches uploaded for it, so deleting the episode
// leaves no image row or variant row behind.
func TestDBDeletingAnEpisodeDeletesItsEyeCatch(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	tenantID := mustInsertTenant(t, ctx, db, "TENANTVAR006", "var6.example.com", "admin-var6.example.com", "Variant Tenant 6")
	episodeID := mustInsertEpisode(t, ctx, db, tenantID, "EPISODEVAR02", "Variant Episode")
	imageID := mustInsertEpisodeEyeCatchImage(t, ctx, db, tenantID, episodeID)
	mustInsertEpisodeEyeCatchImageVariant(t, ctx, db, tenantID, imageID, "portrait", 1200, 1600)

	if _, err := db.ExecContext(ctx, `DELETE FROM episodes WHERE id = $1`, episodeID); err != nil {
		t.Fatalf("delete episode: %v", err)
	}

	var images, variants int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM episode_eye_catch_images WHERE id = $1`, imageID).Scan(&images); err != nil {
		t.Fatalf("count episode eye-catch images: %v", err)
	}
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM episode_eye_catch_image_variants WHERE episode_eye_catch_image_id = $1`, imageID).Scan(&variants); err != nil {
		t.Fatalf("count episode eye-catch variants: %v", err)
	}
	if images != 0 || variants != 0 {
		t.Fatalf("left %d image rows and %d variant rows, want none", images, variants)
	}
}

func mustInsertEpisodeEyeCatchImage(t *testing.T, ctx context.Context, db *sql.DB, tenantID, episodeID uuid.UUID) uuid.UUID {
	t.Helper()
	imageID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO episode_eye_catch_images (id, tenant_id, episode_id) VALUES ($1, $2, $3)
	`, imageID, tenantID, episodeID)
	if err != nil {
		t.Fatalf("insert episode eye-catch image: %v", err)
	}
	_, err = db.ExecContext(ctx, `UPDATE episodes SET eye_catch_image_id = $2 WHERE id = $1`, episodeID, imageID)
	if err != nil {
		t.Fatalf("point episode at its eye catch image: %v", err)
	}
	return imageID
}

func mustInsertEpisodeEyeCatchImageVariant(t *testing.T, ctx context.Context, db *sql.DB, tenantID, imageID uuid.UUID, variantType string, width, height int32) {
	t.Helper()
	variantID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO episode_eye_catch_image_variants (
			id, tenant_id, episode_eye_catch_image_id, label, variant_type,
			storage_provider, object_key, content_type, file_size_bytes, width, height
		)
		VALUES ($1, $2, $3, $4, $5, 's3', $6, 'image/jpeg', 4096, $7, $8)
	`,
		variantID, tenantID, imageID,
		variantType, variantType,
		objectKeyFor(variantType, int(width)),
		width, height,
	)
	if err != nil {
		t.Fatalf("insert %s variant: %v", variantType, err)
	}
}
