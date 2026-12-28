package adminapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// wantEpisodeRevalidateTags is what a write to what an episode holds drops: the
// series detail every cached episode read and series page carries.
func wantEpisodeRevalidateTags(tenantID uuid.UUID) []string {
	return []string{"tenant:" + tenantID.String() + ":series:detail"}
}

// wantEpisodePublicationRevalidateTags is what a write to whether, and where,
// an episode is readable drops: the series detail and the series lists, sorted
// the way the recorder reports them.
func wantEpisodePublicationRevalidateTags(tenantID uuid.UUID) []string {
	return []string{
		"tenant:" + tenantID.String() + ":series:detail",
		"tenant:" + tenantID.String() + ":series:list",
	}
}

var getEpisodeByIDColumns = []string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "has_text", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}

func expectPublishedEpisodeLookup(mock sqlmock.Sqlmock, tenantID uuid.UUID, availability any) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows(getEpisodeByIDColumns).
			AddRow(testEpisodeID, "EPISODE001", "Episode", int32(1), int32(100), int32(24), nil, nil, int32(0), false, "published", nil, time.Now().UTC(), nil, nil, nil, nil, availability, nil, "all", testSeriesID))
}

// expectEpisodeLock expects the lookup that finds testEpisodeID and locks it.
func expectEpisodeLock(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockEpisodeByIDForTenant)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "has_text"}).AddRow(testEpisodeID, "EPISODE001", false))
}

var episodeTranslationColumns = []string{"id", "episode_id", "tenant_id", "locale", "title", "created_at", "updated_at"}

// expectEpisodeTranslationUpsert expects the write of testEpisodeID's title in
// locale.
func expectEpisodeTranslationUpsert(mock sqlmock.Sqlmock, tenantID uuid.UUID, locale, title string) {
	now := time.Now().UTC()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpsertEpisodeTranslation)).
		WithArgs(sqlmock.AnyArg(), testEpisodeID, tenantID, locale, title).
		WillReturnRows(sqlmock.NewRows(episodeTranslationColumns).
			AddRow(uuid.Must(uuid.NewV7()), testEpisodeID, tenantID, locale, title, now, now))
}

// expectEpisodeTranslationsList expects the read of an episode's
// translations, answered with the one in locale.
func expectEpisodeTranslationsList(mock sqlmock.Sqlmock, tenantID uuid.UUID, episodeID driver.Value, locale, title string) {
	now := time.Now().UTC()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeTranslationsForTenant)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows(episodeTranslationColumns).
			AddRow(uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), tenantID, locale, title, now, now))
}

