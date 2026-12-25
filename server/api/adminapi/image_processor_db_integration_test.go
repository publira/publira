package adminapi

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	"github.com/publira/publira/server/internal/ownerimages"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// With the image processing service configured, every image but an episode page
// is stored as the service made it, the first one and the one that replaces it,
// and a failure of the service stores nothing and says nothing of itself.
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
	crop := &publirattypesv1.ImageCropRect{X: 0, Y: 0, Width: 4000, Height: 4000}

	bannerID := ""
	genres := 0
	uploads := []struct {
		name     string
		variants int
		upload   func() error
	}{
		{"UploadSeriesEyeCatchImage", 12, func() error {
			_, err := env.seriesClient().UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
				Tenant: tenant.tenantContext(), SeriesId: series.ID.String(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadSeriesEyeCatchAspectImage", 3, func() error {
			_, err := env.seriesClient().UploadSeriesEyeCatchAspectImage(ctx, &publiraadminv1.UploadSeriesEyeCatchAspectImageRequest{
				Tenant: tenant.tenantContext(), SeriesId: series.ID.String(), VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadEpisodeEyeCatchImage", 12, func() error {
			_, err := env.seriesClient().UploadEpisodeEyeCatchImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchImageRequest{
				Tenant: tenant.tenantContext(), EpisodeId: episode.ID.String(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadEpisodeEyeCatchAspectImage", 3, func() error {
			_, err := env.seriesClient().UploadEpisodeEyeCatchAspectImage(ctx, &publiraadminv1.UploadEpisodeEyeCatchAspectImageRequest{
				Tenant: tenant.tenantContext(), EpisodeId: episode.ID.String(), VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadVolumeCoverImage", 12, func() error {
			_, err := env.seriesClient().UploadVolumeCoverImage(ctx, &publiraadminv1.UploadVolumeCoverImageRequest{
				Tenant: tenant.tenantContext(), VolumeId: volume.Volume.Id, ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"CreateGenre", 12, func() error {
			genres++
			_, err := env.genreClient().CreateGenre(ctx, &publiraadminv1.CreateGenreRequest{
				Tenant: tenant.tenantContext(), Name: fmt.Sprintf("Genre %d", genres), EyeCatchImageData: image, EyeCatchImageContentType: "image/png",
			})
			return err
		}},
		{"CreateLabel", 12, func() error {
			_, err := env.labelClient().CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{
				Tenant: tenant.tenantContext(), Name: "Label", EyeCatchImageData: image, EyeCatchImageContentType: "image/png",
			})
			return err
		}},
		{"CreateCreator", 1, func() error {
			_, err := env.creatorClient().CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{
				Tenant: tenant.tenantContext(), Name: "Creator", IconImageData: image, IconImageContentType: "image/png", IconImageCrop: crop,
			})
			return err
		}},
		{"CreateCampaignBanner", 3, func() error {
			created, err := env.campaignBannerClient().CreateCampaignBanner(ctx, &publiraadminv1.CreateCampaignBannerRequest{
				Tenant: tenant.tenantContext(), LinkUrl: "/series/IMGSERIES001", StartsAt: startsAt, EndsAt: endsAt, ImageData: image, ImageContentType: "image/png",
			})
			if err == nil {
				bannerID = created.Banner.Id
			}
			return err
		}},
		{"UploadCampaignBannerAspectImage", 3, func() error {
			_, err := env.campaignBannerClient().UploadCampaignBannerAspectImage(ctx, &publiraadminv1.UploadCampaignBannerAspectImageRequest{
				Tenant: tenant.tenantContext(), CampaignBannerId: bannerID, VariantType: "square", ImageData: image, ImageContentType: "image/png", Crop: crop,
			})
			return err
		}},
		{"UploadTenantIcon", 1, func() error {
			_, err := env.themeClient().UploadTenantIcon(ctx, &publiraadminv1.UploadTenantIconRequest{
				Tenant: tenant.tenantContext(), IconData: image, IconContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantLogo", 1, func() error {
			_, err := env.themeClient().UploadTenantLogo(ctx, &publiraadminv1.UploadTenantLogoRequest{
				Tenant: tenant.tenantContext(), LogoData: image, LogoContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantSignInImage", 1, func() error {
			_, err := env.themeClient().UploadTenantSignInImage(ctx, &publiraadminv1.UploadTenantSignInImageRequest{
				Tenant: tenant.tenantContext(), ImageData: image, ImageContentType: "image/png",
			})
			return err
		}},
		{"UploadTenantBrandMark", 1, func() error {
			_, err := env.brandMarkClient().UploadTenantBrandMark(ctx, &publiraadminv1.UploadTenantBrandMarkRequest{
				Tenant: tenant.tenantContext(), Kind: publirattypesv1.TenantBrandMarkKind_TENANT_BRAND_MARK_KIND_APP_STORE_BADGE,
				ImageData: image, ImageContentType: "image/png", TermsUrl: brandMarkGuidelineURLOf(t, publirattypesv1.TenantBrandMarkKind_TENANT_BRAND_MARK_KIND_APP_STORE_BADGE), TermsAccepted: true,
			})
			return err
		}},
		{"UploadReaderIconPreset", 1, func() error {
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
