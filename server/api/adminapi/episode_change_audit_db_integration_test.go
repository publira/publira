package adminapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/creatorroles"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// episodeChangeAuditFixture is a tenant with an admin, a creator, and a series
// with an episode for each episode write, since most of them file the same
// action on the episode they change.
type episodeChangeAuditFixture struct {
	env      *adminDBEnv
	admin    adminDBTenant
	series   testutil.Series
	creator  testutil.Creator
	role     testutil.CreatorRole
	episodes map[string]testutil.Episode
	// pages holds the pages seeded on the episodes whose pages a write changes.
	pages map[string][]uuid.UUID
}

// episodeChangeAuditWrites names the episode writes, each of which is given
// an episode of its own.
var episodeChangeAuditWrites = []string{
	"UpdateEpisodeTitle",
	"UpdateEpisodePricing",
	"UpdateEpisodePublishSchedule",
	"UpdateEpisodeLayout",
	"UpdateEpisodeAvailability",
	"UpdateEpisodePurchaseAvailability",
	"UpdateEpisodeText",
	"ReorderEpisodeImages",
	"DeleteEpisodeImage",
	"ReplaceEpisodeImage",
	"UploadEpisodeImages",
	"UploadEpisodeEyeCatchImage",
	"DeleteEpisodeEyeCatchImage",
	"ReplaceEpisodeCredits",
	"BulkEditEpisodeCredits",
}

func newEpisodeChangeAuditFixture(t *testing.T) *episodeChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series"})
	f := &episodeChangeAuditFixture{
		env:      env,
		admin:    admin,
		series:   series,
		creator:  env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "CREATOR01", Name: "Author A"}),
		role:     env.PG.CreatorRoleByName(t, tenantID, creatorroles.Defaults[0].Name),
		episodes: map[string]testutil.Episode{},
		pages:    map[string][]uuid.UUID{},
	}
	for index, name := range episodeChangeAuditWrites {
		f.episodes[name] = env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{
			PublicID: "EPISODE" + string(rune('A'+index)),
			Title:    name,
		})
	}
	f.pages["ReorderEpisodeImages"] = []uuid.UUID{
		env.PG.SeedEpisodeImage(t, tenantID, f.episodes["ReorderEpisodeImages"].ID, 1),
		env.PG.SeedEpisodeImage(t, tenantID, f.episodes["ReorderEpisodeImages"].ID, 2),
	}
	f.pages["DeleteEpisodeImage"] = []uuid.UUID{env.PG.SeedEpisodeImage(t, tenantID, f.episodes["DeleteEpisodeImage"].ID, 1)}
	f.pages["ReplaceEpisodeImage"] = []uuid.UUID{env.PG.SeedEpisodeImage(t, tenantID, f.episodes["ReplaceEpisodeImage"].ID, 1)}
	// The eye-catch the deletion takes away is put there through the console,
	// which files an entry of its own on the episode.
	uploadDBEpisodeEyeCatch(t, env, admin, f.episodes["DeleteEpisodeEyeCatchImage"].ID.String())
	return f
}

func (f *episodeChangeAuditFixture) episodeID(name string) string {
	return f.episodes[name].ID.String()
}

func (f *episodeChangeAuditFixture) credit() *publiraadminv1.EpisodeCreatorCredit {
	return &publiraadminv1.EpisodeCreatorCredit{CreatorId: f.creator.ID.String(), RoleId: f.role.ID.String()}
}