// The series page lists the episodes in their order and numbers them by it, so
// a reorder drops it in the transaction that writes the order.
func TestReorderEpisodesRevalidatesTheSeriesDetail(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	ids := []uuid.UUID{episodeTestID(1), episodeTestID(2)}
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	mock.ExpectBegin()
	expectLockSeriesByID(mock, tenantID, testSeriesID)
	expectListEpisodesBySeries(mock, tenantID, testSeriesID, addEpisodeRow(
		addEpisodeRow(episodeColumns(), ids[0], "EP001", 1),
		ids[1], "EP002", 2,
	))
	expectReorderEpisodes(mock, tenantID, testSeriesID, ids[1], ids[0])
	expectListEpisodesBySeries(mock, tenantID, testSeriesID, addEpisodeRow(
		addEpisodeRow(episodeColumns(), ids[1], "EP002", 1),
		ids[0], "EP001", 2,
	))
	expectRevalidationRecord(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()

	req := &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		SeriesId:           testSeriesID.String(),
		EpisodeIds:         []string{ids[1].String(), ids[0].String()},
		ExpectedEpisodeIds: []string{ids[0].String(), ids[1].String()},
	}

	expectNoEpisodeDetails(mock, tenantID)
	if _, err := client.ReorderEpisodes(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("ReorderEpisodes: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// Pages added to an episode that is already out are read from the cached
// viewer until something drops it.
func TestUploadEpisodeImagesRevalidatesTheSeriesDetail(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := testEpisodeID
	imageID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	expectEpisodeSeriesLookup(mock, tenantID, episodeID, testSeriesID)
	expectEpisodePageCount(mock, tenantID, episodeID, 0)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMaxEpisodeImageDisplayOrderByEpisodeID)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"max_display_order"}).AddRow(int32(0)))
	expectFirstPageBegin(mock, tenantID, episodeID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateEpisodeImage)).
		WithArgs(sqlmock.AnyArg(), tenantID, episodeID, int32(1)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "episode_id", "display_order", "created_at"}).
			AddRow(imageID, tenantID, episodeID, int32(1), now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateEpisodeImageVariant)).
		WithArgs(sqlmock.AnyArg(), tenantID, imageID, "w1", "s3", sqlmock.AnyArg(), "image/png", storedPageSize(t, oneByOnePNG), int32(1), int32(1), nil, nil, nil, nil, nil, nil).
		WillReturnRows(sqlmock.NewRows([]string{"id", "episode_image_id", "label", "storage_provider", "object_key", "content_type", "file_size_bytes", "width", "height", "created_at", "tenant_id", "master_object_key", "master_content_type", "master_x", "master_y", "master_width", "master_height"}).
			AddRow(uuid.Must(uuid.NewV7()), imageID, "w1", "s3", "obj-1", "image/png", storedPageSize(t, oneByOnePNG), int32(1), int32(1), now, tenantID, nil, nil, nil, nil, nil, nil))
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	expectRevalidationRecord(mock, tenantID)

	req := &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG, DisplayOrder: 0},
		},
	}

	if _, err := client.UploadEpisodeImages(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UploadEpisodeImages: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// The pages are stored one by one, so an upload that fails part way leaves the
// pages before the failure on the episode, and they are just as stale in a
// cache as the pages of an upload that succeeded.
func TestUploadEpisodeImagesRevalidatesThePagesStoredBeforeAFailure(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := testEpisodeID
	imageID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	expectEpisodeSeriesLookup(mock, tenantID, episodeID, testSeriesID)
	expectEpisodePageCount(mock, tenantID, episodeID, 0)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMaxEpisodeImageDisplayOrderByEpisodeID)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"max_display_order"}).AddRow(int32(0)))
	expectFirstPageBegin(mock, tenantID, episodeID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateEpisodeImage)).
		WithArgs(sqlmock.AnyArg(), tenantID, episodeID, int32(1)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "episode_id", "display_order", "created_at"}).
			AddRow(imageID, tenantID, episodeID, int32(1), now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateEpisodeImageVariant)).
		WithArgs(sqlmock.AnyArg(), tenantID, imageID, "w1", "s3", sqlmock.AnyArg(), "image/png", storedPageSize(t, oneByOnePNG), int32(1), int32(1), nil, nil, nil, nil, nil, nil).
		WillReturnRows(sqlmock.NewRows([]string{"id", "episode_image_id", "label", "storage_provider", "object_key", "content_type", "file_size_bytes", "width", "height", "created_at", "tenant_id", "master_object_key", "master_content_type", "master_x", "master_y", "master_width", "master_height"}).
			AddRow(uuid.Must(uuid.NewV7()), imageID, "w1", "s3", "obj-1", "image/png", storedPageSize(t, oneByOnePNG), int32(1), int32(1), now, tenantID, nil, nil, nil, nil, nil, nil))
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	expectRevalidationRecord(mock, tenantID)

	req := &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG, DisplayOrder: 0},
			{Filename: "002.png", ContentType: "image/png", Data: []byte("not an image"), DisplayOrder: 1},
		},
	}

	if _, err := client.UploadEpisodeImages(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UploadEpisodeImages code = %v, want invalid_argument for the second page (err=%v)", connect.CodeOf(err), err)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// The viewer shows an episode's pages in their order, so a reorder drops it in
// the transaction that writes the order.
func TestReorderEpisodeImagesRevalidatesTheSeriesDetail(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := testEpisodeID
	image1ID := uuid.Must(uuid.NewV7())
	image2ID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	imageColumns := []string{"id", "tenant_id", "episode_id", "display_order", "created_at", "content_type", "file_size_bytes", "width", "height"}
	mock.ExpectBegin()
	expectEpisodeLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeImagesByEpisodeID)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows(imageColumns).
			AddRow(image1ID, tenantID, episodeID, int32(1), now, "image/jpeg", int64(2048), int32(1600), int32(900)).
			AddRow(image2ID, tenantID, episodeID, int32(2), now, "image/jpeg", int64(2048), int32(1600), int32(900)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodeImageDisplayOrderByIDForEpisode)).
		WithArgs(int32(1), tenantID, image2ID, episodeID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodeImageDisplayOrderByIDForEpisode)).
		WithArgs(int32(2), tenantID, image1ID, episodeID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeImagesByEpisodeID)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows(imageColumns).
			AddRow(image2ID, tenantID, episodeID, int32(1), now, "image/jpeg", int64(2048), int32(1600), int32(900)).
			AddRow(image1ID, tenantID, episodeID, int32(2), now, "image/jpeg", int64(2048), int32(1600), int32(900)))

	req := &publiraadminv1.ReorderEpisodeImagesRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		ImageIds:  []string{image2ID.String(), image1ID.String()},
	}

	if _, err := client.ReorderEpisodeImages(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("ReorderEpisodeImages: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// A schedule saved over a published episode takes it down, which changes the
// series lists as much as publishing it does.
func TestUpdateEpisodePublishScheduleRevalidatesTheSeriesDetailAndLists(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	scheduledAt := now.Add(24 * time.Hour).Truncate(time.Second)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	mock.ExpectBegin()
	expectEpisodeReviewNotRequired(mock, tenantID)
	expectEpisodeScheduleSaveWithdrawing(mock, tenantID, sql.NullTime{Time: scheduledAt, Valid: true}, now.Add(-time.Hour))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows(getEpisodeByIDColumns).
			AddRow(testEpisodeID, "EPISODE001", "Episode", int32(1), int32(100), int32(24), nil, nil, int32(0), false, "scheduled", scheduledAt, nil, nil, nil, nil, nil, nil, nil, "all", testSeriesID))
	expectCatalogIndexSync(mock, tenantID, "series", testSeriesID)
	expectNoEpisodeUnpublishedWebhooks(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()

	req := &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId:   testEpisodeID.String(),
		ScheduledAt: scheduledAt.Format(time.RFC3339),
	}

	expectNoEpisodeDetails(mock, tenantID)
	if _, err := client.UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodePublicationRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// The surfaces an episode is shown on decide where it counts as its series'
// latest episode and as a free one, which the series lists answer with.
func TestUpdateEpisodeAvailabilityRevalidatesTheSeriesDetailAndLists(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	expectPublishedEpisodeLookup(mock, tenantID, nil)
	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodeAvailabilityByIDForTenant)).
		WithArgs(sql.NullString{String: "app", Valid: true}, tenantID, testEpisodeID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectCatalogIndexSync(mock, tenantID, "series", testSeriesID)
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()
	expectPublishedEpisodeLookup(mock, tenantID, "app")

	req := &publiraadminv1.UpdateEpisodeAvailabilityRequest{
		Tenant:       &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId:    testEpisodeID.String(),
		Availability: publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_APP,
	}

	expectNoEpisodeDetails(mock, tenantID)
	if _, err := client.UpdateEpisodeAvailability(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateEpisodeAvailability: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodePublicationRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// The series page lists the episodes by title and the viewer heads the body
// with it, so a rename drops them in the transaction that writes it.
func TestUpdateEpisodeTitleRevalidatesTheSeriesDetail(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	mock.ExpectBegin()
	expectEpisodeLock(mock, tenantID)
	expectEpisodeTranslationUpsert(mock, tenantID, "ja", "Episode")
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()
	expectPublishedEpisodeLookup(mock, tenantID, nil)
	expectEpisodeTranslationsList(mock, tenantID, testEpisodeID, "ja", "Episode")

	req := &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		Title:     "Episode",
	}

	expectNoEpisodeDetails(mock, tenantID)
	if _, err := client.UpdateEpisodeTitle(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateEpisodeTitle: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// A rename of an episode the tenant does not have is not_found, and rolls back
// before any drop is recorded: nothing a cache holds has changed.
func TestUpdateEpisodeTitleOfNoEpisodeIsNotFound(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockEpisodeByIDForTenant)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "has_text"}))
	mock.ExpectRollback()

	req := &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		Title:     "Episode",
	}

	if _, err := client.UpdateEpisodeTitle(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UpdateEpisodeTitle error = %v, want not_found", err)
	}
	assertExpectations(t, mock)
}

