package adminapi

import (
	"context"
	"testing"
	"time"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Published series counts what readers can see now: a series scheduled for a
// later time is left out until then, and so is a draft.
func TestDBDashboardCountsOnlySeriesPublishedByNow(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "DASHPB", "dashpb.example.com", "Dashboard", "DASHPBADMIN1", "admin@dashpb.example.com")
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER001", Title: "Published", Published: true})
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER002", Title: "Scheduled", Published: true, PublishedAt: time.Now().Add(7 * 24 * time.Hour)})
	env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "DASHPBSER003", Title: "Draft"})

	dashboard, err := env.dashboardClient().GetDashboard(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.GetDashboardRequest{
		Tenant: admin.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetDashboard: %v", err)
	}
	if got := dashboard.Stats.PublishedSeriesCount; got != 1 {
		t.Fatalf("published series = %d, want 1", got)
	}
}
