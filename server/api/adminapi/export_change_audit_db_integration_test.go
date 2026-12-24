package adminapi

import (
	"context"
	"testing"

	"github.com/publira/publira/server/internal/auditexport"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// exportChangeAuditPeriod is the period every export of these tests covers,
// by its target ID in the audit log.
const exportChangeAuditPeriod = "2026-01-10/2026-01-13"

// exportChangeAuditFixture is a tenant with an admin and a closed royalty
// statement, on a server that records through a recorder that drops
// everything.
type exportChangeAuditFixture struct {
	env   *adminDBEnv
	admin adminDBTenant
}

// exportChangeAuditMonth is the royalty month the fixture closes.
const exportChangeAuditMonth = "2026-01"

// exportChangeAuditOpenMonth is a month the fixture leaves open.
const exportChangeAuditOpenMonth = "2026-02"

func newExportChangeAuditFixture(t *testing.T) *exportChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	f := env.seedRoyaltyFixture(t, "EXA")
	env.closeRoyalties(t, f.admin, exportChangeAuditMonth)
	return &exportChangeAuditFixture{env: env, admin: f.admin}
}

// export asks for each file the console exports, answering each RPC's error
// and the length of the file it returned by its name.
func (f *exportChangeAuditFixture) export() (map[string]error, map[string]int) {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs, sizes := map[string]error{}, map[string]int{}

	auditLogs, err := f.env.auditClient().ExportAuditLogs(ctx, &publiraadminv1.ExportAuditLogsRequest{Tenant: tenant, StartDate: "2026-01-10", EndDate: "2026-01-13"})
	errs["ExportAuditLogs"], sizes["ExportAuditLogs"] = err, len(auditLogs.GetCsv())
	stats, err := f.env.engagementClient().ExportStats(ctx, &publiraadminv1.ExportStatsRequest{
		Tenant: tenant, Kind: publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_REVENUE_BY_DAY, StartDate: "2026-01-10", EndDate: "2026-01-13",
	})
	errs["ExportStats"], sizes["ExportStats"] = err, len(stats.GetCsv())
	purchases, err := f.env.reconciliationClient().ExportPurchases(ctx, &publiraadminv1.ExportPurchasesRequest{Tenant: tenant, StartDate: "2026-01-10", EndDate: "2026-01-13"})
	errs["ExportPurchases"], sizes["ExportPurchases"] = err, len(purchases.GetCsv())
	royalties, err := f.env.royaltyClient().ExportRoyaltyStatement(ctx, &publiraadminv1.ExportRoyaltyStatementRequest{Tenant: tenant, Period: exportChangeAuditMonth})
	errs["ExportRoyaltyStatement"], sizes["ExportRoyaltyStatement"] = err, len(royalties.GetCsv())
	preview, err := f.env.royaltyClient().ExportRoyaltyStatementPreview(ctx, &publiraadminv1.ExportRoyaltyStatementPreviewRequest{Tenant: tenant, Period: exportChangeAuditOpenMonth})
	errs["ExportRoyaltyStatementPreview"], sizes["ExportRoyaltyStatementPreview"] = err, len(preview.GetCsv())
	return errs, sizes
}

// Every export lands its entry with nothing from the recorder.
func TestDBExportsWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newExportChangeAuditFixture(t)
	errs, _ := f.export()
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, auditexport.Action, exportChangeAuditPeriod)
	f.env.wantChangeAuditEntry(t, f.admin, "stats_exported", exportChangeAuditPeriod)
	f.env.wantChangeAuditEntry(t, f.admin, "purchases_exported", exportChangeAuditPeriod)
	f.env.wantChangeAuditEntry(t, f.admin, "royalty_statement_exported", exportChangeAuditMonth)
	f.env.wantChangeAuditEntry(t, f.admin, "royalty_statement_preview_exported", exportChangeAuditOpenMonth)
}

// An export whose entry cannot be written hands out no file.
func TestDBExportsRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newExportChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	errs, sizes := f.export()
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
		if sizes[name] != 0 {
			t.Errorf("%s answered %d bytes without its entry", name, sizes[name])
		}
	}
}
