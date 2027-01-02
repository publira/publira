package adminapi

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/contentevents"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

// subscriptionPaymentSeed is one paid invoice of a subscription, as the
// webhook records it: when it was paid, which is when it is recorded too.
type subscriptionPaymentSeed struct {
	amount      int32
	periodStart time.Time
	periodEnd   time.Time
	paidAt      time.Time
	currency    string
	test        bool
}

func (e *adminDBEnv) seedSubscriptionPayment(t *testing.T, tenantID, subscriptionID, planID uuid.UUID, seed subscriptionPaymentSeed) uuid.UUID {
	t.Helper()

	currency := seed.currency
	if currency == "" {
		currency = e.PG.TenantCurrency(t, tenantID)
	}
	paidAt := seed.paidAt
	if paidAt.IsZero() {
		paidAt = seed.periodStart
	}
	id := uuid.Must(uuid.NewV7())
	if _, err := e.PG.DB.ExecContext(context.Background(), `
		INSERT INTO subscription_payments (id, tenant_id, subscription_id, plan_id, stripe_invoice_id, stripe_payment_intent_id, amount, currency, period_start, period_end, paid_at, is_test, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $11)
	`, id, tenantID, subscriptionID, planID, "in_"+id.String(), "pi_"+id.String(), seed.amount, currency,
		seed.periodStart, seed.periodEnd, paidAt, seed.test); err != nil {
		t.Fatalf("insert subscription payment: %v", err)
	}
	return id
}

// loseSubscriptionDispute stands in for the notification that a dispute of the
// subscription payment was lost.
func (e *adminDBEnv) loseSubscriptionDispute(t *testing.T, paymentID uuid.UUID) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(),
		"UPDATE subscription_payments SET dispute_lost_at = now() WHERE id = $1", paymentID,
	); err != nil {
		t.Fatalf("lose the dispute of subscription payment %s: %v", paymentID, err)
	}
}

// refundSubscriptionPayment stands in for a refund notification recorded on a
// subscription payment: the running total refunded.
func (e *adminDBEnv) refundSubscriptionPayment(t *testing.T, paymentID uuid.UUID, refunded int32) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(),
		"UPDATE subscription_payments SET refunded_amount = $2 WHERE id = $1", paymentID, refunded,
	); err != nil {
		t.Fatalf("refund %d of subscription payment %s: %v", refunded, paymentID, err)
	}
}

// finishEpisode records a member's first completed read of an episode and the
// episode_complete event projected from it.
func (e *adminDBEnv) finishEpisode(t *testing.T, tenantID, userID uuid.UUID, episode testutil.Episode, seriesID uuid.UUID, at time.Time) {
	t.Helper()

	readID := uuid.Must(uuid.NewV7())
	if _, err := e.PG.DB.ExecContext(context.Background(), `
		INSERT INTO episode_reads (id, tenant_id, user_id, episode_id, read_at)
		VALUES ($1, $2, $3, $4, $5)
	`, readID, tenantID, userID, episode.ID, at); err != nil {
		t.Fatalf("finish episode %s: %v", episode.ID, err)
	}
	if _, err := e.PG.DB.ExecContext(context.Background(), `
		INSERT INTO content_events (id, tenant_id, event_type, user_id, series_id, episode_id, source_table, source_id, occurred_at)
		VALUES ($1, $2, 'episode_complete', $3, $4, $5, 'episode_reads', $6, $7)
	`, uuid.Must(uuid.NewV7()), tenantID, userID, seriesID, episode.ID, readID, at); err != nil {
		t.Fatalf("project the read of episode %s: %v", episode.ID, err)
	}
}

func sourcesOf(lines []*publiraadminv1.RoyaltyStatementLine) []publiraadminv1.RoyaltyLineSource {
	sources := make([]publiraadminv1.RoyaltyLineSource, 0, len(lines))
	for _, line := range lines {
		sources = append(sources, line.Source)
	}
	return sources
}

func assertSources(t *testing.T, label string, lines []*publiraadminv1.RoyaltyStatementLine, want ...publiraadminv1.RoyaltyLineSource) {
	t.Helper()

	got := sourcesOf(lines)
	if len(got) != len(want) {
		t.Fatalf("%s sources = %v, want %v", label, got, want)
	}
	for i := range got {
		if got[i] != want[i] {
			t.Fatalf("%s sources = %v, want %v", label, got, want)
		}
	}
}

const (
	sourceSale         = publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_SALE
	sourceSubscription = publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_SUBSCRIPTION
)

