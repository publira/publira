package adminapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/episodeimages"
	"github.com/publira/publira/server/internal/episodeimagesettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// withPageProcessor gives the server of env an image processing service.
func withPageProcessor(t *testing.T) func(*adminServer) {
	t.Helper()

	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, &pageProcessorStub{})
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc)
	service := httptest.NewServer(mux)
	t.Cleanup(service.Close)
	return func(server *adminServer) { server.pageProcessor = episodeimages.NewProcessor(service.URL) }
}

func getDBEpisodeImageSettings(env *adminDBEnv, tenant adminDBTenant) (*publiraadminv1.GetTenantEpisodeImageSettingsResponse, error) {
	return env.tenantSettingsClient().GetTenantEpisodeImageSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantEpisodeImageSettingsRequest{
		Tenant: tenant.tenantContext(),
	})
}

func shuffleDBPages(env *adminDBEnv, tenant adminDBTenant, shuffled bool, expectedRevision int64) (*publiraadminv1.UpdateTenantEpisodeImageSettingsResponse, error) {
	return env.tenantSettingsClient().UpdateTenantEpisodeImageSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateTenantEpisodeImageSettingsRequest{
		Tenant:           tenant.tenantContext(),
		Settings:         &publiraadminv1.TenantEpisodeImageSettings{PagesShuffled: shuffled},
		ExpectedRevision: expectedRevision,
	})
}

func assertDBPagesShuffled(t *testing.T, env *adminDBEnv, tenant adminDBTenant, shuffled bool, revision int64) {
	t.Helper()

	got, err := getDBEpisodeImageSettings(env, tenant)
	if err != nil {
		t.Fatalf("GetTenantEpisodeImageSettings: %v", err)
	}
	if got.Settings.PagesShuffled != shuffled || got.Revision != revision {
		t.Fatalf("%s: settings = %v, want pages_shuffled = %v at revision %d", tenant.Tenant.PublicID, got, shuffled, revision)
	}
}

func TestDBEpisodeImageSettingsAreOffUntilSavedAuditedAndRevalidated(t *testing.T) {
	t.Parallel()

	env := newReaderIconDBEnv(t, withPageProcessor(t))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	assertRecorded := func(changes int) {
		t.Helper()
		if audited := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND target_type = $3 AND target_id = $4",
			tenant.Tenant.ID, episodeimagesettings.ActionSettingsUpdated, episodeimagesettings.AuditTargetType, tenant.Tenant.PublicID); audited != changes {
			t.Fatalf("audit entries = %d, want %d", audited, changes)
		}
		tag := fmt.Sprintf("tenant:%s:series:detail", tenant.Tenant.ID)
		dropped := 0
		for _, revalidated := range env.revalidatedTags(t, tenant.Tenant) {
			if revalidated == tag {
				dropped++
			}
		}
		if dropped != changes {
			t.Fatalf("drops of %s = %d, want %d", tag, dropped, changes)
		}
	}

	assertDBPagesShuffled(t, env, tenant, false, 0)
	// What is saved already is no change.
	if saved, err := shuffleDBPages(env, tenant, false, 0); err != nil || saved.Revision != 0 {
		t.Fatalf("save of off over nothing = (%v, %v), want revision 0", saved, err)
	}
	assertRecorded(0)

	if saved, err := shuffleDBPages(env, tenant, true, 0); err != nil || !saved.Settings.PagesShuffled || saved.Revision != 1 {
		t.Fatalf("turning it on = (%v, %v), want it on at revision 1", saved, err)
	}
	assertDBPagesShuffled(t, env, tenant, true, 1)
	assertDBPagesShuffled(t, env, other, false, 0)
	assertRecorded(1)

	if saved, err := shuffleDBPages(env, tenant, true, 1); err != nil || saved.Revision != 1 {
		t.Fatalf("an unchanged save = (%v, %v), want revision 1", saved, err)
	}
	assertRecorded(1)

	for _, stale := range []int64{0, 2} {
		if _, err := shuffleDBPages(env, tenant, false, stale); connect.CodeOf(err) != connect.CodeFailedPrecondition || !connectErrorHasReason(t, err, rpcerrors.ReasonTenantSettingsChanged) {
			t.Fatalf("save over revision %d = %v, want failed_precondition with %s", stale, err, rpcerrors.ReasonTenantSettingsChanged)
		}
	}
	assertDBPagesShuffled(t, env, tenant, true, 1)

	if saved, err := shuffleDBPages(env, tenant, false, 1); err != nil || saved.Settings.PagesShuffled || saved.Revision != 2 {
		t.Fatalf("turning it off = (%v, %v), want it off at revision 2", saved, err)
	}
	assertRecorded(2)

	if _, err := env.tenantSettingsClient().UpdateTenantEpisodeImageSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateTenantEpisodeImageSettingsRequest{
		Tenant: tenant.tenantContext(), ExpectedRevision: 2,
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("save without settings = %v, want invalid_argument", err)
	}
}