// The series page and the viewer show the price, and a price moved to or from
// zero makes the episode free or not, which the series lists answer with, so a
// pricing change drops both and queues its series' search sync.
func TestUpdateEpisodePricingRevalidatesTheSeriesDetailAndLists(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodePricingByIDForTenant)).
		WithArgs(int32(500), sql.NullInt32{Int32: 48, Valid: true}, sql.NullInt32{}, sql.NullInt32{}, sql.NullInt32{}, tenantID, testEpisodeID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectPublishedEpisodeLookup(mock, tenantID, nil)
	expectCatalogIndexSync(mock, tenantID, "series", testSeriesID)
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()

	req := &publiraadminv1.UpdateEpisodePricingRequest{
		Tenant:             &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId:          testEpisodeID.String(),
		Price:              500,
		ReadingPeriodHours: 48,
	}

	expectNoEpisodeDetails(mock, tenantID)
	if _, err := client.UpdateEpisodePricing(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateEpisodePricing: %v", err)
	}
	revalidations.waitForTags(t, wantEpisodePublicationRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// The rental is written with the permanent copy's terms, and comes back on
// the episode the call answers with.
func TestUpdateEpisodePricingWritesTheRental(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodePricingByIDForTenant)).
		WithArgs(int32(500), sql.NullInt32{}, sql.NullInt32{Int32: 200, Valid: true}, sql.NullInt32{Int32: 48, Valid: true}, sql.NullInt32{}, tenantID, testEpisodeID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows(getEpisodeByIDColumns).
			AddRow(testEpisodeID, "EPISODE001", "Episode", int32(1), int32(500), nil, int32(200), int32(48), int32(0), false, "published", nil, now, nil, nil, nil, nil, nil, nil, "all", testSeriesID))
	expectCatalogIndexSync(mock, tenantID, "series", testSeriesID)
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()

	expectNoEpisodeDetails(mock, tenantID)
	resp, err := client.UpdateEpisodePricing(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateEpisodePricingRequest{
		Tenant:            &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId:         testEpisodeID.String(),
		Price:             500,
		RentalPrice:       200,
		RentalPeriodHours: 48,
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePricing: %v", err)
	}
	if got := resp.Episode; got.RentalPrice != 200 || got.RentalPeriodHours != 48 {
		t.Fatalf("rental = (%d, %d), want (200, 48)", got.RentalPrice, got.RentalPeriodHours)
	}
	revalidations.waitForTags(t, wantEpisodePublicationRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// A rental is cheaper than the permanent copy and always expires, so anything
// else is refused before the listing is written, naming the field at fault.
func TestUpdateEpisodePricingRefusesARentalThatUndercutsNothing(t *testing.T) {
	cases := []struct {
		name                 string
		price, rental, hours int32
		wantField            string
	}{
		{name: "a rental of a free episode", price: 0, rental: 100, hours: 48, wantField: "rental_price"},
		{name: "a rental priced as the permanent copy", price: 500, rental: 500, hours: 48, wantField: "rental_price"},
		{name: "a rental priced above the permanent copy", price: 500, rental: 600, hours: 48, wantField: "rental_price"},
		{name: "a rental with no price", price: 500, rental: 0, hours: 48, wantField: "rental_price"},
		{name: "a rental with no period", price: 500, rental: 200, hours: 0, wantField: "rental_period_hours"},
		{name: "a rental with a negative period", price: 500, rental: 200, hours: -1, wantField: "rental_period_hours"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now)

			_, err := client.UpdateEpisodePricing(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateEpisodePricingRequest{
				Tenant:            &publiratypesv1.TenantContext{TenantId: tenantID.String()},
				EpisodeId:         testEpisodeID.String(),
				Price:             tc.price,
				RentalPrice:       tc.rental,
				RentalPeriodHours: tc.hours,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdateEpisodePricing error = %v, want invalid_argument", err)
			}
			assertBadRequestField(t, err, tc.wantField)
			assertExpectations(t, mock)
		})
	}
}

// A pricing change that reaches no row is not_found, and rolls back before any
// drop or sync is recorded.
func TestUpdateEpisodePricingOfNoEpisodeIsNotFound(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now)

	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateEpisodePricingByIDForTenant)).
		WithArgs(int32(500), sql.NullInt32{}, sql.NullInt32{}, sql.NullInt32{}, sql.NullInt32{}, tenantID, testEpisodeID).
		WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectRollback()

	req := &publiraadminv1.UpdateEpisodePricingRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		Price:     500,
	}

	if _, err := client.UpdateEpisodePricing(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UpdateEpisodePricing error = %v, want not_found", err)
	}
	assertExpectations(t, mock)
}

