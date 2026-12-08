package adminapi

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// refundSale stands in for a refund notification recorded on a purchase: the
// running total refunded, and the instant once it reaches the price paid.
func (e *adminDBEnv) refundSale(t *testing.T, purchaseID uuid.UUID, refunded int32) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		UPDATE purchases
		SET refunded_amount = $2::integer,
			refunded_at = CASE WHEN $2::integer >= price_at_purchase THEN COALESCE(refunded_at, now()) END,
			revoked_at = CASE WHEN $2::integer >= price_at_purchase THEN COALESCE(revoked_at, now()) END,
			revocation_reason = CASE WHEN $2::integer >= price_at_purchase THEN 'refund' END
		WHERE id = $1
	`, purchaseID, refunded); err != nil {
		t.Fatalf("refund %d of purchase %s: %v", refunded, purchaseID, err)
	}
}

// loseDispute stands in for the notification that a dispute of the purchase
// was lost, which revokes it as a dispute unless something revoked it first.
func (e *adminDBEnv) loseDispute(t *testing.T, purchaseID uuid.UUID) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		UPDATE purchases
		SET dispute_lost_at = now(),
			revoked_at = COALESCE(revoked_at, now()),
			revocation_reason = COALESCE(revocation_reason, 'dispute')
		WHERE id = $1
	`, purchaseID); err != nil {
		t.Fatalf("lose the dispute of purchase %s: %v", purchaseID, err)
	}
}

// adjustedLineFigures is what a line says about money and the closed month it
// adjusts, which is empty for a line of the month's own sales.
type adjustedLineFigures struct {
	adjustedPeriod string
	royaltyLineFigures
}

// expectedRoyaltyLine is a line by its credit, as linesByCredit keys it.
type expectedRoyaltyLine struct {
	credit  [3]string
	figures adjustedLineFigures
}

func adjustedFiguresOf(line *publiraadminv1.RoyaltyStatementLine) adjustedLineFigures {
	return adjustedLineFigures{line.AdjustedPeriod, figuresOf(line)}
}

// assertRoyaltyLines compares lines in order, by credit and figures.
func assertRoyaltyLines(t *testing.T, label string, lines []*publiraadminv1.RoyaltyStatementLine, want []expectedRoyaltyLine) {
	t.Helper()

	if len(lines) != len(want) {
		t.Fatalf("%s has %d lines %+v, want %d", label, len(lines), lines, len(want))
	}
	for i, line := range lines {
		credit := [3]string{line.CreatorName, line.RoleName, line.EpisodeTitle}
		if line.LineNumber != int32(i+1) || credit != want[i].credit || adjustedFiguresOf(line) != want[i].figures {
			t.Fatalf("%s line %d = #%d %v %+v, want %v %+v", label, i+1,
				line.LineNumber, credit, adjustedFiguresOf(line), want[i].credit, want[i].figures)
		}
	}
}

func assertRoyaltyTotals(t *testing.T, label string, got *publiraadminv1.RoyaltyStatementTotals, gross, refunded, adjustment, payout int64) {
	t.Helper()

	if got.Gross != gross || got.Refunded != refunded || got.Adjustment != adjustment || got.Payout != payout {
		t.Fatalf("%s totals = %+v, want gross %d, refunded %d, adjustment %d, payout %d", label, got, gross, refunded, adjustment, payout)
	}
}