// Without the image processing service nothing makes an atlas, so the setting
// cannot be turned on. One that is on from before is kept, can be turned off, and
// leaves the pages at the URLs of whole ones.
func TestDBEpisodePagesCannotBeShuffledWithoutTheImageProcessingService(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	if got, err := getDBEpisodeImageSettings(env, tenant); err != nil || got.PageShufflingAvailable {
		t.Fatalf("settings = (%v, %v), want page shuffling not available", got, err)
	}
	if _, err := shuffleDBPages(env, tenant, true, 0); connect.CodeOf(err) != connect.CodeFailedPrecondition || !connectErrorHasReason(t, err, rpcerrors.ReasonImageProcessorNotConfigured) {
		t.Fatalf("turning it on = %v, want failed_precondition with %s", err, rpcerrors.ReasonImageProcessorNotConfigured)
	}
	assertDBPagesShuffled(t, env, tenant, false, 0)

	if _, err := env.PG.DB.ExecContext(t.Context(), "INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled) VALUES ($1, true)", tenant.Tenant.ID); err != nil {
		t.Fatalf("insert tenant_episode_image_settings: %v", err)
	}
	assertDBPagesShuffled(t, env, tenant, true, 1)
	episodeID := env.episodeID(t, createDBEpisodeWithPages(t, env, tenant, createDBSeries(t, env.seriesClient(), tenant, "Paged Series"), 1))
	listed, err := env.seriesClient().ListEpisodeImages(testutil.WithBearer(t.Context(), tenant.token()), &publiraadminv1.ListEpisodeImagesRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID})
	if err != nil {
		t.Fatalf("ListEpisodeImages: %v", err)
	}
	assertPageURLs(t, listed.Images, 1, false)

	if saved, err := shuffleDBPages(env, tenant, false, 1); err != nil || saved.Settings.PagesShuffled {
		t.Fatalf("turning it off = (%v, %v), want it off", saved, err)
	}
}

func TestDBEpisodeImageSettingsAreWrittenByATenantAdminAlone(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, withPageProcessor(t))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER02", "editor@tenant-a.example.com", "Tenant A Editor", auth.RoleTenantEditor)
	auditor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER03", "auditor@tenant-a.example.com", "Tenant A Auditor", auth.RoleTenantAuditor)

	for _, member := range []adminDBTenant{tenant.as(editor), tenant.as(auditor)} {
		if got, err := getDBEpisodeImageSettings(env, member); err != nil || !got.PageShufflingAvailable {
			t.Fatalf("get as %s = (%v, %v), want page shuffling available", member.User.Email, got, err)
		}
		if _, err := shuffleDBPages(env, member, true, 0); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("update as %s = %v, want permission_denied", member.User.Email, err)
		}
	}
	// An admin of another tenant is nobody here.
	if _, err := env.tenantSettingsClient().UpdateTenantEpisodeImageSettings(testutil.WithBearer(t.Context(), other.token()), &publiraadminv1.UpdateTenantEpisodeImageSettingsRequest{
		Tenant:   tenant.tenantContext(),
		Settings: &publiraadminv1.TenantEpisodeImageSettings{PagesShuffled: true},
	}); err == nil {
		t.Fatal("an admin of another tenant turned it on")
	}
	if stored := env.countRows(t, "SELECT count(*) FROM tenant_episode_image_settings"); stored != 0 {
		t.Fatalf("stored settings = %d, want 0", stored)
	}
}