// writeAll makes each of the episode writes the console records and answers
// each RPC's error by its name.
func (f *episodeChangeAuditFixture) writeAll(t *testing.T) map[string]error {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.seriesClient()
	errs := map[string]error{}
	_, errs["CreateEpisode"] = client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{Tenant: tenant, SeriesId: f.series.ID.String(), Title: "Created episode"})
	_, errs["UpdateEpisodeTitle"] = client.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{Tenant: tenant, EpisodeId: f.episodeID("UpdateEpisodeTitle"), Title: "Renamed episode"})
	_, errs["UpdateEpisodePricing"] = client.UpdateEpisodePricing(ctx, &publiraadminv1.UpdateEpisodePricingRequest{Tenant: tenant, EpisodeId: f.episodeID("UpdateEpisodePricing"), ReadingPeriodHours: 24})
	_, errs["UpdateEpisodePublishSchedule"] = client.UpdateEpisodePublishSchedule(ctx, &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      tenant,
		EpisodeId:   f.episodeID("UpdateEpisodePublishSchedule"),
		ScheduledAt: time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second).Format(time.RFC3339),
	})
	_, errs["UpdateEpisodeLayout"] = client.UpdateEpisodeLayout(ctx, &publiraadminv1.UpdateEpisodeLayoutRequest{
		Tenant:           tenant,
		EpisodeId:        f.episodeID("UpdateEpisodeLayout"),
		ReadingDirection: publiratypesv1.ReadingDirection_READING_DIRECTION_LEFT_TO_RIGHT,
	})
	_, errs["UpdateEpisodeAvailability"] = client.UpdateEpisodeAvailability(ctx, &publiraadminv1.UpdateEpisodeAvailabilityRequest{
		Tenant:       tenant,
		EpisodeId:    f.episodeID("UpdateEpisodeAvailability"),
		Availability: publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_APP,
	})
	_, errs["UpdateEpisodePurchaseAvailability"] = client.UpdateEpisodePurchaseAvailability(ctx, &publiraadminv1.UpdateEpisodePurchaseAvailabilityRequest{
		Tenant:               tenant,
		EpisodeId:            f.episodeID("UpdateEpisodePurchaseAvailability"),
		PurchaseAvailability: publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_WEB,
	})
	_, errs["UpdateEpisodeText"] = client.UpdateEpisodeText(ctx, &publiraadminv1.UpdateEpisodeTextRequest{Tenant: tenant, EpisodeId: f.episodeID("UpdateEpisodeText"), Text: novelText("body")})
	reordered := f.pages["ReorderEpisodeImages"]
	_, errs["ReorderEpisodeImages"] = client.ReorderEpisodeImages(ctx, &publiraadminv1.ReorderEpisodeImagesRequest{
		Tenant:    tenant,
		EpisodeId: f.episodeID("ReorderEpisodeImages"),
		ImageIds:  []string{reordered[1].String(), reordered[0].String()},
	})
	_, errs["DeleteEpisodeImage"] = client.DeleteEpisodeImage(ctx, &publiraadminv1.DeleteEpisodeImageRequest{
		Tenant:    tenant,
		EpisodeId: f.episodeID("DeleteEpisodeImage"),
		ImageId:   f.pages["DeleteEpisodeImage"][0].String(),
	})
	_, errs["ReplaceEpisodeImage"] = client.ReplaceEpisodeImage(ctx, &publiraadminv1.ReplaceEpisodeImageRequest{
		Tenant:      tenant,
		EpisodeId:   f.episodeID("ReplaceEpisodeImage"),
		ImageId:     f.pages["ReplaceEpisodeImage"][0].String(),
		Filename:    "001.png",
		ContentType: "image/png",
		Data:        oneByOnePNG,
	})
	_, errs["UploadEpisodeImages"] = client.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    tenant,
		EpisodeId: f.episodeID("UploadEpisodeImages"),
		Images:    []*publiraadminv1.EpisodeImageUpload{{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG}},
	})
	_, errs["UploadEpisodeEyeCatchImage"] = client.UploadEpisodeEyeCatchImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchImageRequest{
		Tenant:           tenant,
		EpisodeId:        f.episodeID("UploadEpisodeEyeCatchImage"),
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	_, errs["DeleteEpisodeEyeCatchImage"] = client.DeleteEpisodeEyeCatchImage(ctx, &publiraadminv1.DeleteEpisodeEyeCatchImageRequest{Tenant: tenant, EpisodeId: f.episodeID("DeleteEpisodeEyeCatchImage")})
	_, errs["ReplaceEpisodeCredits"] = client.ReplaceEpisodeCredits(ctx, &publiraadminv1.ReplaceEpisodeCreditsRequest{
		Tenant:         tenant,
		EpisodeId:      f.episodeID("ReplaceEpisodeCredits"),
		CreatorCredits: []*publiraadminv1.EpisodeCreatorCredit{f.credit()},
	})
	_, errs["BulkEditEpisodeCredits"] = client.BulkEditEpisodeCredits(ctx, &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     tenant,
		SeriesId:   f.series.ID.String(),
		EpisodeIds: []string{f.episodeID("BulkEditEpisodeCredits")},
		Operation:  &publiraadminv1.BulkEditEpisodeCreditsRequest_Add{Add: &publiraadminv1.AddEpisodeCreditOperation{Credit: f.credit()}},
	})
	listed, err := client.ListEpisodes(ctx, &publiraadminv1.ListEpisodesRequest{Tenant: tenant, SeriesId: f.series.ID.String(), Limit: 100})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	expected, reversed := reversedIDs(listed.Episodes)
	_, errs["ReorderEpisodes"] = client.ReorderEpisodes(ctx, &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             tenant,
		SeriesId:           f.series.ID.String(),
		EpisodeIds:         reversed,
		ExpectedEpisodeIds: expected,
	})
	return errs
}