// A payment whose period ends in a month is shared evenly among the episodes
// of its plan the subscriber finished in that period, each part credited at
// its credits' shares as a subscription line after the month's sales. A
// payment whose subscriber finished nothing is shared with no one, and a
// refund recorded after the close is taken back from the next statement, from
// the same episodes.
func TestDBAdminRoyaltyStatementSharesASubscriptionPaymentAmongTheEpisodesFinished(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RSB")
	tenantID := f.admin.Tenant.ID
	second := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RSBEPISODE2", Title: "Episode 2", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	elsewhere := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "RSBSERIES02", Title: "Elsewhere"})
	outside := env.PG.SeedEpisode(t, tenantID, elsewhere.ID, testutil.EpisodeSeed{
		PublicID: "RSBOUTSIDE1", Title: "Outside Episode", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSBAUTHOR001", Name: "First Author"})
	other := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSBAUTHOR002", Name: "Second Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, second.ID, other.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, outside.ID, other.ID, "Original Author", "episode", 10000)

	// The plan opens the first series alone, so finishing the episode of the
	// other one shares nothing with it.
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "series", SeriesIDs: []uuid.UUID{f.series.ID}})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	periodStart := inRoyaltyZone(2026, time.June, 15, 12, 0, 0)
	periodEnd := inRoyaltyZone(2026, time.July, 15, 12, 0, 0)
	shared := env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 1000, periodStart: periodStart, periodEnd: periodEnd})
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))
	env.finishEpisode(t, tenantID, f.reader.ID, second, f.series.ID, inRoyaltyZone(2026, time.July, 1, 12, 0, 0))
	env.finishEpisode(t, tenantID, f.reader.ID, outside, elsewhere.ID, inRoyaltyZone(2026, time.July, 2, 12, 0, 0))

	// A subscriber who finished nothing in the period is paid for by no line,
	// and so is a payment in Stripe's test mode, or whose period ends in
	// another month.
	idle := env.PG.SeedEndUser(t, tenantID, "RSBREADER02", "idle@rsb.example.com", "Idle Reader")
	idleSubscription := env.PG.SeedSubscription(t, tenantID, idle.ID, plan.ID, testutil.SubscriptionSeed{})
	env.seedSubscriptionPayment(t, tenantID, idleSubscription, plan.ID, subscriptionPaymentSeed{amount: 980, periodStart: periodStart, periodEnd: periodEnd})
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 1000, periodStart: periodStart, periodEnd: periodEnd, test: true})
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 1000, periodStart: periodEnd, periodEnd: inRoyaltyZone(2026, time.August, 15, 12, 0, 0)})

	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.July, 3, 9, 0, 0)})

	julyLines := []expectedRoyaltyLine{
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
		{credit: [3]string{"Second Author", "Original Author", "Episode 2"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-07")
	assertRoyaltyLines(t, "July's preview", preview.Lines, julyLines)
	assertSources(t, "July's preview", preview.Lines, sourceSale, sourceSubscription, sourceSubscription)
	assertRoyaltyTotals(t, "July's preview", preview.Totals, 1500, 0, 0, 1500)

	statement := env.closeRoyalties(t, f.admin, "2026-07")
	assertRoyaltyTotals(t, "July", statement.Totals, 1500, 0, 0, 1500)
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-07"})
	assertRoyaltyLines(t, "July", closed.Lines, julyLines)
	assertSources(t, "July", closed.Lines, sourceSale, sourceSubscription, sourceSubscription)
	if csv := env.exportRoyalties(t, f.admin, "2026-07"); !strings.HasSuffix(strings.SplitN(csv, "\r\n", 2)[0], ",adjusted_period,source") ||
		strings.Count(csv, ",,subscription\r\n") != 2 || strings.Count(csv, ",,sale\r\n") != 1 {
		t.Fatalf("July's csv =\n%s\nwant a source column naming one sale line and two subscription lines", csv)
	}

	// Finishing another episode after the close moves nothing a closed month
	// shared.
	third := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RSBEPISODE3", Title: "Episode 3", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	env.finishEpisode(t, tenantID, f.reader.ID, third, f.series.ID, inRoyaltyZone(2026, time.July, 10, 12, 0, 0))

	// A refund in part after the close takes back from each episode its part
	// of the refund, from the subscription line alone.
	env.refundSubscriptionPayment(t, shared, 400)
	augustLines := []expectedRoyaltyLine{
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{refunded: 200, shareBps: 10000, payout: -200}}},
		{credit: [3]string{"Second Author", "Original Author", "Episode 2"}, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{refunded: 200, shareBps: 10000, payout: -200}}},
	}
	preview = env.previewRoyalties(t, f.admin, "2026-08")
	assertRoyaltyLines(t, "August's preview", preview.Lines, augustLines)
	assertSources(t, "August's preview", preview.Lines, sourceSubscription, sourceSubscription)
	assertRoyaltyTotals(t, "August's preview", preview.Totals, 0, 0, -400, -400)
	env.closeRoyalties(t, f.admin, "2026-08")
	august := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-08"})
	assertRoyaltyLines(t, "August", august.Lines, augustLines)
	assertSources(t, "August", august.Lines, sourceSubscription, sourceSubscription)

	// Refunded in full, it takes back the rest, and nothing is carried twice.
	env.refundSubscriptionPayment(t, shared, 1000)
	env.closeRoyalties(t, f.admin, "2026-09")
	september := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-09"})
	assertRoyaltyLines(t, "September", september.Lines, []expectedRoyaltyLine{
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: -1, gross: -500, refunded: -200, shareBps: 10000, payout: -300}}},
		{credit: [3]string{"Second Author", "Original Author", "Episode 2"}, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: -1, gross: -500, refunded: -200, shareBps: 10000, payout: -300}}},
	})
	assertRoyaltyTotals(t, "September", september.Statement.Totals, 0, 0, -600, -600)
	if lines := env.previewRoyalties(t, f.admin, "2026-10").Lines; len(lines) != 0 {
		t.Fatalf("October's preview = %+v, want nothing left to carry", lines)
	}
}