// A sale refunded in full after its month was closed is taken back from the
// next statement, from each credited creator exactly what the sale paid them,
// after that month's own lines. A refund recorded before a close is that
// month's own, and no later statement carries it again.
func TestDBAdminRefundAfterCloseIsTakenBackFromTheNextStatement(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYF")
	artist := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYFARTIST001", Name: "Artist Person"})
	author := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYFAUTHOR001", Name: "Author Person"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, artist.ID, "Artist", "series", 3000)
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, author.ID, "Original Author", "series", 2000)
	artistCredit := [3]string{"Artist Person", "Artist", "Episode 1"}
	authorCredit := [3]string{"Author Person", "Original Author", "Episode 1"}

	refunded := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 11, 12, 0, 0)})
	january := env.closeRoyalties(t, f.admin, "2026-01")
	assertRoyaltyTotals(t, "January", january.Totals, 1000, 0, 0, 500)

	env.refundSale(t, refunded, 500)
	env.seedSale(t, f, f.episode.ID, royaltySale{
		price:          500,
		purchasedAt:    inRoyaltyZone(2026, time.February, 5, 12, 0, 0),
		refundedAmount: sql.NullInt32{Int32: 100, Valid: true},
	})

	want := []expectedRoyaltyLine{
		{artistCredit, adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, refunded: 100, shareBps: 3000, payout: 120}}},
		{authorCredit, adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, refunded: 100, shareBps: 2000, payout: 80}}},
		{artistCredit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -500, shareBps: 3000, payout: -150}}},
		{authorCredit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -500, shareBps: 2000, payout: -100}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-02")
	assertRoyaltyLines(t, "February's preview", preview.Lines, want)
	assertRoyaltyTotals(t, "February's preview", preview.Totals, 500, 100, -500, -50)

	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyTotals(t, "February", february.Totals, 500, 100, -500, -50)
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-02"})
	assertRoyaltyLines(t, "February", closed.Lines, want)

	january = env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-01"}).Statement
	assertRoyaltyTotals(t, "January after the refund", january.Totals, 1000, 0, 0, 500)

	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyTotals(t, "March", march.Totals, 0, 0, 0, 0)
	if lines := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-03"}).Lines; len(lines) != 0 {
		t.Fatalf("March lines = %+v, want none: every refund was carried by February", lines)
	}
}

// A partial refund after the close is carried as the refund it adds, and the
// rest of the refund, arriving after the next close, as the sale leaving
// altogether, net of the part already carried. Together the statements pay
// the creator nothing for the sale.
func TestDBAdminRefundCarriedInPartsIsTakenBackOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYP")
	creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYPCREATOR01", Name: "Creator"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 5000)
	credit := [3]string{"Creator", "Artist", "Episode 1"}

	sale := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	january := env.closeRoyalties(t, f.admin, "2026-01")

	env.refundSale(t, sale, 200)
	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyLines(t, "February", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-02"}).Lines, []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: 0, gross: 0, refunded: 200, shareBps: 5000, payout: -100}}},
	})
	assertRoyaltyTotals(t, "February", february.Totals, 0, 0, -200, -100)

	env.refundSale(t, sale, 500)
	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyLines(t, "March", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-03"}).Lines, []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -500, refunded: -200, shareBps: 5000, payout: -150}}},
	})
	assertRoyaltyTotals(t, "March", march.Totals, 0, 0, -300, -150)

	if paid := january.Totals.Payout + february.Totals.Payout + march.Totals.Payout; paid != 0 {
		t.Fatalf("the refunded sale pays %d over three statements, want 0", paid)
	}
	april := env.closeRoyalties(t, f.admin, "2026-04")
	assertRoyaltyTotals(t, "April", april.Totals, 0, 0, 0, 0)
}