// Every episode write lands its entry with nothing from the recorder.
func TestDBEpisodeWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newEpisodeChangeAuditFixture(t)
	for name, err := range f.writeAll(t) {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	var created string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `
		SELECT e.public_id FROM episodes e JOIN episode_translations tr ON tr.episode_id = e.id
		WHERE e.tenant_id = $1 AND tr.title = 'Created episode'
	`, f.admin.Tenant.ID).Scan(&created); err != nil {
		t.Fatalf("read the created episode: %v", err)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "episode_created", created)
	for _, name := range []string{
		"UpdateEpisodeTitle",
		"UpdateEpisodePricing",
		"UpdateEpisodeLayout",
		"UpdateEpisodeAvailability",
		"UpdateEpisodePurchaseAvailability",
		"UpdateEpisodeText",
		"ReorderEpisodeImages",
		"DeleteEpisodeImage",
		"ReplaceEpisodeImage",
		"UploadEpisodeEyeCatchImage",
	} {
		f.env.wantChangeAuditEntry(t, f.admin, "episode_updated", f.episodes[name].PublicID)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "episode_scheduled", f.episodes["UpdateEpisodePublishSchedule"].PublicID)
	// One entry is the upload of the fixture, the other the deletion.
	if got := f.env.changeAuditEntries(t, f.admin, "episode_updated", f.episodes["DeleteEpisodeEyeCatchImage"].PublicID); got != 2 {
		t.Errorf("episode_updated entries on the episode whose eye-catch was deleted = %d, want 2", got)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "episode_image_uploaded", f.episodes["UploadEpisodeImages"].PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_credits_replaced", f.episodes["ReplaceEpisodeCredits"].PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_credits_bulk_edited", f.series.PublicID)
	f.env.wantReorderAuditEntry(t, f.admin, "episodes_reordered", "series", f.series.PublicID)
}

// An upload is one entry however many pages it stores, and the entry is there
// exactly when a page is: an upload that fails part way keeps the one for the
// pages before the failure, and one that stores nothing files none.
func TestDBAnEpisodePageUploadWritesOneEntry(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series"})
	page := func(data []byte) *publiraadminv1.EpisodeImageUpload {
		return &publiraadminv1.EpisodeImageUpload{Filename: "page.png", ContentType: "image/png", Data: data}
	}
	for index, tc := range []struct {
		name        string
		images      []*publiraadminv1.EpisodeImageUpload
		wantCode    connect.Code
		wantPages   int
		wantEntries int
	}{
		{"every page is stored", []*publiraadminv1.EpisodeImageUpload{page(oneByOnePNG), page(oneByOnePNG), page(oneByOnePNG)}, 0, 3, 1},
		{"a later page is refused", []*publiraadminv1.EpisodeImageUpload{page(oneByOnePNG), page(oneByOnePNG), page(nil)}, connect.CodeInvalidArgument, 2, 1},
		{"the first page is refused", []*publiraadminv1.EpisodeImageUpload{page(nil), page(oneByOnePNG)}, connect.CodeInvalidArgument, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE" + string(rune('A'+index))})
			_, err := env.seriesClient().UploadEpisodeImages(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UploadEpisodeImagesRequest{
				Tenant:    admin.tenantContext(),
				EpisodeId: episode.ID.String(),
				Images:    tc.images,
			})
			if tc.wantCode == 0 && err != nil {
				t.Fatalf("UploadEpisodeImages: %v", err)
			}
			if tc.wantCode != 0 && connect.CodeOf(err) != tc.wantCode {
				t.Fatalf("UploadEpisodeImages = %v, want %v", err, tc.wantCode)
			}
			if got := env.countRows(t, "SELECT count(*) FROM episode_images WHERE episode_id = $1", episode.ID); got != tc.wantPages {
				t.Errorf("pages stored = %d, want %d", got, tc.wantPages)
			}
			if got := env.changeAuditEntries(t, admin, "episode_image_uploaded", episode.PublicID); got != tc.wantEntries {
				t.Errorf("episode_image_uploaded entries = %d, want %d", got, tc.wantEntries)
			}
		})
	}
}

