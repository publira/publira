package adminapi

import (
	"context"
	"database/sql"
	"encoding/csv"
	"strconv"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) exportRoyaltyPreview(t *testing.T, tenant adminDBTenant, period string) string {
	t.Helper()

	res, err := e.royaltyClient().ExportRoyaltyStatementPreview(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ExportRoyaltyStatementPreviewRequest{
		Tenant: tenant.tenantContext(),
		Period: period,
	})
	if err != nil {
		t.Fatalf("ExportRoyaltyStatementPreview %s: %v", period, err)
	}
	return string(res.Csv)
}

// The export of an open month is byte for byte what the statement exports once
// the month is closed, for every kind of line a statement has, and pays what
// the preview on screen says. It closes nothing, and leaves the export of a
// month already closed as it was.
func TestDBAdminExportRoyaltyStatementPreviewMatchesTheStatementItWouldClose(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RPX")
	tenantID := f.admin.Tenant.ID
	// A name a spreadsheet would run as a formula.
	artist := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RPXARTIST001", Name: "=SUM(A1:A2)"})
	guest := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RPXGUEST0001", Name: "Guest, Person"})
	env.creditEpisode(t, tenantID, f.episode.ID, artist.ID, "Artist", "series", 3000)
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO episode_creators (tenant_id, episode_id, creator_id, role_id, display_order, source, share_bps)
		VALUES ($1, $2, $3, NULL, 1, 'episode', 1250)
	`, tenantID, f.episode.ID, guest.ID); err != nil {
		t.Fatalf("credit guest without a role: %v", err)
	}

	// June is closed, and one of its sales is refunded afterwards.
	refunded := env.seedSale(t, f, f.episode.ID, royaltySale{price: 700, purchasedAt: inRoyaltyZone(2026, time.June, 3, 9, 0, 0)})
	env.closeRoyalties(t, f.admin, "2026-06")
	june := env.exportRoyalties(t, f.admin, "2026-06")
	env.refundAfterClose(t, refunded)

	// July sells before and after a tax rate, takes a tip, and shares a
	// subscription payment.
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.July, 10, 12, 0, 0)})
	env.setTaxRateSince(t, f.admin, sql.NullInt32{Int32: 1000, Valid: true}, inRoyaltyZone(2026, time.July, 15, 0, 0, 0))
	env.seedSale(t, f, f.episode.ID, royaltySale{
		price:          1100,
		purchasedAt:    inRoyaltyZone(2026, time.July, 20, 12, 0, 0),
		refundedAmount: sql.NullInt32{Int32: 100, Valid: true},
	})
	env.seedTip(t, f, 300, inRoyaltyZone(2026, time.July, 21, 9, 0, 0), false)
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "series", SeriesIDs: []uuid.UUID{f.series.ID}})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: inRoyaltyZone(2026, time.June, 25, 12, 0, 0), periodEnd: inRoyaltyZone(2026, time.July, 25, 12, 0, 0),
	})
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.July, 1, 12, 0, 0))
	env.setWithholdingRate(t, f.admin, 1021)

	preview := env.previewRoyalties(t, f.admin, "2026-07")
	provisional := env.exportRoyaltyPreview(t, f.admin, "2026-07")
	if count := env.countRows(t, "SELECT count(*) FROM royalty_statements WHERE tenant_id = $1 AND period = '2026-07-01'", tenantID); count != 0 {
		t.Fatalf("July statements after exporting its preview = %d, want none", count)
	}

	records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(provisional, "\uFEFF"))).ReadAll()
	if err != nil {
		t.Fatalf("read the preview CSV: %v", err)
	}
	column := make(map[string]int, len(records[0]))
	for i, name := range records[0] {
		column[name] = i
	}
	kinds := make(map[string]int)
	var payout int64
	for _, record := range records[1:] {
		if record[column["row_type"]] == "creator_subtotal" {
			kinds["subtotal"]++
			continue
		}
		kind := record[column["source"]]
		if adjusted := record[column["adjusted_period"]]; adjusted != "" {
			kind = "adjustment of " + adjusted
		}
		kinds[kind]++
		amount, err := strconv.ParseInt(record[column["payout_amount"]], 10, 64)
		if err != nil {
			t.Fatalf("payout of %v: %v", record, err)
		}
		payout += amount
		if name := record[column["creator_name"]]; name != "'=SUM(A1:A2)" && name != "Guest, Person" {
			t.Fatalf("creator name = %q, want the formula neutralized or the guest", name)
		}
	}
	for _, kind := range []string{"sale", "tip", "subscription", "adjustment of 2026-06", "subtotal"} {
		if kinds[kind] == 0 {
			t.Fatalf("preview rows = %v, want some of %q in\n%s", kinds, kind, provisional)
		}
	}
	if len(records)-1-kinds["subtotal"] != len(preview.Lines) || payout != preview.Totals.Payout {
		t.Fatalf("csv has %d lines paying %d, want the preview's %d paying %d",
			len(records)-1-kinds["subtotal"], payout, len(preview.Lines), preview.Totals.Payout)
	}

	env.closeRoyalties(t, f.admin, "2026-07")
	if closed := env.exportRoyalties(t, f.admin, "2026-07"); closed != provisional {
		t.Fatalf("closed csv =\n%s\nwant what the preview exported\n%s", closed, provisional)
	}
	if got := env.exportRoyalties(t, f.admin, "2026-06"); got != june {
		t.Fatalf("June's csv after July's preview =\n%s\nwant it unchanged\n%s", got, june)
	}
}

func TestDBAdminExportRoyaltyStatementPreviewRefusesClosedAndFutureMonthsAndOtherCallers(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RPR")
	editor := env.PG.SeedTenantUser(t, f.admin.Tenant.ID, "RPREDITOR01", "editor@rpr.example.com", "Editor", auth.RoleTenantEditor)
	export := func(tenant adminDBTenant, period string) error {
		_, err := env.royaltyClient().ExportRoyaltyStatementPreview(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ExportRoyaltyStatementPreviewRequest{
			Tenant: f.admin.tenantContext(), Period: period,
		})
		return err
	}

	now := time.Now().In(royaltyZone)
	current := now.Format("2006-01")
	next := now.AddDate(0, 0, -now.Day()+1).AddDate(0, 1, 0).Format("2006-01")

	// A month with no sales is a header alone, whether or not it is over.
	const header = "\xEF\xBB\xBFperiod,creator_id,creator_name,role_id,role_name,series_id,series_title,episode_id,episode_title,sale_count,gross_amount,refunded_amount,share_percent,payout_amount,currency,adjusted_period,source\r\n"
	for _, period := range []string{current, "2026-07"} {
		if got := env.exportRoyaltyPreview(t, f.admin, period); got != header {
			t.Fatalf("csv of %s with no sales = %q, want the header row alone", period, got)
		}
	}

	if err := export(f.admin, next); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("export of next month error = %v, want failed_precondition", err)
	}
	if err := export(f.admin, "2026-7"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("export of a malformed period error = %v, want invalid_argument", err)
	}
	if err := export(f.admin.as(editor), "2026-07"); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("export by an editor error = %v, want permission_denied", err)
	}
	env.closeRoyalties(t, f.admin, "2026-07")
	if err := export(f.admin, "2026-07"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("preview export of a closed month error = %v, want failed_precondition", err)
	}
	if count := env.countRows(t, `
		SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'royalty_statement_preview_exported'
	`, f.admin.Tenant.ID); count != 2 {
		t.Fatalf("preview export audit entries = %d, want one for each file handed out", count)
	}
}