// The viewer shows the pages that are left, so a delete drops it in the
// transaction that takes the page out.
func TestDeleteEpisodeImageRevalidatesTheSeriesDetail(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	keptID := uuid.Must(uuid.NewV7())
	deletedID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now, revalidations.attach)

	imageColumns := []string{"id", "tenant_id", "episode_id", "display_order", "created_at", "content_type", "file_size_bytes", "width", "height"}
	expectPublishedEpisodeLookup(mock, tenantID, nil)
	mock.ExpectBegin()
	expectEpisodeLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.DeleteEpisodeImageByIDForEpisode)).
		WithArgs(tenantID, deletedID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows([]string{"display_order"}).AddRow(int32(1)))
	expectNoEpisodeReviewReopened(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeImagesByEpisodeID)).
		WithArgs(tenantID, testEpisodeID).
		WillReturnRows(sqlmock.NewRows(imageColumns).
			AddRow(keptID, tenantID, testEpisodeID, int32(2), now, "image/jpeg", int64(2048), int32(1600), int32(900)))

	req := &publiraadminv1.DeleteEpisodeImageRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: testEpisodeID.String(),
		ImageId:   deletedID.String(),
	}

	resp, err := client.DeleteEpisodeImage(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("DeleteEpisodeImage: %v", err)
	}
	if len(resp.Images) != 1 || resp.Images[0].Id != keptID.String() {
		t.Fatalf("answered pages = %v, want only %s", resp.Images, keptID)
	}
	revalidations.waitForTags(t, wantEpisodeRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

// A preview cannot open fewer than no pages, so a negative count is refused
// before the listing is written, naming the field.
func TestUpdateEpisodePricingRefusesANegativePreviewPageCount(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEpisodeClient(t, tenantID, userID, now)

	negative := int32(-1)
	_, err := client.UpdateEpisodePricing(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateEpisodePricingRequest{
		Tenant:           &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId:        testEpisodeID.String(),
		Price:            500,
		PreviewPageCount: &negative,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateEpisodePricing error = %v, want invalid_argument", err)
	}
	assertBadRequestField(t, err, "preview_page_count")
	assertExpectations(t, mock)
}