// An adjustment takes back what the closed line paid, at the share it applied
// and under the credit it named, whatever the credits have become since: a
// share edited after the close, and a creator credited after it, change
// nothing about it.
func TestDBAdminRefundAfterCloseKeepsTheShareTheClosedMonthApplied(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYK")
	artist := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYKARTIST001", Name: "Artist Person"})
	guest := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYKGUEST0001", Name: "Guest"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, artist.ID, "Artist", "series", 5000)

	sale := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	env.closeRoyalties(t, f.admin, "2026-01")

	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE episode_creators SET share_bps = 1000 WHERE episode_id = $1", f.episode.ID); err != nil {
		t.Fatalf("edit the share: %v", err)
	}
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, guest.ID, "Original Author", "episode", 4000)
	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE creators SET name = 'Renamed Artist' WHERE id = $1", artist.ID); err != nil {
		t.Fatalf("rename the artist: %v", err)
	}
	env.refundSale(t, sale, 500)

	want := []expectedRoyaltyLine{
		{[3]string{"Artist Person", "Artist", "Episode 1"}, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -500, shareBps: 5000, payout: -250}}},
	}
	assertRoyaltyLines(t, "February's preview", env.previewRoyalties(t, f.admin, "2026-02").Lines, want)
	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyTotals(t, "February", february.Totals, 0, 0, -500, -250)
	lines := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-02"}).Lines
	assertRoyaltyLines(t, "February", lines, want)
	if lines[0].CreatorPublicId != "RYKARTIST001" {
		t.Fatalf("adjustment names creator %q, want RYKARTIST001", lines[0].CreatorPublicId)
	}

	export := env.exportRoyalties(t, f.admin, "2026-02")
	wantRow := "2026-02," + artist.ID.String() + ",Artist Person,"
	wantTail := ",-1,-500,0,50.00,-250," + env.PG.TenantCurrency(t, f.admin.Tenant.ID) + ",2026-01,sale\r\n"
	if !containsRow(export, wantRow, wantTail) {
		t.Fatalf("csv =\n%q\nwant a row starting %q and ending %q", export, wantRow, wantTail)
	}
}

// Refunds of the sales of one line, carried in different months, take back
// what the line paid in full, however its payout was rounded: two sales of 101
// at half pay 101 together and one alone pays 50, so the first refund takes
// back 51 and the second the 50 left, where rounding each refund on its own
// would take back 50 twice and leave 1 paid for two refunded sales.
func TestDBAdminRefundsOfOneLineSpreadOverMonthsTakeBackAllItPaid(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYR")
	creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYRCREATOR01", Name: "Creator"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 5000)
	credit := [3]string{"Creator", "Artist", "Episode 1"}

	first := env.seedSale(t, f, f.episode.ID, royaltySale{price: 101, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	second := env.seedSale(t, f, f.episode.ID, royaltySale{price: 101, purchasedAt: inRoyaltyZone(2026, time.January, 11, 12, 0, 0)})
	january := env.closeRoyalties(t, f.admin, "2026-01")
	assertRoyaltyTotals(t, "January", january.Totals, 202, 0, 0, 101)

	env.refundSale(t, first, 101)
	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyLines(t, "February", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-02"}).Lines, []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -101, shareBps: 5000, payout: -51}}},
	})

	env.refundSale(t, second, 101)
	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyLines(t, "March", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-03"}).Lines, []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -1, gross: -101, shareBps: 5000, payout: -50}}},
	})

	if paid := january.Totals.Payout + february.Totals.Payout + march.Totals.Payout; paid != 0 {
		t.Fatalf("two refunded sales pay %d over three statements, want 0", paid)
	}
}

// A month closed before an earlier one carries none of that earlier month's
// refunds, and the earlier month, closed afterwards, counts its own refunds as
// they stand. Only the next statement of a later month carries what was
// refunded after either close.
func TestDBAdminRefundIsCarriedOnlyIntoALaterMonth(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYL")
	creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYLCREATOR01", Name: "Creator"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 5000)

	february := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.February, 10, 12, 0, 0)})
	env.closeRoyalties(t, f.admin, "2026-02")
	env.refundSale(t, february, 500)

	january := env.closeRoyalties(t, f.admin, "2026-01")
	assertRoyaltyTotals(t, "January closed after February", january.Totals, 0, 0, 0, 0)

	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyTotals(t, "March", march.Totals, 0, 0, -500, -250)
}

func containsRow(csv, prefix, suffix string) bool {
	for row := range strings.Lines(csv) {
		if strings.HasPrefix(row, prefix) && strings.HasSuffix(row, suffix) {
			return true
		}
	}
	return false
}

