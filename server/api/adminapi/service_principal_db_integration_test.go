package adminapi

import (
	"context"
	"slices"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/creatorroles"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

const testWebServiceToken = "test-web-service-token-of-32-bytes"

func TestDBServiceTokenReadsTheGenresOfTheTenantItNames(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithServiceToken(t, testutil.ServiceToken(t, testWebServiceToken))
	tenantA := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	tenantB := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	env.PG.SeedGenre(t, tenantA.Tenant.ID, testutil.GenreSeed{Name: "Fantasy", Slug: "fantasy"})
	env.PG.SeedGenre(t, tenantB.Tenant.ID, testutil.GenreSeed{Name: "Mystery", Slug: "mystery"})
	client := env.genreClient()

	listed, err := client.ListGenres(testutil.WithBearer(context.Background(), testWebServiceToken), &publiraadminv1.ListGenresRequest{
		Tenant: tenantA.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListGenres: %v", err)
	}
	if got := genreNames(listed.Genres); !slices.Equal(got, []string{"Fantasy"}) {
		t.Fatalf("genres = %v, want only tenant A's", got)
	}

	// An operator's session keeps working beside the token.
	if got := genreNames(listGenres(t, client, tenantA)); !slices.Equal(got, []string{"Fantasy"}) {
		t.Fatalf("genres read by the operator = %v, want [Fantasy]", got)
	}
}

// Every read on the allowlist has to answer without a user behind the call, and
// answer what every member of staff is answered, because the console caches the
// one answer for all of them. A handler that starts reading the session fails
// here rather than in the console.
func TestDBServiceTokenAnswersEveryAllowlistedRead(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithServiceToken(t, testutil.ServiceToken(t, testWebServiceToken))
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	auditor := admin.as(env.PG.SeedTenantUser(t, admin.Tenant.ID, "TAUSER02", "auditor@tenant-a.example.com", "Tenant A Auditor", auth.RoleTenantAuditor))
	tenantID, tenantCtx := admin.Tenant.ID, admin.tenantContext()
	planClient := publiraadminv1connect.NewAdminSubscriptionPlanServiceClient(connect.NewClient(connecthttp.NewTransport(env.Server.Client(), env.Server.URL)))

	label := env.PG.SeedLabel(t, tenantID, testutil.LabelSeed{Name: "Label"})
	creator := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{Name: "Creator"})
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{Title: "Series", LabelID: label.ID})
	env.PG.SeedSeriesCreator(t, tenantID, series.ID, creator.ID, creatorroles.Defaults[0].Name)
	episode := env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{Title: "Episode"})
	env.PG.SeedVolume(t, tenantID, series.ID, testutil.VolumeSeed{Title: "Volume", EpisodeIDs: []uuid.UUID{episode.ID}})
	env.PG.SeedCampaignBanner(t, tenantID, testutil.CampaignBannerSeed{AltText: "Banner"})
	env.PG.SeedCoinSettings(t, tenantID, testutil.CoinSettingsSeed{Names: map[string]string{"en": "Coin"}})
	env.PG.SeedCoinPack(t, tenantID, testutil.CoinPackSeed{Coins: 100, Price: 1000})
	env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Name: "Plan", PriceAmount: 500})
	page := env.PG.SeedPage(t, tenantID, testutil.PageSeed{Title: "Page"})
	if _, err := env.PG.DB.ExecContext(t.Context(),
		"INSERT INTO episode_reviews (id, tenant_id, episode_id, submitted_by_user_id, decision, decided_by_user_id, decided_at, comment) VALUES ($1, $2, $3, $4, 'returned', $4, now(), 'Fix page 3')",
		uuid.Must(uuid.NewV7()), tenantID, episode.ID, admin.User.ID); err != nil {
		t.Fatalf("seed an episode review: %v", err)
	}
	announcement, err := env.announcementClient().CreateAnnouncement(testutil.WithBearer(t.Context(), admin.token()), &publiraadminv1.CreateAnnouncementRequest{
		Tenant:       tenantCtx,
		Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Announcement", Body: "Body."}},
	})
	if err != nil {
		t.Fatalf("CreateAnnouncement: %v", err)
	}

	reads := map[string]func(context.Context) (proto.Message, error){
		publiraadminv1connect.AdminGenreServiceListGenresProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.genreClient().ListGenres(ctx, &publiraadminv1.ListGenresRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminCreatorRoleServiceListCreatorRolesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.creatorRoleClient().ListCreatorRoles(ctx, &publiraadminv1.ListCreatorRolesRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminCreatorServiceListCreatorsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.creatorClient().ListCreators(ctx, &publiraadminv1.ListCreatorsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminCreatorServiceListCreatorCreditsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.creatorClient().ListCreatorCredits(ctx, &publiraadminv1.ListCreatorCreditsRequest{Tenant: tenantCtx, CreatorId: creator.ID.String()})
		},
		publiraadminv1connect.AdminLabelServiceListLabelsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.labelClient().ListLabels(ctx, &publiraadminv1.ListLabelsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminLabelServiceGetLabelProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.labelClient().GetLabel(ctx, &publiraadminv1.GetLabelRequest{Tenant: tenantCtx, PublicId: label.PublicID})
		},
		publiraadminv1connect.AdminSeriesServiceListSeriesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListSeries(ctx, &publiraadminv1.ListSeriesRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminSeriesServiceGetSeriesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenantCtx, PublicId: series.PublicID})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodes(ctx, &publiraadminv1.ListEpisodesRequest{Tenant: tenantCtx, SeriesId: series.ID.String()})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodesByPublicationDateProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodesByPublicationDate(ctx, &publiraadminv1.ListEpisodesByPublicationDateRequest{Tenant: tenantCtx, StartDate: "2026-01-01", EndDate: "2026-01-31"})
		},
		publiraadminv1connect.AdminSeriesServiceGetEpisodeProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().GetEpisode(ctx, &publiraadminv1.GetEpisodeRequest{Tenant: tenantCtx, SeriesPublicId: series.PublicID, PublicId: episode.PublicID})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodeCreditsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodeCredits(ctx, &publiraadminv1.ListEpisodeCreditsRequest{Tenant: tenantCtx, EpisodeId: episode.ID.String()})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodeFreeWindowsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodeFreeWindows(ctx, &publiraadminv1.ListEpisodeFreeWindowsRequest{Tenant: tenantCtx, Scope: &publiraadminv1.ListEpisodeFreeWindowsRequest_SeriesId{SeriesId: series.ID.String()}})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodeCampaignPricesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodeCampaignPrices(ctx, &publiraadminv1.ListEpisodeCampaignPricesRequest{Tenant: tenantCtx, Scope: &publiraadminv1.ListEpisodeCampaignPricesRequest_EpisodeId{EpisodeId: episode.ID.String()}})
		},
		publiraadminv1connect.AdminSeriesServiceGetSeriesWaitFreeSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().GetSeriesWaitFreeSettings(ctx, &publiraadminv1.GetSeriesWaitFreeSettingsRequest{Tenant: tenantCtx, SeriesId: series.ID.String()})
		},
		publiraadminv1connect.AdminSeriesServiceGetSeriesFreeAfterSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().GetSeriesFreeAfterSettings(ctx, &publiraadminv1.GetSeriesFreeAfterSettingsRequest{Tenant: tenantCtx, SeriesId: series.ID.String()})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodeReviewsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodeReviews(ctx, &publiraadminv1.ListEpisodeReviewsRequest{Tenant: tenantCtx, EpisodeId: episode.ID.String()})
		},
		publiraadminv1connect.AdminSeriesServiceListEpisodesInReviewProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListEpisodesInReview(ctx, &publiraadminv1.ListEpisodesInReviewRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminSeriesServiceListVolumesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.seriesClient().ListVolumes(ctx, &publiraadminv1.ListVolumesRequest{Tenant: tenantCtx, SeriesId: series.ID.String()})
		},
		publiraadminv1connect.AdminDashboardServiceGetDashboardProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.dashboardClient().GetDashboard(ctx, &publiraadminv1.GetDashboardRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminAnnouncementServiceListAnnouncementsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.announcementClient().ListAnnouncements(ctx, &publiraadminv1.ListAnnouncementsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminAnnouncementServiceGetAnnouncementProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.announcementClient().GetAnnouncement(ctx, &publiraadminv1.GetAnnouncementRequest{Tenant: tenantCtx, AnnouncementId: announcement.Announcement.Id})
		},
		publiraadminv1connect.AdminCampaignBannerServiceListCampaignBannersProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.campaignBannerClient().ListCampaignBanners(ctx, &publiraadminv1.ListCampaignBannersRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminCoinServiceListCoinPacksProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.coinClient().ListCoinPacks(ctx, &publiraadminv1.ListCoinPacksRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminCoinServiceGetTenantCoinSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.coinClient().GetTenantCoinSettings(ctx, &publiraadminv1.GetTenantCoinSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminPagesServiceListPagesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.pagesClient().ListPages(ctx, &publiraadminv1.ListPagesRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.AdminPagesServiceGetPageProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.pagesClient().GetPage(ctx, &publiraadminv1.GetPageRequest{Tenant: tenantCtx, PageId: page.ID.String()})
		},
		publiraadminv1connect.AdminPagesServiceListVersionsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.pagesClient().ListVersions(ctx, &publiraadminv1.ListVersionsRequest{Tenant: tenantCtx, PageId: page.ID.String()})
		},
		publiraadminv1connect.AdminPagesServiceListPageTranslationsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.pagesClient().ListPageTranslations(ctx, &publiraadminv1.ListPageTranslationsRequest{Tenant: tenantCtx, PageId: page.ID.String()})
		},
		publiraadminv1connect.AdminSubscriptionPlanServiceListSubscriptionPlanNamesProcedure: func(ctx context.Context) (proto.Message, error) {
			return planClient.ListSubscriptionPlanNames(ctx, &publiraadminv1.ListSubscriptionPlanNamesRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantBrandMarkServiceListTenantBrandMarksProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.brandMarkClient().ListTenantBrandMarks(ctx, &publiraadminv1.ListTenantBrandMarksRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantThemeServiceGetTenantThemeProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.themeClient().GetTenantTheme(ctx, &publiraadminv1.GetTenantThemeRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantThemeServiceGetTenantDarkThemeProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.themeClient().GetTenantDarkTheme(ctx, &publiraadminv1.GetTenantDarkThemeRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantReaderIconPolicyProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantReaderIconPolicy(ctx, &publiraadminv1.GetTenantReaderIconPolicyRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceListReaderIconPresetsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().ListReaderIconPresets(ctx, &publiraadminv1.ListReaderIconPresetsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantPurchaseSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantPurchaseSettings(ctx, &publiraadminv1.GetTenantPurchaseSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantTaxSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantTaxSettings(ctx, &publiraadminv1.GetTenantTaxSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantCrawlerSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantCrawlerSettings(ctx, &publiraadminv1.GetTenantCrawlerSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantEpisodeReviewSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantEpisodeReviewSettings(ctx, &publiraadminv1.GetTenantEpisodeReviewSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantEpisodeImageSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantEpisodeImageSettings(ctx, &publiraadminv1.GetTenantEpisodeImageSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantCommentSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantCommentSettings(ctx, &publiraadminv1.GetTenantCommentSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantAgeVerificationProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantAgeVerification(ctx, &publiraadminv1.GetTenantAgeVerificationRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantSignUpSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantSignUpSettings(ctx, &publiraadminv1.GetTenantSignUpSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantCreatorPageSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantCreatorPageSettings(ctx, &publiraadminv1.GetTenantCreatorPageSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantLegalPagesProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantLegalPages(ctx, &publiraadminv1.GetTenantLegalPagesRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantRetentionSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantRetentionSettings(ctx, &publiraadminv1.GetTenantRetentionSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantCommunityLimitSettingsProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantCommunityLimitSettings(ctx, &publiraadminv1.GetTenantCommunityLimitSettingsRequest{Tenant: tenantCtx})
		},
		publiraadminv1connect.TenantSettingsServiceGetTenantMobileAppAssociationProcedure: func(ctx context.Context) (proto.Message, error) {
			return env.tenantSettingsClient().GetTenantMobileAppAssociation(ctx, &publiraadminv1.GetTenantMobileAppAssociationRequest{Tenant: tenantCtx})
		},
	}
	for procedure := range serviceProcedures {
		if _, ok := reads[procedure]; !ok {
			t.Errorf("%s is on the allowlist but not exercised here", procedure)
		}
	}
	for procedure, read := range reads {
		t.Run(procedure, func(t *testing.T) {
			answered, err := read(testutil.WithBearer(t.Context(), testWebServiceToken))
			if err != nil {
				t.Fatalf("%s: %v", procedure, err)
			}
			for _, seat := range []adminDBTenant{admin, auditor} {
				want, err := read(testutil.WithBearer(t.Context(), seat.token()))
				if err != nil {
					t.Fatalf("%s as %s: %v", procedure, seat.User.Role, err)
				}
				if !proto.Equal(answered, want) {
					t.Errorf("%s answered the service credential %v, want what a %s is answered: %v", procedure, answered, seat.User.Role, want)
				}
			}
		})
	}
}

func TestDBServiceTokenIsRefusedOutsideTheAllowlist(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithServiceToken(t, testutil.ServiceToken(t, testWebServiceToken))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	creator := env.PG.SeedCreator(t, tenant.Tenant.ID, testutil.CreatorSeed{Name: "Creator"})
	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{Title: "Series"})
	episode := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{Title: "Episode"})
	tenantCtx := tenant.tenantContext()

	calls := map[string]func(context.Context) error{
		"a write": func(ctx context.Context) error {
			_, err := env.genreClient().CreateGenre(testutil.WithBearer(ctx, testWebServiceToken), &publiraadminv1.CreateGenreRequest{Tenant: tenantCtx, Name: "Fantasy"})
			return err
		},
		"a tenant_auditor read that the allowlist leaves out": func(ctx context.Context) error {
			_, err := env.tenantSettingsClient().GetTenantTimezone(testutil.WithBearer(ctx, testWebServiceToken), &publiraadminv1.GetTenantTimezoneRequest{Tenant: tenantCtx})
			return err
		},
		"a tenant_admin read": func(ctx context.Context) error {
			_, err := env.userClient().ListReaders(testutil.WithBearer(ctx, testWebServiceToken), &publiraadminv1.ListReadersRequest{Tenant: tenantCtx})
			return err
		},
		"a read whose answer depends on the caller's role": func(ctx context.Context) error {
			_, err := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(env.Server.Client(), env.Server.URL))).GetCreator(testutil.WithBearer(ctx, testWebServiceToken), &publiraadminv1.GetCreatorRequest{Tenant: tenantCtx, PublicId: creator.PublicID})
			return err
		},
		"a read that signs per-user media tokens": func(ctx context.Context) error {
			_, err := env.seriesClient().ListEpisodeImages(testutil.WithBearer(ctx, testWebServiceToken), &publiraadminv1.ListEpisodeImagesRequest{Tenant: tenantCtx, EpisodeId: episode.ID.String()})
			return err
		},
	}
	for name, call := range calls {
		t.Run(name, func(t *testing.T) {
			if code := connect.CodeOf(call(t.Context())); code != connect.CodePermissionDenied {
				t.Fatalf("code = %v, want %v", code, connect.CodePermissionDenied)
			}
		})
	}
	if count := env.countRows(t, "SELECT count(*) FROM genres WHERE tenant_id = $1", tenant.Tenant.ID); count != 0 {
		t.Fatalf("genres = %d, want the refused write to have stored none", count)
	}
}

func TestDBServiceTokenIsUnauthenticatedUnlessItIsTheConfiguredOne(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		configured *auth.ServiceToken
		bearer     string
	}{
		"a different token":          {configured: testutil.ServiceToken(t, testWebServiceToken), bearer: "not-" + testWebServiceToken},
		"a server with no token set": {configured: nil, bearer: testWebServiceToken},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			env := newAdminDBEnvWithServiceToken(t, tt.configured)
			tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
			client := env.genreClient()

			_, err := client.ListGenres(testutil.WithBearer(t.Context(), tt.bearer), &publiraadminv1.ListGenresRequest{Tenant: tenant.tenantContext()})
			if code := connect.CodeOf(err); code != connect.CodeUnauthenticated {
				t.Fatalf("ListGenres code = %v, want %v", code, connect.CodeUnauthenticated)
			}
			_, err = client.CreateGenre(testutil.WithBearer(t.Context(), tt.bearer), &publiraadminv1.CreateGenreRequest{Tenant: tenant.tenantContext(), Name: "Fantasy"})
			if code := connect.CodeOf(err); code != connect.CodeUnauthenticated {
				t.Fatalf("CreateGenre code = %v, want %v", code, connect.CodeUnauthenticated)
			}
		})
	}
}
