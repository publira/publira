package adminapi

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	"github.com/publira/publira/server/internal/ownerimages"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// With the image processing service configured, every image but an episode page
// is stored as the service made it, the first one and the one that replaces it,
// and artwork with the master every variant of it names. A failure of the
// service stores nothing and says nothing of itself, and an animation is refused
// without asking it.
func TestDBUploadedImagesAreMadeByTheImageProcessingService(t *testing.T) {
	t.Parallel()

	stub, url := imageprocessortest.StartStub(t, 4000, 4000)
	store := &recordingStorageProvider{}
	env := newAdminDBEnvWith(t, store, openMailGuard(), nil, nil, func(server *adminServer) {
		server.imageProcessor = ownerimages.NewProcessor(url)
	})
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "IMGSERIES001", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "IMGEPISODE01", Price: 300})
	volume, err := env.seriesClient().CreateVolume(ctx, &publiraadminv1.CreateVolumeRequest{
		Tenant: tenant.tenantContext(), SeriesId: series.ID.String(), Title: "Volume", Price: 300, Currency: "USD",
	})
	if err != nil {
		t.Fatalf("CreateVolume: %v", err)
	}
	startsAt, endsAt := openWindow()
	image := brandingSourcePNG(t, 8, 8)
	crop := &publiratypesv1.ImageCropRect{X: 0, Y: 0, Width: 4000, Height: 4000}

	bannerID := ""
	genres := 0
	uploads := []struct {
		name     string
		variants int
		// table holds the variants of artwork, which is stored with a master.
		table  string
		upload func() error
	}{
		{"UploadSeriesEyeCatchImage", 12, "series_image_variants", func() error {
			_, err := env.seriesClient().UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
				Tenant: tenant.tenantContext(), SeriesId: series.ID.String(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadSeriesEyeCatchAspectImage", 3, "series_image_variants", func() error {
			_, err := env.seriesClient().UploadSeriesEyeCatchAspectImage(ctx, &publiraadminv1.UploadSeriesEyeCatchAspectImageRequest{
				Tenant: tenant.tenantContext(), SeriesId: series.ID.String(), VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadEpisodeEyeCatchImage", 12, "episode_eye_catch_image_variants", func() error {
			_, err := env.seriesClient().UploadEpisodeEyeCatchImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchImageRequest{
				Tenant: tenant.tenantContext(), EpisodeId: episode.ID.String(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadEpisodeEyeCatchAspectImage", 3, "episode_eye_catch_image_variants", func() error {
			_, err := env.seriesClient().UploadEpisodeEyeCatchAspectImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchAspectImageRequest{
				Tenant: tenant.tenantContext(), EpisodeId: episode.ID.String(), VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadVolumeCoverImage", 12, "volume_cover_image_variants", func() error {
			_, err := env.seriesClient().UploadVolumeCoverImage(ctx, &publiraadminv1.UploadVolumeCoverImageRequest{
				Tenant: tenant.tenantContext(), VolumeId: volume.Volume.Id, ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"CreateGenre", 12, "genre_image_variants", func() error {
			genres++
			_, err := env.genreClient().CreateGenre(ctx, &publiraadminv1.CreateGenreRequest{
				Tenant: tenant.tenantContext(), Name: fmt.Sprintf("Genre %d", genres), EyeCatchImageData: image, EyeCatchImageContentType: "image/png",
			})
			return err
		}},
		{"CreateLabel", 12, "label_image_variants", func() error {
			_, err := env.labelClient().CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{
				Tenant: tenant.tenantContext(), Name: "Label", EyeCatchImageData: image, EyeCatchImageContentType: "image/png",
			})
			return err
		}},
		{"CreateCreator", 1, "", func() error {
			_, err := env.creatorClient().CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{
				Tenant: tenant.tenantContext(), Name: "Creator", IconImageData: image, IconImageContentType: "image/png", IconImageCrop: crop,
			})
			return err
		}},
		{"CreateCampaignBanner", 3, "campaign_banner_image_variants", func() error {
			created, err := env.campaignBannerClient().CreateCampaignBanner(ctx, &publiraadminv1.CreateCampaignBannerRequest{
				Tenant: tenant.tenantContext(), LinkUrl: "/series/IMGSERIES001", StartsAt: startsAt, EndsAt: endsAt, ImageData: image, ImageContentType: "image/png",
			})
			if err == nil {
				bannerID = created.Banner.Id
			}
			return err
		}},
		{"UploadCampaignBannerAspectImage", 3, "campaign_banner_image_variants", func() error {
			_, err := env.campaignBannerClient().UploadCampaignBannerAspectImage(ctx, &publiraadminv1.UploadCampaignBannerAspectImageRequest{
				Tenant: tenant.tenantContext(), CampaignBannerId: bannerID, VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadTenantIcon", 1, "", func() error {
			_, err := env.themeClient().UploadTenantIcon(ctx, &publiraadminv1.UploadTenantIconRequest{
				Tenant: tenant.tenantContext(), IconData: image, IconContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantLogo", 1, "", func() error {
			_, err := env.themeClient().UploadTenantLogo(ctx, &publiraadminv1.UploadTenantLogoRequest{
				Tenant: tenant.tenantContext(), LogoData: image, LogoContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantSignInImage", 1, "", func() error {
			_, err := env.themeClient().UploadTenantSignInImage(ctx, &publiraadminv1.UploadTenantSignInImageRequest{
				Tenant: tenant.tenantContext(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantBrandMark", 1, "", func() error {
			_, err := env.brandMarkClient().UploadTenantBrandMark(ctx, &publiraadminv1.UploadTenantBrandMarkRequest{
				Tenant: tenant.tenantContext(), Kind: publiratypesv1.TenantBrandMarkKind_TENANT_BRAND_MARK_KIND_APP_STORE_BADGE,
				ImageData: image, ImageContentType: "image/png", TermsUrl: brandMarkGuidelineURLOf(t, publiratypesv1.TenantBrandMarkKind_TENANT_BRAND_MARK_KIND_APP_STORE_BADGE), TermsAccepted: true,
			})
			return err
		}},
		{"UploadReaderIconPreset", 1, "", func() error {
			_, err := env.tenantSettingsClient().UploadReaderIconPreset(ctx, &publiraadminv1.UploadReaderIconPresetRequest{
				Tenant: tenant.tenantContext(), IconData: image, IconContentType: "image/png", IconCrop: crop,
			})
			return err
		}},
	}
	for _, tc := range uploads {
		t.Run(tc.name, func(t *testing.T) {
			for _, turn := range []string{"first", "second"} {
				before := len(store.recorded())
				if err := tc.upload(); err != nil {
					t.Fatalf("the %s image: %v", turn, err)
				}
				stored := store.recorded()[before:]
				if tc.table != "" {
					master := stored[0]
					stored = stored[1:]
					if string(master.Data) != imageprocessortest.StubMaster || master.ContentType != "image/jxl" {
						t.Fatalf("%s holds %d bytes of %s, want the master of the %s image", master.ObjectKey, len(master.Data), master.ContentType, turn)
					}
					var named int
					// table is one of this test's own literals, never test input.
					if err := env.PG.DB.QueryRowContext(ctx, `
						SELECT count(*) FROM `+tc.table+`
						WHERE master_object_key = $1 AND master_content_type = 'image/jxl'
							AND (master_x, master_y, master_width, master_height) = (0, 0, 4000, 4000)
					`, master.ObjectKey).Scan(&named); err != nil {
						t.Fatalf("count the variants of the master: %v", err)
					}
					if named != tc.variants {
						t.Fatalf("variants of the %s image that name its master = %d, want %d", turn, named, tc.variants)
					}
				}
				if len(stored) != tc.variants {
					t.Fatalf("objects stored of the %s image = %d, want %d", turn, len(stored), tc.variants)
				}
				for _, object := range stored {
					if string(object.Data) != imageprocessortest.StubImage || object.ContentType != "image/png" {
						t.Fatalf("%s holds %d bytes of %s, want what the service made", object.ObjectKey, len(object.Data), object.ContentType)
					}
				}
			}

			stub.Fail(nil, connect.NewError(connect.CodeInternal, "the codec panicked"))
			defer stub.Fail(nil, nil)
			before := len(store.recorded())
			err := tc.upload()
			if connectErr, ok := errors.AsType[*connect.Error](err); !ok || connectErr.Code() != connect.CodeInternal || connectErr.Message() != "internal server error" {
				t.Fatalf("error while the service fails = %v, want internal without its text", err)
			}
			if stored := len(store.recorded()) - before; stored != 0 {
				t.Fatalf("a failure of the service stored %d objects", stored)
			}

			// The stub takes any image, as the service of the release before takes
			// the first one of an animated GIF or PNG.
			stub.Fail(nil, nil)
			still := image
			defer func() { image = still }()
			for _, name := range []string{"animation.gif", "animation.png", "animation.webp"} {
				inspected, _ := stub.Requests()
				if image, err = os.ReadFile("../../../crates/image-codec/fixtures/originals/" + name); err != nil {
					t.Fatal(err)
				}
				err := tc.upload()
				if connect.CodeOf(err) != connect.CodeInvalidArgument || badRequestReason(t, err) != rpcerrors.FieldReasonImageAnimated {
					t.Fatalf("%s: error = %v, want invalid_argument %s", name, err, rpcerrors.FieldReasonImageAnimated)
				}
				if asked, _ := stub.Requests(); asked != inspected {
					t.Fatalf("%s: the service was asked for an animation", name)
				}
			}
			if stored := len(store.recorded()) - before; stored != 0 {
				t.Fatalf("animations stored %d objects", stored)
			}
		})
	}
}

// A set of presets with no room for another is told so before the service is
// asked for one.
func TestDBAFullSetOfReaderIconPresetsAsksForNoIcon(t *testing.T) {
	t.Parallel()

	stub, url := imageprocessortest.StartStub(t, 400, 400)
	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.imageProcessor = ownerimages.NewProcessor(url)
	})
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	upload := func() error {
		_, err := env.tenantSettingsClient().UploadReaderIconPreset(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadReaderIconPresetRequest{
			Tenant: tenant.tenantContext(), IconData: brandingSourcePNG(t, 8, 8), IconContentType: "image/png",
		})
		return err
	}
	for range maxReaderIconPresets {
		if err := upload(); err != nil {
			t.Fatalf("UploadReaderIconPreset: %v", err)
		}
	}
	if err := upload(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UploadReaderIconPreset past the limit = %v, want failed_precondition", err)
	}
	if inspected, _ := stub.Requests(); inspected != maxReaderIconPresets {
		t.Fatalf("icons asked for = %d, want %d", inspected, maxReaderIconPresets)
	}
}

// The formats only the service reads are taken where there is one, declared or
// not.
func TestUploadedImagesMayBeInTheFormatsOfTheService(t *testing.T) {
	t.Parallel()

	for file, contentType := range map[string]string{
		"pq-10bit.heic":  "image/heic",
		"hlg-10bit.avif": "image/avif",
		"pq-10bit.jxl":   "image/jxl",
	} {
		data, err := os.ReadFile("../../../crates/image-codec/fixtures/hdr/" + file)
		if err != nil {
			t.Fatal(err)
		}
		for _, declared := range []string{contentType, ""} {
			with := &adminServer{imageProcessor: ownerimages.NewProcessor("http://image-processor.invalid")}
			got, err := with.normalizeUploadedImage(data, declared, "image_data", "image_content_type")
			if err != nil || got.ContentType != contentType {
				t.Errorf("%s declared %q with the service: %+v, %v", file, declared, got, err)
			}
			_, err = (&adminServer{}).normalizeUploadedImage(data, declared, "image_data", "image_content_type")
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Errorf("%s declared %q without the service: error = %v, want invalid_argument", file, declared, err)
			}
		}
	}
}