// A subscriber who removes an episode from their reading history before the
// month is closed takes nothing from its Author, and finishing it again in the
// next period gives that Author no second part.
func TestDBAdminRoyaltyStatementSharesAnEpisodeRemovedFromTheReadingHistory(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RRH")
	tenantID := f.admin.Tenant.ID
	second := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RRHEPISODE2", Title: "Episode 2", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RRHAUTHOR001", Name: "First Author"})
	other := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RRHAUTHOR002", Name: "Second Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, second.ID, other.ID, "Original Author", "episode", 10000)
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "all"})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})

	periodStart := inRoyaltyZone(2026, time.June, 15, 12, 0, 0)
	periodEnd := inRoyaltyZone(2026, time.July, 15, 12, 0, 0)
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 1000, periodStart: periodStart, periodEnd: periodEnd})
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 1000, periodStart: periodEnd, periodEnd: inRoyaltyZone(2026, time.August, 15, 12, 0, 0)})
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))
	env.finishEpisode(t, tenantID, f.reader.ID, second, f.series.ID, inRoyaltyZone(2026, time.July, 1, 12, 0, 0))

	if err := dbmodels.New(env.PG.DB).DeleteMyReadingHistoryEntry(context.Background(), dbmodels.DeleteMyReadingHistoryEntryParams{
		TenantID: tenantID, UserID: f.reader.ID, EpisodeID: f.episode.ID,
	}); err != nil {
		t.Fatalf("DeleteMyReadingHistoryEntry: %v", err)
	}
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.July, 20, 12, 0, 0))

	julyLines := []expectedRoyaltyLine{
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
		{credit: [3]string{"Second Author", "Original Author", "Episode 2"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
	}
	assertRoyaltyLines(t, "July's preview", env.previewRoyalties(t, f.admin, "2026-07").Lines, julyLines)
	env.closeRoyalties(t, f.admin, "2026-07")
	assertRoyaltyLines(t, "July", env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-07"}).Lines, julyLines)
	if lines := env.previewRoyalties(t, f.admin, "2026-08").Lines; len(lines) != 0 {
		t.Fatalf("August's preview = %+v, want nothing for an episode finished again", lines)
	}
}

// A sale and a subscription payment recorded after the month they fall in was
// closed are counted by the next close, with its own month's: a payment falls
// at the later of the end of its period and when it was recorded, so one paid
// after its period ended falls in the month it was recorded in, and one
// recorded in a month already closed falls in the next. A payment a close
// shared with no one stays so, though an episode finished in its period
// reaches the database afterwards.
func TestDBAdminRoyaltyStatementCountsWhatWasRecordedAfterItsMonthWasClosed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RLT")
	tenantID := f.admin.Tenant.ID
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RLTAUTHOR001", Name: "First Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "all"})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	idle := env.PG.SeedEndUser(t, tenantID, "RLTREADER02", "idle@rlt.example.com", "Idle Reader")
	idleSubscription := env.PG.SeedSubscription(t, tenantID, idle.ID, plan.ID, testutil.SubscriptionSeed{})

	periodStart := inRoyaltyZone(2026, time.June, 15, 12, 0, 0)
	periodEnd := inRoyaltyZone(2026, time.July, 15, 12, 0, 0)
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))
	env.seedSubscriptionPayment(t, tenantID, idleSubscription, plan.ID, subscriptionPaymentSeed{amount: 980, periodStart: periodStart, periodEnd: periodEnd})
	if statement := env.closeRoyalties(t, f.admin, "2026-07"); statement.Totals.Gross != 0 {
		t.Fatalf("July gross = %d, want nothing shared", statement.Totals.Gross)
	}

	// Recorded after July's close, both inside July.
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.July, 31, 23, 59, 0)})
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: periodStart, periodEnd: periodEnd, paidAt: inRoyaltyZone(2026, time.July, 31, 23, 59, 0),
	})
	// Paid in August for a period that ended in July.
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: periodStart, periodEnd: periodEnd, paidAt: inRoyaltyZone(2026, time.August, 10, 12, 0, 0),
	})
	// The idle subscriber's read reaches the database after the close.
	env.finishEpisode(t, tenantID, idle.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))

	augustLines := []expectedRoyaltyLine{
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 500, shareBps: 10000, payout: 500}}},
		{credit: [3]string{"First Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 2, gross: 2000, shareBps: 10000, payout: 2000}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-08")
	assertRoyaltyLines(t, "August's preview", preview.Lines, augustLines)
	assertSources(t, "August's preview", preview.Lines, sourceSale, sourceSubscription)
	assertRoyaltyTotals(t, "August's preview", preview.Totals, 2500, 0, 0, 2500)

	statement := env.closeRoyalties(t, f.admin, "2026-08")
	assertRoyaltyTotals(t, "August", statement.Totals, 2500, 0, 0, 2500)
	august := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-08"})
	assertRoyaltyLines(t, "August", august.Lines, augustLines)

	statement = env.closeRoyalties(t, f.admin, "2026-09")
	assertRoyaltyTotals(t, "September", statement.Totals, 0, 0, 0, 0)
}

