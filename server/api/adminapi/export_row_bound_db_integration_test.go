package adminapi

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// boundedExportRows is the bound these tests give every export, small enough
// to reach with a handful of rows.
const boundedExportRows = 2

// newAdminDBEnvWithBoundedExports is newAdminDBEnv with every export bounded
// to boundedExportRows rows.
func newAdminDBEnvWithBoundedExports(t *testing.T) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.exportRows = boundedExportRows
	})
}

// assertExportTooLarge fails unless err is the refusal of an export past
// boundedExportRows: failed_precondition with EXPORT_TOO_LARGE, and the bound
// in its max_rows metadata.
func assertExportTooLarge(t *testing.T, err error) {
	t.Helper()

	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || connectErr.Code() != connect.CodeFailedPrecondition {
		t.Fatalf("error = %v, want failed_precondition", err)
	}
	for _, detail := range connectErr.Details() {
		value, valueErr := connectproto.UnmarshalErrorDetail(detail)
		if valueErr != nil {
			continue
		}
		info, ok := value.(*errdetails.ErrorInfo)
		if !ok || info.GetDomain() != rpcerrors.ErrorInfoDomain {
			continue
		}
		if info.GetReason() != rpcerrors.ReasonExportTooLarge || info.GetMetadata()["max_rows"] != "2" {
			t.Fatalf("error info = %s with %v, want %s with max_rows 2", info.GetReason(), info.GetMetadata(), rpcerrors.ReasonExportTooLarge)
		}
		return
	}
	t.Fatalf("error = %v carries no ErrorInfo", err)
}

// A period that holds as many entries as an export may is written whole, and
// one that holds more is refused without being recorded.
func TestDBAdminExportAuditLogsRefusesAPeriodPastTheRowBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithBoundedExports(t)
	tenant := env.seedTenantWithAdmin(t, "AUDBND", "audbnd.example.com", "Audit Bound", "AUDBNDADMIN1", "admin@audbnd.example.com")
	at := time.Date(2026, 1, 10, 3, 0, 0, 0, time.UTC)
	export := func() error {
		t.Helper()
		_, err := env.auditClient().ExportAuditLogs(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ExportAuditLogsRequest{
			Tenant:    tenant.tenantContext(),
			StartDate: "2026-01-10",
			EndDate:   "2026-01-10",
		})
		return err
	}

	env.seedAuditEntry(t, tenant, "series_created", "AUDBNDSERIE1", "", at)
	env.seedAuditEntry(t, tenant, "series_created", "AUDBNDSERIE2", "", at.Add(time.Minute))
	if err := export(); err != nil {
		t.Fatalf("ExportAuditLogs of %d entries: %v", boundedExportRows, err)
	}

	env.seedAuditEntry(t, tenant, "series_created", "AUDBNDSERIE3", "", at.Add(2*time.Minute))
	assertExportTooLarge(t, export())
	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'audit_log_exported'
	`, tenant.Tenant.ID); count != 1 {
		t.Fatalf("export audit entries = %d, want the one export that was written", count)
	}
}

// A ranked report with as many rows as an export may is written whole, and
// one with more is refused without being recorded.
func TestDBAdminExportStatsRefusesARankedReportPastTheRowBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithBoundedExports(t)
	revenue := env.seedRevenueFixture(t, "RVB")
	audience := env.seedAudienceFixture(t, "AUB")
	export := func(tenant adminDBTenant, kind publiraadminv1.StatsExportKind, start, end string) error {
		t.Helper()
		_, err := env.engagementClient().ExportStats(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ExportStatsRequest{
			Tenant:    tenant.tenantContext(),
			Kind:      kind,
			StartDate: start,
			EndDate:   end,
		})
		return err
	}

	// The revenue fixture sells two series, three episodes between them.
	if err := export(revenue.admin, publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_REVENUE_BY_SERIES, "2026-01-10", "2026-01-13"); err != nil {
		t.Fatalf("ExportStats of two series: %v", err)
	}
	assertExportTooLarge(t, export(revenue.admin, publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_REVENUE_BY_EPISODE, "2026-01-10", "2026-01-13"))
	// The audience fixture has three series.
	assertExportTooLarge(t, export(audience.admin, publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_AUDIENCE_BY_SERIES, "2026-01-10", "2026-01-12"))

	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE action = 'stats_exported'
	`); count != 1 {
		t.Fatalf("export audit entries = %d, want the one export that was written", count)
	}
}

