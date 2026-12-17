package adminapi

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// eyeCatchAspectChangeAuditFixture is a tenant with an admin and one of each
// record whose eye-catch takes a ratio of its own: a series, a label, and a
// genre with a whole eye-catch, an episode with one, and a campaign banner
// with its image.
type eyeCatchAspectChangeAuditFixture struct {
	env       *adminDBEnv
	admin     adminDBTenant
	series    string
	seriesID  string
	label     string
	labelID   string
	genre     string
	genreID   string
	banner    string
	bannerID  string
	episode   string
	episodeID string
}

func newEyeCatchAspectChangeAuditFixture(t *testing.T) *eyeCatchAspectChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), admin.token())
	series, err := env.seriesClient().CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{
		Tenant:                   admin.tenantContext(),
		Title:                    "Series with an eye-catch",
		EyeCatchImageData:        aspectJPEG(t, 2400, 3200),
		EyeCatchImageContentType: "image/jpeg",
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	label, err := env.labelClient().CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{
		Tenant:                   admin.tenantContext(),
		Name:                     "Label with an eye-catch",
		EyeCatchImageData:        aspectJPEG(t, 2400, 3200),
		EyeCatchImageContentType: "image/jpeg",
	})
	if err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	genre := createGenreWithEyeCatch(t, env.genreClient(), admin, "Fantasy")
	banner := createCampaignBanner(t, env.campaignBannerClient(), admin, "/series", true)
	episode := createDBEpisodeWithPages(t, env, admin, series.Series.PublicId, 0)
	episodeID := env.episodeID(t, episode)
	uploadDBEpisodeEyeCatch(t, env, admin, episodeID)
	return &eyeCatchAspectChangeAuditFixture{
		env:       env,
		admin:     admin,
		series:    series.Series.PublicId,
		seriesID:  series.Series.Id,
		label:     label.Label.PublicId,
		labelID:   label.Label.Id,
		genre:     genre.PublicId,
		genreID:   genre.Id,
		banner:    banner.PublicId,
		bannerID:  banner.Id,
		episode:   episode,
		episodeID: episodeID,
	}
}

// uploadAll uploads a landscape image to each of the fixture's records, and
// answers each RPC's error by its name.
func (f *eyeCatchAspectChangeAuditFixture) uploadAll(t *testing.T) map[string]error {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	image := aspectJPEG(t, 1600, 900)
	errs := map[string]error{}
	_, errs["UploadSeriesEyeCatchAspectImage"] = f.env.seriesClient().UploadSeriesEyeCatchAspectImage(ctx, &publiraadminv1.UploadSeriesEyeCatchAspectImageRequest{
		Tenant: tenant, SeriesId: f.seriesID, VariantType: "landscape", ImageData: image, ImageContentType: "image/jpeg",
	})
	_, errs["UploadLabelEyeCatchAspectImage"] = f.env.labelClient().UploadLabelEyeCatchAspectImage(ctx, &publiraadminv1.UploadLabelEyeCatchAspectImageRequest{
		Tenant: tenant, LabelId: f.labelID, VariantType: "landscape", ImageData: image, ImageContentType: "image/jpeg",
	})
	_, errs["UploadGenreEyeCatchAspectImage"] = f.env.genreClient().UploadGenreEyeCatchAspectImage(ctx, &publiraadminv1.UploadGenreEyeCatchAspectImageRequest{
		Tenant: tenant, GenreId: f.genreID, VariantType: "landscape", ImageData: image, ImageContentType: "image/jpeg",
	})
	_, errs["UploadCampaignBannerAspectImage"] = f.env.campaignBannerClient().UploadCampaignBannerAspectImage(ctx, &publiraadminv1.UploadCampaignBannerAspectImageRequest{
		Tenant: tenant, CampaignBannerId: f.bannerID, VariantType: "landscape", ImageData: image, ImageContentType: "image/jpeg",
	})
	_, errs["UploadEpisodeEyeCatchAspectImage"] = f.env.seriesClient().UploadEpisodeEyeCatchAspectImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchAspectImageRequest{
		Tenant: tenant, EpisodeId: f.episodeID, VariantType: "landscape", ImageData: image, ImageContentType: "image/jpeg",
	})
	return errs
}

// landscapeVariants answers the IDs of the landscape variant rows of each
// table the fixture's records keep their images in. An upload replaces the
// rows of its ratio, so a set that changed is an upload that committed.
func (f *eyeCatchAspectChangeAuditFixture) landscapeVariants(t *testing.T) map[string][]string {
	t.Helper()

	variants := map[string][]string{}
	for _, table := range []string{"series_image_variants", "label_image_variants", "genre_image_variants", "campaign_banner_image_variants", "episode_eye_catch_image_variants"} {
		rows, err := f.env.PG.DB.QueryContext(context.Background(),
			fmt.Sprintf("SELECT id::text FROM %s WHERE tenant_id = $1 AND variant_type = 'landscape' ORDER BY id", table),
			f.admin.Tenant.ID)
		if err != nil {
			t.Fatalf("list %s: %v", table, err)
		}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatalf("scan %s: %v", table, err)
			}
			variants[table] = append(variants[table], id)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			t.Fatalf("list %s: %v", table, err)
		}
		if len(variants[table]) == 0 {
			t.Fatalf("%s holds no landscape variant to replace", table)
		}
	}
	return variants
}

// Every ratio upload lands its entry with nothing from the recorder.
func TestDBEyeCatchAspectUploadsWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newEyeCatchAspectChangeAuditFixture(t)
	for name, err := range f.uploadAll(t) {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "series_eye_catch_aspect_image_uploaded", f.series+"/landscape")
	f.env.wantChangeAuditEntry(t, f.admin, "label_eye_catch_aspect_image_uploaded", f.label+"/landscape")
	f.env.wantChangeAuditEntry(t, f.admin, "genre_eye_catch_aspect_image_uploaded", f.genre+"/landscape")
	f.env.wantChangeAuditEntry(t, f.admin, "campaign_banner_aspect_image_uploaded", f.banner+"/landscape")
	f.env.wantChangeAuditEntry(t, f.admin, "episode_eye_catch_aspect_image_uploaded", f.episode+"/landscape")
}

// A ratio upload whose entry cannot be written replaces nothing.
func TestDBEyeCatchAspectUploadsRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newEyeCatchAspectChangeAuditFixture(t)
	before := f.landscapeVariants(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.uploadAll(t) {
		wantInternalWithoutEntry(t, name, err)
	}

	after := f.landscapeVariants(t)
	for table, ids := range before {
		if !slices.Equal(after[table], ids) {
			t.Errorf("%s landscape variants = %v, want them kept: %v", table, after[table], ids)
		}
	}
}