// A close of the previous release wrote down only the subscription payments it
// shared. One it counted and shared with no one is not taken for one recorded
// after the close, and stays unshared though an episode finished in its period
// reaches the database afterwards; one recorded after that close is counted
// by the next.
func TestDBAdminRoyaltyStatementLeavesAPaymentAnEarlierCloseLeftUnsharedSo(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RLU")
	tenantID := f.admin.Tenant.ID
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RLUAUTHOR001", Name: "First Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "all"})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})

	periodStart := inRoyaltyZone(2026, time.June, 15, 12, 0, 0)
	periodEnd := inRoyaltyZone(2026, time.July, 15, 12, 0, 0)
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{amount: 980, periodStart: periodStart, periodEnd: periodEnd})

	// July, as the previous release closed it: nothing was read in the
	// payment's period, so it has no line and no row for the payment.
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO royalty_statements (id, tenant_id, period, time_zone, starts_at, ends_at, closed_at, currency, total_gross, total_refunded, total_adjustment, total_payout)
		VALUES ($1, $2, '2026-07-01', $3, $4, $5, $6, $7, 0, 0, 0, 0)
	`, uuid.Must(uuid.NewV7()), tenantID, royaltyZoneName,
		inRoyaltyZone(2026, time.July, 1, 0, 0, 0), inRoyaltyZone(2026, time.August, 1, 0, 0, 0), inRoyaltyZone(2026, time.August, 1, 10, 0, 0),
		env.PG.TenantCurrency(t, tenantID)); err != nil {
		t.Fatalf("write July as the previous release closed it: %v", err)
	}

	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))
	// Paid after July's close for the same period.
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: periodStart, periodEnd: periodEnd, paidAt: inRoyaltyZone(2026, time.August, 5, 12, 0, 0),
	})

	preview := env.previewRoyalties(t, f.admin, "2026-08")
	assertRoyaltyTotals(t, "August's preview", preview.Totals, 1000, 0, 0, 1000)
	statement := env.closeRoyalties(t, f.admin, "2026-08")
	assertRoyaltyTotals(t, "August", statement.Totals, 1000, 0, 0, 1000)
	statement = env.closeRoyalties(t, f.admin, "2026-09")
	assertRoyaltyTotals(t, "September", statement.Totals, 0, 0, 0, 0)
}

// A payment the statement shares is divided so that its parts add up to it,
// however many episodes it is shared among.
func TestDBAdminRoyaltyStatementSharesAPaymentToTheLastMinorUnit(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RSU")
	tenantID := f.admin.Tenant.ID
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSUAUTHOR001", Name: "Only Author"})
	episodes := []testutil.Episode{f.episode}
	for _, id := range []string{"RSUEPISODE2", "RSUEPISODE3"} {
		episodes = append(episodes, env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
			PublicID: id, Title: id, Price: 300, Status: testutil.EpisodeStatusPublished,
		}))
	}
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	periodStart := inRoyaltyZone(2026, time.July, 1, 12, 0, 0)
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: periodStart, periodEnd: inRoyaltyZone(2026, time.July, 31, 12, 0, 0),
	})
	for i, episode := range episodes {
		env.creditEpisode(t, tenantID, episode.ID, author.ID, "Original Author", "episode", 10000)
		env.finishEpisode(t, tenantID, f.reader.ID, episode, f.series.ID, periodStart.Add(time.Duration(i+1)*time.Hour))
	}

	preview := env.previewRoyalties(t, f.admin, "2026-07")
	var gross int64
	for _, line := range preview.Lines {
		if line.GrossAmount != 333 && line.GrossAmount != 334 {
			t.Fatalf("line %+v, want a third of 1000", line)
		}
		gross += line.GrossAmount
	}
	if len(preview.Lines) != 3 || gross != 1000 {
		t.Fatalf("preview lines %+v add up to %d, want three adding up to 1000", preview.Lines, gross)
	}
	assertRoyaltyTotals(t, "July's preview", preview.Totals, 1000, 0, 0, 1000)
}

// A yearly payment is shared when the month its period ends in is closed, by
// which time the content-event purge has taken the episode_complete events of
// most of the period. The episodes finished in its first month still take
// their part, as the ones finished in its last month do.
func TestDBAdminRoyaltyStatementSharesAYearlyPaymentAfterThePurge(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RSY")
	tenantID := f.admin.Tenant.ID
	last := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RSYEPISODE2", Title: "Episode 2", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSYAUTHOR001", Name: "Only Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, last.ID, author.ID, "Original Author", "episode", 10000)

	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Name: "Yearly plan", RecurringInterval: "year"})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	periodEnd := inRoyaltyZone(2026, time.July, 15, 12, 0, 0)
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 9800, periodStart: inRoyaltyZone(2025, time.July, 15, 12, 0, 0), periodEnd: periodEnd,
	})
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2025, time.July, 20, 12, 0, 0))
	env.finishEpisode(t, tenantID, f.reader.ID, last, f.series.ID, inRoyaltyZone(2026, time.July, 1, 12, 0, 0))

	// The purge runs the day after the period ends, with the built-in period,
	// and takes the event of the first month but not that of the last.
	if _, err := contentevents.New(env.PG.OpenContentStatsDB(t)).Run(context.Background(), contentevents.Options{
		Now:       periodEnd.AddDate(0, 0, 1),
		Retention: retention.NewTable(retention.Builtin(), nil),
	}); err != nil {
		t.Fatalf("purge content events: %v", err)
	}
	if events := env.countRows(t, "SELECT count(*) FROM content_events WHERE tenant_id = $1 AND event_type = 'episode_complete'", tenantID); events != 1 {
		t.Fatalf("episode_complete events after the purge = %d, want only the last month's", events)
	}

	julyLines := []expectedRoyaltyLine{
		{credit: [3]string{"Only Author", "Original Author", "Episode 1"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 4900, shareBps: 10000, payout: 4900}}},
		{credit: [3]string{"Only Author", "Original Author", "Episode 2"}, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 4900, shareBps: 10000, payout: 4900}}},
	}
	env.closeRoyalties(t, f.admin, "2026-07")
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-07"})
	assertRoyaltyLines(t, "July", closed.Lines, julyLines)
	assertSources(t, "July", closed.Lines, sourceSubscription, sourceSubscription)
	assertRoyaltyTotals(t, "July", closed.Statement.Totals, 9800, 0, 0, 9800)
}

// A subscription payment whose dispute was lost before its month is closed is
// no sale of that month, a partial refund of it included. One lost after the
// close is taken back from the next statement as a payment refunded in full,
// net of the part already refunded. One not lost stays shared.
func TestDBAdminLostSubscriptionDisputeIsNoSale(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RDL")
	tenantID := f.admin.Tenant.ID
	second := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RDLEPISODE2", Title: "Episode 2", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	creator := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RDLCREATOR01", Name: "Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, creator.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, second.ID, creator.ID, "Original Author", "episode", 10000)
	firstCredit := [3]string{"Author", "Original Author", "Episode 1"}
	secondCredit := [3]string{"Author", "Original Author", "Episode 2"}

	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{})
	firstSubscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	other := env.PG.SeedEndUser(t, tenantID, "RDLREADER02", "other@rdl.example.com", "Other Reader")
	secondSubscription := env.PG.SeedSubscription(t, tenantID, other.ID, plan.ID, testutil.SubscriptionSeed{})

	periodStart := inRoyaltyZone(2026, time.July, 1, 12, 0, 0)
	periodEnd := inRoyaltyZone(2026, time.July, 31, 12, 0, 0)
	pay := func(subscription uuid.UUID, amount int32) uuid.UUID {
		return env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
			amount: amount, periodStart: periodStart, periodEnd: periodEnd,
		})
	}
	// Refunded in part and then lost before the close: still no sale.
	lostBefore := pay(firstSubscription, 1000)
	env.refundSubscriptionPayment(t, lostBefore, 200)
	env.loseSubscriptionDispute(t, lostBefore)
	pay(firstSubscription, 800)
	lostAfter := pay(firstSubscription, 1000)
	partial := pay(secondSubscription, 1000)
	env.refundSubscriptionPayment(t, partial, 400)
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.July, 10, 12, 0, 0))
	env.finishEpisode(t, tenantID, other.ID, second, f.series.ID, inRoyaltyZone(2026, time.July, 11, 12, 0, 0))

	julyLines := []expectedRoyaltyLine{
		{credit: firstCredit, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 2, gross: 1800, shareBps: 10000, payout: 1800}}},
		{credit: secondCredit, figures: adjustedLineFigures{"", royaltyLineFigures{saleCount: 1, gross: 1000, refunded: 400, shareBps: 10000, payout: 600}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-07")
	assertRoyaltyLines(t, "July's preview", preview.Lines, julyLines)
	assertSources(t, "July's preview", preview.Lines, sourceSubscription, sourceSubscription)
	assertRoyaltyTotals(t, "July's preview", preview.Totals, 2800, 400, 0, 2400)

	july := env.closeRoyalties(t, f.admin, "2026-07")
	assertRoyaltyTotals(t, "July", july.Totals, 2800, 400, 0, 2400)
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-07"})
	assertRoyaltyLines(t, "July", closed.Lines, julyLines)
	assertSources(t, "July", closed.Lines, sourceSubscription, sourceSubscription)

	env.loseSubscriptionDispute(t, lostAfter)
	env.loseSubscriptionDispute(t, partial)
	augustLines := []expectedRoyaltyLine{
		{credit: firstCredit, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: -1, gross: -1000, shareBps: 10000, payout: -1000}}},
		{credit: secondCredit, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: -1, gross: -1000, refunded: -400, shareBps: 10000, payout: -600}}},
	}
	preview = env.previewRoyalties(t, f.admin, "2026-08")
	assertRoyaltyLines(t, "August's preview", preview.Lines, augustLines)
	assertSources(t, "August's preview", preview.Lines, sourceSubscription, sourceSubscription)
	assertRoyaltyTotals(t, "August's preview", preview.Totals, 0, 0, -1600, -1600)

	august := env.closeRoyalties(t, f.admin, "2026-08")
	assertRoyaltyTotals(t, "August", august.Totals, 0, 0, -1600, -1600)
	gotAugust := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-08"})
	assertRoyaltyLines(t, "August", gotAugust.Lines, augustLines)
	assertSources(t, "August", gotAugust.Lines, sourceSubscription, sourceSubscription)

	september := env.closeRoyalties(t, f.admin, "2026-09")
	assertRoyaltyTotals(t, "September", september.Totals, 0, 0, 0, 0)
}

// A subscription payment is counted on the day it was paid, apart from the
// purchases, and what went back on it is taken off that day.
func TestDBAdminGetRevenueStatsCountsSubscriptionPaymentsOnTheDayTheyWerePaid(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RVS")
	tenantID := f.admin.Tenant.ID
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	month := func(paidAt time.Time) subscriptionPaymentSeed {
		return subscriptionPaymentSeed{amount: 980, periodStart: paidAt, periodEnd: paidAt.AddDate(0, 1, 0), paidAt: paidAt}
	}
	// Half past midnight in the tenant's zone is the day before in UTC.
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, month(inRoyaltyZone(2026, time.January, 11, 0, 30, 0)))
	refunded := env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, month(inRoyaltyZone(2026, time.January, 12, 12, 0, 0)))
	env.refundSubscriptionPayment(t, refunded, 300)
	test := month(inRoyaltyZone(2026, time.January, 12, 13, 0, 0))
	test.test = true
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, test)
	foreign := month(inRoyaltyZone(2026, time.January, 12, 14, 0, 0))
	foreign.currency = "USD"
	if env.PG.TenantCurrency(t, tenantID) == "USD" {
		foreign.currency = "EUR"
	}
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, foreign)
	env.seedSale(t, f, f.episode.ID, royaltySale{price: 500, purchasedAt: inRoyaltyZone(2026, time.January, 12, 9, 0, 0)})

	res := env.getRevenueStats(t, f.admin, &publiraadminv1.GetRevenueStatsRequest{
		StartDate: "2026-01-10", EndDate: "2026-01-12", GroupBy: publiraadminv1.RevenueGroupBy_REVENUE_GROUP_BY_DAY,
	})
	type day struct {
		date                 string
		gross                int64
		subscription         int64
		subscriptionRefunded int64
	}
	want := []day{{"2026-01-10", 0, 0, 0}, {"2026-01-11", 0, 980, 0}, {"2026-01-12", 500, 980, 300}}
	if len(res.Rows) != len(want) {
		t.Fatalf("rows = %+v, want %d days", res.Rows, len(want))
	}
	for i, row := range res.Rows {
		if got := (day{row.Date, row.GrossAmount, row.SubscriptionAmount, row.SubscriptionRefundedAmount}); got != want[i] {
			t.Fatalf("day %d = %+v, want %+v", i, got, want[i])
		}
	}
	if res.Totals.GrossAmount != 500 || res.Totals.NetAmount != 500 ||
		res.Totals.SubscriptionAmount != 1960 || res.Totals.SubscriptionRefundedAmount != 300 {
		t.Fatalf("totals = %+v, want 500 of purchases and 1960 of subscriptions with 300 refunded", res.Totals)
	}

	// A payment belongs to no series, so the series report counts none.
	bySeries := env.getRevenueStats(t, f.admin, &publiraadminv1.GetRevenueStatsRequest{
		StartDate: "2026-01-10", EndDate: "2026-01-12", GroupBy: publiraadminv1.RevenueGroupBy_REVENUE_GROUP_BY_SERIES,
	})
	for _, row := range bySeries.Rows {
		if row.SubscriptionAmount != 0 || row.SubscriptionRefundedAmount != 0 {
			t.Fatalf("series row %+v counts a subscription payment", row)
		}
	}
	if bySeries.Totals.SubscriptionAmount != 1960 {
		t.Fatalf("series report totals = %+v, want the period's subscription payments", bySeries.Totals)
	}

	currency := env.PG.TenantCurrency(t, tenantID)
	if got, want := env.exportStats(t, f.admin, &publiraadminv1.ExportStatsRequest{
		Kind: publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_REVENUE_BY_DAY, StartDate: "2026-01-10", EndDate: "2026-01-12",
	}), csvFile(
		"date,purchase_count,gross_amount,refunded_amount,net_amount,subscription_amount,subscription_refunded_amount,currency",
		"2026-01-10,0,0,0,0,0,0,"+currency,
		"2026-01-11,0,0,0,0,980,0,"+currency,
		"2026-01-12,1,500,0,500,980,300,"+currency,
	); got != want {
		t.Fatalf("by day csv =\n%q\nwant\n%q", got, want)
	}
}

// A subscription payment whose dispute was lost counts as refunded in full on
// the day it was paid, a partial refund included, and one whose dispute was
// not lost counts only what was refunded.
func TestDBAdminGetRevenueStatsCountsALostSubscriptionDisputeAsRefundedInFull(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RVD")
	tenantID := f.admin.Tenant.ID
	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	month := func(paidAt time.Time) subscriptionPaymentSeed {
		return subscriptionPaymentSeed{amount: 980, periodStart: paidAt, periodEnd: paidAt.AddDate(0, 1, 0), paidAt: paidAt}
	}
	lost := env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, month(inRoyaltyZone(2026, time.January, 11, 12, 0, 0)))
	env.loseSubscriptionDispute(t, lost)
	partial := env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, month(inRoyaltyZone(2026, time.January, 12, 12, 0, 0)))
	env.refundSubscriptionPayment(t, partial, 300)
	env.loseSubscriptionDispute(t, partial)
	kept := month(inRoyaltyZone(2026, time.January, 12, 15, 0, 0))
	kept.amount = 500
	env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, kept)

	res := env.getRevenueStats(t, f.admin, &publiraadminv1.GetRevenueStatsRequest{
		StartDate: "2026-01-10", EndDate: "2026-01-12", GroupBy: publiraadminv1.RevenueGroupBy_REVENUE_GROUP_BY_DAY,
	})
	type day struct {
		date                 string
		subscription         int64
		subscriptionRefunded int64
	}
	want := []day{{"2026-01-10", 0, 0}, {"2026-01-11", 980, 980}, {"2026-01-12", 1480, 980}}
	if len(res.Rows) != len(want) {
		t.Fatalf("rows = %+v, want %d days", res.Rows, len(want))
	}
	for i, row := range res.Rows {
		if got := (day{row.Date, row.SubscriptionAmount, row.SubscriptionRefundedAmount}); got != want[i] {
			t.Fatalf("day %d = %+v, want %+v", i, got, want[i])
		}
	}
	if res.Totals.SubscriptionAmount != 2460 || res.Totals.SubscriptionRefundedAmount != 1960 {
		t.Fatalf("totals = %+v, want 2460 of subscriptions with 1960 refunded", res.Totals)
	}

	currency := env.PG.TenantCurrency(t, tenantID)
	if got, want := env.exportStats(t, f.admin, &publiraadminv1.ExportStatsRequest{
		Kind: publiraadminv1.StatsExportKind_STATS_EXPORT_KIND_REVENUE_BY_DAY, StartDate: "2026-01-10", EndDate: "2026-01-12",
	}), csvFile(
		"date,purchase_count,gross_amount,refunded_amount,net_amount,subscription_amount,subscription_refunded_amount,currency",
		"2026-01-10,0,0,0,0,0,0,"+currency,
		"2026-01-11,0,0,0,0,980,980,"+currency,
		"2026-01-12,0,0,0,0,1480,980,"+currency,
	); got != want {
		t.Fatalf("by day csv =\n%q\nwant\n%q", got, want)
	}
}

// A refund in full of a subscription payment that fails after a statement
// took it off the episodes it was shared to is put back by the next close,
// from each episode by its part, the payment back as a sale net of the part
// that stays refunded.
func TestDBAdminRoyaltyStatementPutsBackAFailedSubscriptionRefund(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedRoyaltyFixture(t, "RSF")
	tenantID := f.admin.Tenant.ID
	second := env.PG.SeedEpisode(t, tenantID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "RSFEPISODE2", Title: "Episode 2", Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	author := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSFAUTHOR001", Name: "First Author"})
	other := env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "RSFAUTHOR002", Name: "Second Author"})
	env.creditEpisode(t, tenantID, f.episode.ID, author.ID, "Original Author", "episode", 10000)
	env.creditEpisode(t, tenantID, second.ID, other.ID, "Original Author", "episode", 10000)
	firstCredit := [3]string{"First Author", "Original Author", "Episode 1"}
	secondCredit := [3]string{"Second Author", "Original Author", "Episode 2"}

	plan := env.PG.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Scope: "all"})
	subscription := env.PG.SeedSubscription(t, tenantID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	payment := env.seedSubscriptionPayment(t, tenantID, subscription, plan.ID, subscriptionPaymentSeed{
		amount: 1000, periodStart: inRoyaltyZone(2026, time.June, 15, 12, 0, 0), periodEnd: inRoyaltyZone(2026, time.July, 15, 12, 0, 0),
	})
	env.finishEpisode(t, tenantID, f.reader.ID, f.episode, f.series.ID, inRoyaltyZone(2026, time.June, 20, 12, 0, 0))
	env.finishEpisode(t, tenantID, f.reader.ID, second, f.series.ID, inRoyaltyZone(2026, time.July, 1, 12, 0, 0))

	july := env.closeRoyalties(t, f.admin, "2026-07")
	assertRoyaltyTotals(t, "July", july.Totals, 1000, 0, 0, 1000)
	env.refundSubscriptionPayment(t, payment, 1000)
	august := env.closeRoyalties(t, f.admin, "2026-08")
	assertRoyaltyTotals(t, "August", august.Totals, 0, 0, -1000, -1000)

	if _, err := dbmodels.New(env.PG.DB).RecordFailedRefundOnSubscriptionPayment(context.Background(), dbmodels.RecordFailedRefundOnSubscriptionPaymentParams{
		RefundedAmount:        400,
		TenantID:              tenantID,
		StripePaymentIntentID: "pi_" + payment.String(),
		Provider:              stripe.ID,
		Currency:              env.PG.TenantCurrency(t, tenantID),
	}); err != nil {
		t.Fatalf("fail the refund of subscription payment %s down to 400: %v", payment, err)
	}
	want := []expectedRoyaltyLine{
		{credit: firstCredit, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: 1, gross: 500, refunded: 200, shareBps: 10000, payout: 300}}},
		{credit: secondCredit, figures: adjustedLineFigures{"2026-07", royaltyLineFigures{saleCount: 1, gross: 500, refunded: 200, shareBps: 10000, payout: 300}}},
	}
	preview := env.previewRoyalties(t, f.admin, "2026-09")
	assertRoyaltyLines(t, "September's preview", preview.Lines, want)
	assertRoyaltyTotals(t, "September's preview", preview.Totals, 0, 0, 600, 600)
	september := env.closeRoyalties(t, f.admin, "2026-09")
	assertRoyaltyTotals(t, "September", september.Totals, 0, 0, 600, 600)
	closed := env.getRoyalties(t, f.admin, &publiraadminv1.GetRoyaltyStatementRequest{Period: "2026-09"})
	assertRoyaltyLines(t, "September", closed.Lines, want)
	assertSources(t, "September", closed.Lines, sourceSubscription, sourceSubscription)

	if lines := env.previewRoyalties(t, f.admin, "2026-10").Lines; len(lines) != 0 {
		t.Fatalf("October's preview = %+v, want nothing left to carry", lines)
	}
}