// A period with as many purchases as an export may is written whole, and one
// with more is refused without being recorded.
func TestDBAdminExportPurchasesRefusesAPeriodPastTheRowBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithBoundedExports(t)
	admin := env.seedTenantWithAdmin(t, "PURBND", "purbnd.example.com", "Purchase Bound", "PURBNDADMIN1", "admin@purbnd.example.com")
	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE tenants SET timezone = 'UTC' WHERE id = $1", admin.Tenant.ID); err != nil {
		t.Fatalf("set the tenant's time zone: %v", err)
	}
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "PURBNDSERIES", Title: "Bound Series", Published: true})
	reader := env.PG.SeedEndUser(t, admin.Tenant.ID, "PURBNDREADER", "reader@purbnd.example.com", "Reader")
	purchasedAt := time.Date(2026, 3, 10, 9, 0, 0, 0, time.UTC)
	sell := func(n int) {
		t.Helper()
		episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:    "PURBNDEP" + string(rune('0'+n)),
			Title:       "Episode",
			Price:       500,
			Status:      testutil.EpisodeStatusPublished,
			PublishedAt: purchasedAt.Add(-time.Hour),
		})
		id := uuid.Must(uuid.NewV7())
		if _, err := env.PG.DB.ExecContext(context.Background(), `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, currency, store, store_transaction_id)
			VALUES ($1, $2, $3, $4, 500, $5, 'JPY', 'app_store', $6)
		`, id, admin.Tenant.ID, reader.ID, episode.ID, purchasedAt.Add(time.Duration(n)*time.Minute), "txn_"+id.String()); err != nil {
			t.Fatalf("insert purchase %d: %v", n, err)
		}
	}
	export := func() error {
		t.Helper()
		_, err := env.reconciliationClient().ExportPurchases(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.ExportPurchasesRequest{
			Tenant: admin.tenantContext(), StartDate: "2026-03-01", EndDate: "2026-03-31",
		})
		return err
	}

	sell(1)
	sell(2)
	if err := export(); err != nil {
		t.Fatalf("ExportPurchases of %d purchases: %v", boundedExportRows, err)
	}

	sell(3)
	assertExportTooLarge(t, export())
	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'purchases_exported'
	`, admin.Tenant.ID); count != 1 {
		t.Fatalf("export audit entries = %d, want the one export that was written", count)
	}
}

// A closed month with as many lines as an export may is written whole, and
// one with more is refused without being recorded.
func TestDBAdminExportRoyaltyStatementRefusesAMonthPastTheRowBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithBoundedExports(t)
	f := env.seedRoyaltyFixture(t, "RYB")
	credit := func(publicID string) {
		t.Helper()
		creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: publicID, Name: publicID})
		env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 1000)
	}
	export := func(period string) error {
		t.Helper()
		_, err := env.royaltyClient().ExportRoyaltyStatement(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.ExportRoyaltyStatementRequest{
			Tenant: f.admin.tenantContext(), Period: period,
		})
		return err
	}

	// A sale makes a line for every creator credited on the episode.
	credit("RYBCREATOR01")
	credit("RYBCREATOR02")
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.July, 3, 9, 0, 0)})
	env.closeRoyalties(t, f.admin, "2026-07")
	if err := export("2026-07"); err != nil {
		t.Fatalf("ExportRoyaltyStatement of %d lines: %v", boundedExportRows, err)
	}

	credit("RYBCREATOR03")
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.August, 3, 9, 0, 0)})
	env.closeRoyalties(t, f.admin, "2026-08")
	assertExportTooLarge(t, export("2026-08"))
	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'royalty_statement_exported'
	`, f.admin.Tenant.ID); count != 1 {
		t.Fatalf("export audit entries = %d, want the one export that was written", count)
	}
}

// An open month with as many lines as an export may is written whole, and one
// with more is refused without being recorded.
func TestDBAdminExportRoyaltyStatementPreviewRefusesAMonthPastTheRowBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithBoundedExports(t)
	f := env.seedRoyaltyFixture(t, "RPB")
	credit := func(publicID string) {
		t.Helper()
		creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: publicID, Name: publicID})
		env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 1000)
	}
	export := func() error {
		t.Helper()
		_, err := env.royaltyClient().ExportRoyaltyStatementPreview(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.ExportRoyaltyStatementPreviewRequest{
			Tenant: f.admin.tenantContext(), Period: "2026-07",
		})
		return err
	}

	credit("RPBCREATOR01")
	credit("RPBCREATOR02")
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.July, 3, 9, 0, 0)})
	if err := export(); err != nil {
		t.Fatalf("ExportRoyaltyStatementPreview of %d lines: %v", boundedExportRows, err)
	}

	credit("RPBCREATOR03")
	assertExportTooLarge(t, export())
	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'royalty_statement_preview_exported'
	`, f.admin.Tenant.ID); count != 1 {
		t.Fatalf("export audit entries = %d, want the one export that was written", count)
	}
}