func TestDBPublishingAnEpisodeWritesItsPublicationAction(t *testing.T) {
	t.Parallel()

	f := newEpisodeChangeAuditFixture(t)
	episode := f.episodes["UpdateEpisodePublishSchedule"]
	f.env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, episode.ID, 1)
	if _, err := f.env.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      f.admin.tenantContext(),
		EpisodeId:   episode.ID.String(),
		ScheduledAt: "2000-01-01T00:00:00Z",
	}); err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "episode_published", episode.PublicID)
	if got := f.env.changeAuditEntries(t, f.admin, "episode_updated", episode.PublicID); got != 0 {
		t.Errorf("episode_updated entries on a published episode = %d, want 0", got)
	}
}

func TestDBWithdrawingAnEpisodeWritesItsPublicationAction(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series", Published: true})
	episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Status: testutil.EpisodeStatusPublished})
	_, err := env.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      admin.tenantContext(),
		EpisodeId:   episode.ID.String(),
		ScheduledAt: time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second).Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	env.wantChangeAuditEntry(t, admin, "episode_unpublished", episode.PublicID)
	if got := env.changeAuditEntries(t, admin, "episode_scheduled", episode.PublicID); got != 0 {
		t.Errorf("episode_scheduled entries on a withdrawn episode = %d, want 0", got)
	}
}

func TestDBSavingAPastTimeOnAnAlreadyPublishedEpisodeWritesNoAction(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series", Published: true})
	episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Status: testutil.EpisodeStatusPublished})
	_, err := env.seriesClient().UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      admin.tenantContext(),
		EpisodeId:   episode.ID.String(),
		ScheduledAt: "2000-01-01T00:00:00Z",
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	for _, action := range []string{"episode_updated", "episode_published", "episode_scheduled", "episode_unpublished"} {
		if got := env.changeAuditEntries(t, admin, action, episode.PublicID); got != 0 {
			t.Errorf("%s entries on an unchanged episode = %d, want 0", action, got)
		}
	}
}

// An episode write whose entry cannot be written changes nothing.
func TestDBEpisodeWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newEpisodeChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.writeAll(t) {
		wantInternalWithoutEntry(t, name, err)
	}

	id := func(name string) uuid.UUID { return f.episodes[name].ID }
	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM episodes WHERE series_id = $1", []any{f.series.ID}, len(episodeChangeAuditWrites)},
		{"SELECT count(*) FROM episode_translations WHERE episode_id = $1 AND title = 'Renamed episode'", []any{id("UpdateEpisodeTitle")}, 0},
		{"SELECT count(*) FROM episode_listings WHERE episode_id = $1 AND reading_period_hours IS NULL", []any{id("UpdateEpisodePricing")}, 1},
		{"SELECT count(*) FROM episode_listings WHERE episode_id = $1 AND scheduled_at IS NULL", []any{id("UpdateEpisodePublishSchedule")}, 1},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND reading_direction IS NULL", []any{id("UpdateEpisodeLayout")}, 1},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND availability IS NULL", []any{id("UpdateEpisodeAvailability")}, 1},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND purchase_availability IS NULL", []any{id("UpdateEpisodePurchaseAvailability")}, 1},
		{"SELECT count(*) FROM episode_texts WHERE episode_id = $1", []any{id("UpdateEpisodeText")}, 0},
		{"SELECT count(*) FROM episode_images WHERE id = $1 AND display_order = 1", []any{f.pages["ReorderEpisodeImages"][0]}, 1},
		{"SELECT count(*) FROM episode_images WHERE id = $1", []any{f.pages["DeleteEpisodeImage"][0]}, 1},
		{"SELECT count(*) FROM episode_images WHERE id = $1", []any{f.pages["ReplaceEpisodeImage"][0]}, 1},
		{"SELECT count(*) FROM episode_images WHERE episode_id = $1", []any{id("UploadEpisodeImages")}, 0},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND eye_catch_image_id IS NULL", []any{id("UploadEpisodeEyeCatchImage")}, 1},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND eye_catch_image_id IS NOT NULL", []any{id("DeleteEpisodeEyeCatchImage")}, 1},
		{"SELECT count(*) FROM episode_creators WHERE episode_id = $1", []any{id("ReplaceEpisodeCredits")}, 0},
		{"SELECT count(*) FROM episode_creators WHERE episode_id = $1", []any{id("BulkEditEpisodeCredits")}, 0},
		{"SELECT count(*) FROM episodes WHERE id = $1 AND order_index = 1", []any{id(episodeChangeAuditWrites[0])}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