// assertPageURLs checks that each page has the URL of the delivery puzzle names,
// with the credential of an operator.
func assertPageURLs(t *testing.T, pages []*publiratypesv1.EpisodeImage, count int, puzzle bool) {
	t.Helper()

	if len(pages) != count {
		t.Fatalf("pages = %d, want %d", len(pages), count)
	}
	for _, page := range pages {
		want := "/images/episodes/" + page.Id + "?"
		if puzzle {
			want += "puzzle=1&"
		}
		if !strings.HasPrefix(page.ImageUrl, want+auth.MediaTokenQueryParam+"=") {
			t.Fatalf("image_url = %q, want %st=…", page.ImageUrl, want)
		}
	}
}

// Every answer that holds the pages of an episode names them by the setting.
func TestDBEpisodePageURLsFollowTheSetting(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, withPageProcessor(t))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	if _, err := shuffleDBPages(env, other, true, 0); err != nil {
		t.Fatalf("UpdateTenantEpisodeImageSettings: %v", err)
	}
	client := env.seriesClient()
	ctx := testutil.WithBearer(t.Context(), tenant.token())
	episodeID := env.episodeID(t, createDBEpisodeWithPages(t, env, tenant, createDBSeries(t, client, tenant, "Paged Series"), 2))

	for revision, shuffled := range []bool{false, true, false} {
		if revision > 0 {
			if _, err := shuffleDBPages(env, tenant, shuffled, int64(revision-1)); err != nil {
				t.Fatalf("UpdateTenantEpisodeImageSettings: %v", err)
			}
		}
		uploaded, err := client.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
			Tenant: tenant.tenantContext(), EpisodeId: episodeID,
			Images: []*publiraadminv1.EpisodeImageUpload{{ContentType: "image/png", Data: oneByOnePNG}},
		})
		if err != nil {
			t.Fatalf("UploadEpisodeImages: %v", err)
		}
		assertPageURLs(t, uploaded.Images, 1, shuffled)
		listed, err := client.ListEpisodeImages(ctx, &publiraadminv1.ListEpisodeImagesRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID})
		if err != nil {
			t.Fatalf("ListEpisodeImages: %v", err)
		}
		assertPageURLs(t, listed.Images, 3, shuffled)
		order := imageIDs(listed.Images)
		slices.Reverse(order)
		reordered, err := client.ReorderEpisodeImages(ctx, &publiraadminv1.ReorderEpisodeImagesRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID, ImageIds: order})
		if err != nil {
			t.Fatalf("ReorderEpisodeImages: %v", err)
		}
		assertPageURLs(t, reordered.Images, 3, shuffled)
		replaced, err := client.ReplaceEpisodeImage(ctx, &publiraadminv1.ReplaceEpisodeImageRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID, ImageId: order[0], ContentType: "image/png", Data: oneByOnePNG})
		if err != nil {
			t.Fatalf("ReplaceEpisodeImage: %v", err)
		}
		assertPageURLs(t, replaced.Images, 3, shuffled)
		left, err := client.DeleteEpisodeImage(ctx, &publiraadminv1.DeleteEpisodeImageRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID, ImageId: replaced.Images[0].Id})
		if err != nil {
			t.Fatalf("DeleteEpisodeImage: %v", err)
		}
		assertPageURLs(t, left.Images, 2, shuffled)
	}
}