// A sale whose dispute is lost before its month is closed is no sale of that
// month, and one lost after the close is taken back from the next statement
// as a full refund would be, net of the part already refunded.
func TestDBAdminLostDisputeIsNoSale(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYD")
	creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYDCREATOR01", Name: "Creator"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 5000)
	credit := [3]string{"Creator", "Artist", "Episode 1"}

	lostAfterClose := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	lostBeforeClose := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 11, 12, 0, 0)})
	refundedThenLost := env.seedSale(t, f, f.episode.ID, royaltySale{
		price:          500,
		purchasedAt:    inRoyaltyZone(2026, time.January, 12, 12, 0, 0),
		refundedAmount: sql.NullInt32{Int32: 200, Valid: true},
	})
	env.loseDispute(t, lostBeforeClose)

	january := env.closeRoyalties(t, f.admin, "2026-01")
	assertRoyaltyTotals(t, "January", january.Totals, 1000, 200, 0, 400)
	assertRoyaltyLines(t, "January", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-01"}).Lines, []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"", royaltyLineFigures{saleCount: 2, gross: 1000, refunded: 200, shareBps: 5000, payout: 400}}},
	})

	env.loseDispute(t, lostAfterClose)
	env.loseDispute(t, refundedThenLost)

	want := []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: -2, gross: -1000, refunded: -200, shareBps: 5000, payout: -400}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-02")
	assertRoyaltyLines(t, "February's preview", preview.Lines, want)
	assertRoyaltyTotals(t, "February's preview", preview.Totals, 0, 0, -800, -400)

	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyTotals(t, "February", february.Totals, 0, 0, -800, -400)
	assertRoyaltyLines(t, "February", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-02"}).Lines, want)

	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyTotals(t, "March", march.Totals, 0, 0, 0, 0)
}

// failSaleRefund stands in for the notification that a refund of the
// purchase's payment failed at the provider, through the query the webhook
// records it with: refunded is the total that stays refunded.
func (e *adminDBEnv) failSaleRefund(t *testing.T, f royaltyFixture, purchaseID uuid.UUID, refunded int32) {
	t.Helper()

	ctx := context.Background()
	if _, err := e.PG.DB.ExecContext(ctx, `
		UPDATE purchases
		SET provider = 'stripe', provider_checkout_id = 'cs_' || id, provider_payment_id = 'pi_' || id
		WHERE id = $1
	`, purchaseID); err != nil {
		t.Fatalf("pay purchase %s through Stripe: %v", purchaseID, err)
	}
	if _, err := dbmodels.New(e.PG.DB).RecordFailedRefundOnPurchase(ctx, dbmodels.RecordFailedRefundOnPurchaseParams{
		RefundedAmount:    refunded,
		RefundKey:         "re_failed",
		TenantID:          f.admin.Tenant.ID,
		Provider:          "stripe",
		ProviderPaymentID: "pi_" + purchaseID.String(),
		Currency:          e.PG.TenantCurrency(t, f.admin.Tenant.ID),
	}); err != nil {
		t.Fatalf("fail the refund of purchase %s down to %d: %v", purchaseID, refunded, err)
	}
}

