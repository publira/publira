package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// wantNoReorderEntry fails the test unless audit_logs holds no entry of action
// for actor's tenant.
func (e *adminDBEnv) wantNoReorderEntry(t *testing.T, actor adminDBTenant, action string) {
	t.Helper()

	if got := e.countRows(t, `SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2`, actor.Tenant.ID, action); got != 0 {
		t.Errorf("%s entries after an unchanged order = %d, want 0", action, got)
	}
}

// An episode order that moves no episode is no change, and writes no entry.
func TestDBReorderEpisodesWritesNoEntryForAnUnchangedOrder(t *testing.T) {
	t.Parallel()

	f := newEpisodeChangeAuditFixture(t)
	client := f.env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	listed, err := client.ListEpisodes(ctx, &publiraadminv1.ListEpisodesRequest{Tenant: f.admin.tenantContext(), SeriesId: f.series.ID.String(), Limit: 100})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	current, _ := reversedIDs(listed.Episodes)
	if _, err := client.ReorderEpisodes(ctx, &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             f.admin.tenantContext(),
		SeriesId:           f.series.ID.String(),
		EpisodeIds:         current,
		ExpectedEpisodeIds: current,
	}); err != nil {
		t.Fatalf("ReorderEpisodes to the same order: %v", err)
	}
	f.env.wantNoReorderEntry(t, f.admin, "episodes_reordered")
}

// A volume order that moves no volume is no change, and writes no entry.
func TestDBReorderVolumesWritesNoEntryForAnUnchangedOrder(t *testing.T) {
	t.Parallel()

	f := newVolumeChangeAuditFixture(t)
	current := make([]string, 0, len(volumeChangeAuditWrites))
	for _, name := range volumeChangeAuditWrites {
		current = append(current, f.volumeID(name))
	}
	if _, err := f.env.seriesClient().ReorderVolumes(f.ctx(), &publiraadminv1.ReorderVolumesRequest{
		Tenant:            f.admin.tenantContext(),
		SeriesId:          f.series.ID.String(),
		VolumeIds:         current,
		ExpectedVolumeIds: current,
	}); err != nil {
		t.Fatalf("ReorderVolumes to the same order: %v", err)
	}
	f.env.wantNoReorderEntry(t, f.admin, "volumes_reordered")
}

// A genre or creator role order that moves nothing is no change, and writes
// no entry.
func TestDBReorderVocabularyWritesNoEntryForAnUnchangedOrder(t *testing.T) {
	t.Parallel()

	f := newVocabularyChangeAuditFixture(t)
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	roles := f.env.creatorRoleClient()
	currentRoles, _ := reversedIDs(listCreatorRoles(t, roles, f.admin))
	if _, err := roles.ReorderCreatorRoles(ctx, &publiraadminv1.ReorderCreatorRolesRequest{Tenant: tenant, CreatorRoleIds: currentRoles, ExpectedCreatorRoleIds: currentRoles}); err != nil {
		t.Fatalf("ReorderCreatorRoles to the same order: %v", err)
	}
	genres := f.env.genreClient()
	currentGenres, _ := reversedIDs(listGenres(t, genres, f.admin))
	if _, err := genres.ReorderGenres(ctx, &publiraadminv1.ReorderGenresRequest{Tenant: tenant, GenreIds: currentGenres, ExpectedGenreIds: currentGenres}); err != nil {
		t.Fatalf("ReorderGenres to the same order: %v", err)
	}
	f.env.wantNoReorderEntry(t, f.admin, "creator_roles_reordered")
	f.env.wantNoReorderEntry(t, f.admin, "genres_reordered")
}

// A campaign banner order that moves no banner is no change, and writes no
// entry.
func TestDBReorderCampaignBannersWritesNoEntryForAnUnchangedOrder(t *testing.T) {
	t.Parallel()

	f := newCampaignBannerChangeAuditFixture(t)
	client := f.env.campaignBannerClient()
	current, _ := reversedIDs(listCampaignBanners(t, client, f.admin))
	if _, err := client.ReorderCampaignBanners(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.ReorderCampaignBannersRequest{
		Tenant:                    f.admin.tenantContext(),
		CampaignBannerIds:         current,
		ExpectedCampaignBannerIds: current,
	}); err != nil {
		t.Fatalf("ReorderCampaignBanners to the same order: %v", err)
	}
	f.env.wantNoReorderEntry(t, f.admin, "campaign_banners_reordered")
}
