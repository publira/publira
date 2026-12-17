package adminapi

import (
	"context"
	"slices"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// campaignBannerChangeAuditFixture is a tenant with an admin and two
// published banners: one to edit and one to delete.
type campaignBannerChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	edited  *publiraadminv1.AdminCampaignBanner
	deleted *publiraadminv1.AdminCampaignBanner
}

func newCampaignBannerChangeAuditFixture(t *testing.T) *campaignBannerChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	return &campaignBannerChangeAuditFixture{
		env:     env,
		admin:   admin,
		edited:  createCampaignBanner(t, env.campaignBannerClient(), admin, "/series", true),
		deleted: createCampaignBanner(t, env.campaignBannerClient(), admin, "/labels", true),
	}
}

// changeAll makes every banner write once, and answers each RPC's error by
// its name and the public ID of the banner the create made.
func (f *campaignBannerChangeAuditFixture) changeAll(t *testing.T) (map[string]error, string) {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.campaignBannerClient()
	errs := map[string]error{}

	startsAt, endsAt := openWindow()
	created, err := client.CreateCampaignBanner(ctx, &publiraadminv1.CreateCampaignBannerRequest{
		Tenant:           tenant,
		LinkUrl:          "/genres",
		StartsAt:         startsAt,
		EndsAt:           endsAt,
		Published:        true,
		ImageData:        aspectJPEG(t, 1600, 900),
		ImageContentType: "image/jpeg",
	})
	errs["CreateCampaignBanner"] = err
	_, errs["UpdateCampaignBanner"] = client.UpdateCampaignBanner(ctx, &publiraadminv1.UpdateCampaignBannerRequest{
		Tenant:           tenant,
		CampaignBannerId: f.edited.Id,
		LinkUrl:          "https://campaign.example.com/winter",
		StartsAt:         f.edited.StartsAt,
		EndsAt:           f.edited.EndsAt,
		Published:        true,
	})
	expected, reordered := reversedIDs(listCampaignBanners(t, client, f.admin))
	_, errs["ReorderCampaignBanners"] = client.ReorderCampaignBanners(ctx, &publiraadminv1.ReorderCampaignBannersRequest{
		Tenant:                    tenant,
		CampaignBannerIds:         reordered,
		ExpectedCampaignBannerIds: expected,
	})
	_, errs["DeleteCampaignBanner"] = client.DeleteCampaignBanner(ctx, &publiraadminv1.DeleteCampaignBannerRequest{Tenant: tenant, CampaignBannerId: f.deleted.Id})
	return errs, created.GetBanner().GetPublicId()
}

// Every banner write lands its entry with nothing from the recorder.
func TestDBCampaignBannerWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newCampaignBannerChangeAuditFixture(t)
	errs, created := f.changeAll(t)
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "campaign_banner_created", created)
	f.env.wantChangeAuditEntry(t, f.admin, "campaign_banner_updated", f.edited.PublicId)
	f.env.wantChangeAuditEntry(t, f.admin, "campaign_banners_reordered", f.admin.Tenant.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "campaign_banner_deleted", f.deleted.PublicId)
}

// A banner write whose entry cannot be written changes nothing.
func TestDBCampaignBannerWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newCampaignBannerChangeAuditFixture(t)
	before := campaignBannerLinks(listCampaignBanners(t, f.env.campaignBannerClient(), f.admin))
	f.env.refuseAuditEntries(t)
	errs, _ := f.changeAll(t)
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
	}

	if after := campaignBannerLinks(listCampaignBanners(t, f.env.campaignBannerClient(), f.admin)); !slices.Equal(after, before) {
		t.Errorf("banners = %v, want them as they were: %v", after, before)
	}
}