// A refund that fails at the provider after a statement took it off the
// Authors is put back by the next close, as an adjustment of the line it was
// taken off, its tax included: the sale comes back with its count and price
// once a refund in full fails. A sale refunded in full before its own month
// closed is in no statement, so one whose refund fails afterwards is counted
// by the next close as a sale of its own. A failed refund of one sale and a
// refund of another that cancel out on a line leave it no adjustment.
func TestDBAdminRefundFailedAfterCloseIsPutBack(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RYB")
	creator := env.PG.SeedCreator(t, f.admin.Tenant.ID, testutil.CreatorSeed{PublicID: "RYBCREATOR01", Name: "Creator"})
	env.creditEpisode(t, f.admin.Tenant.ID, f.episode.ID, creator.ID, "Artist", "series", 5000)
	credit := [3]string{"Creator", "Artist", "Episode 1"}

	carried := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 10, 12, 0, 0)})
	other := env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 11, 12, 0, 0)})
	refundedBeforeClose := env.seedSale(t, f, f.episode.ID, royaltySale{
		price:          500,
		purchasedAt:    inRoyaltyZone(2026, time.January, 12, 12, 0, 0),
		refundedAmount: sql.NullInt32{Int32: 500, Valid: true},
		refundedAt:     sql.NullTime{Time: inRoyaltyZone(2026, time.January, 13, 12, 0, 0), Valid: true},
	})
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		UPDATE purchases SET tax_rate_bps = 1000, tax_amount = tax_included(price_at_purchase, 1000) WHERE tenant_id = $1
	`, f.admin.Tenant.ID); err != nil {
		t.Fatalf("record a tax rate on the sales: %v", err)
	}

	january := env.closeRoyalties(t, f.admin, "2026-01")
	assertRoyaltyTotals(t, "January", january.Totals, 1000, 0, 0, 500)

	env.refundSale(t, carried, 200)
	february := env.closeRoyalties(t, f.admin, "2026-02")
	assertRoyaltyTotals(t, "February", february.Totals, 0, 0, -200, -100)
	env.refundSale(t, carried, 500)
	march := env.closeRoyalties(t, f.admin, "2026-03")
	assertRoyaltyTotals(t, "March", march.Totals, 0, 0, -300, -150)

	// The refund in full fails and leaves the first part of it refunded, and
	// the refund of the sale refunded before January's close fails in full.
	env.failSaleRefund(t, f, carried, 200)
	env.failSaleRefund(t, f, refundedBeforeClose, 0)
	want := []expectedRoyaltyLine{
		{credit, adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 5000, payout: 250}}},
		{credit, adjustedLineFigures{"2026-01", royaltyLineFigures{saleCount: 1, gross: 500, refunded: 200, shareBps: 5000, payout: 150}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-04")
	assertRoyaltyLines(t, "April's preview", preview.Lines, want)
	assertRoyaltyTotals(t, "April's preview", preview.Totals, 500, 0, 300, 400)

	april := env.closeRoyalties(t, f.admin, "2026-04")
	assertRoyaltyTotals(t, "April", april.Totals, 500, 0, 300, 400)
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-04"})
	assertRoyaltyLines(t, "April", closed.Lines, want)
	// January's line pays 250 after the refunds and 400 after the failed one;
	// 400 includes 37 of tax and 250 includes 23, so the adjustment puts back
	// 14.
	if tax := closed.Lines[1].TaxAmount; tax == nil || *tax != 14 {
		t.Fatalf("April's adjustment tax = %v, want 14", tax)
	}
	currency := env.PG.TenantCurrency(t, f.admin.Tenant.ID)
	if csv := env.exportRoyalties(t, f.admin, "2026-04"); !containsRow(csv, "2026-04,", ",1,500,200,50.00,150,"+currency+",2026-01,sale,line,10.00,14,\r\n") {
		t.Fatalf("April's csv =\n%s\nwant the adjustment that puts the sale back", csv)
	}

	// The rest of the first refund fails as another sale on the same line is
	// refunded by as much.
	env.failSaleRefund(t, f, carried, 0)
	env.refundSale(t, other, 200)
	if lines := env.previewRoyalties(t, f.admin, "2026-05").Lines; len(lines) != 0 {
		t.Fatalf("May's preview = %+v, want no adjustment for changes that cancel out", lines)
	}
	may := env.closeRoyalties(t, f.admin, "2026-05")
	assertRoyaltyTotals(t, "May", may.Totals, 0, 0, 0, 0)

	// January's line now pays for 1,000 less 200 refunded, and April's for the
	// sale whose refund failed in full.
	if paid := january.Totals.Payout + february.Totals.Payout + march.Totals.Payout + april.Totals.Payout + may.Totals.Payout; paid != 650 {
		t.Fatalf("the statements pay %d together, want 650", paid)
	}
	if lines := env.previewRoyalties(t, f.admin, "2026-06").Lines; len(lines) != 0 {
		t.Fatalf("June's preview = %+v, want nothing left to carry", lines)
	}
}
