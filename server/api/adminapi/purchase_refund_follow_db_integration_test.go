package adminapi

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"
	stripego "github.com/stripe/stripe-go/v87"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest/readbacktest"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentrecord"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// refundFollowFixture is a tenant that sells through the fake of a provider
// that sends no notification of a refund, with one purchase paid through it.
type refundFollowFixture struct {
	env        *adminDBEnv
	admin      adminDBTenant
	fake       *readbacktest.Fixture
	purchaseID uuid.UUID
	// paymentID is the purchase's payment as the provider reports it.
	paymentID string
}

func newRefundFollowFixture(t *testing.T) *refundFollowFixture {
	t.Helper()
	return newRefundFollowFixtureOf(t, readbacktest.NewFixture)
}

// newRefundFollowFixtureOf answers the tenant of newRefundFollowFixture selling
// through the fake newFixture answers.
func newRefundFollowFixtureOf(t *testing.T, newFixture func(testing.TB) *readbacktest.Fixture) *refundFollowFixture {
	t.Helper()
	fake := newFixture(t)
	providerID := fake.Provider().Declaration().ID
	env := newAdminDBEnvWithPaymentProviders(t, paymentprovider.NewRegistry(fake.Provider()))
	admin := env.seedTenantWithAdmin(t, "FOLLOWA", "follow-a.example.com", "Follow A", "FAADMIN01", "admin@follow-a.example.com")
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "FOLLOWSR1", Published: true})
	episode := env.PG.SeedEpisode(t, admin.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "FOLLOWEP1", Price: 500, Status: testutil.EpisodeStatusPublished, PublishedAt: time.Now().Add(-time.Hour)})
	reader := env.PG.SeedEndUser(t, admin.Tenant.ID, "FOLLOWRDR01", "follow-reader@example.com", "Follow reader")
	apiKey := fake.Credentials()[readbacktest.FieldAPIKey]
	if _, err := env.paymentClient().UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Tenant:   admin.tenantContext(),
		Provider: providerID,
		Enabled:  true,
		Currency: "JPY",
		Fields: []*publiraadminv1.PaymentCredentialFieldUpdate{
			{Name: readbacktest.FieldAPIKey, Mode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: apiKey},
		},
	}); err != nil {
		t.Fatalf("save the provider's settings: %v", err)
	}
	fake.API().Pay(fake.Credentials(), "checkout_follow", "payment_follow", 500, "JPY", false, time.Now())
	paymentID := fake.API().PaymentID("checkout_follow", "payment_follow")
	purchaseID := uuid.Must(uuid.NewV7())
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, currency, provider, provider_checkout_id, provider_payment_id)
		VALUES ($1, $2, $3, $4, 500, NOW() - INTERVAL '1 hour', 'JPY', $5, 'checkout_follow', $6)
	`, purchaseID, admin.Tenant.ID, reader.ID, episode.ID, providerID, paymentID); err != nil {
		t.Fatalf("insert a purchase: %v", err)
	}
	return &refundFollowFixture{env: env, admin: admin, fake: fake, purchaseID: purchaseID, paymentID: paymentID}
}

func (f *refundFollowFixture) client() publiraadminv1connect.AdminPurchaseServiceClient {
	return publiraadminv1connect.NewAdminPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(f.env.Server.Client(), f.env.Server.URL)))
}

func (f *refundFollowFixture) followUps(t *testing.T) int {
	t.Helper()
	return f.env.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2", f.admin.Tenant.ID, outbox.EventTypePaymentRefundFollow)
}

// A refund staff ask of a provider that notifies none is followed up, so the
// purchase hears what became of it, and so is its retry after a request that
// failed before the provider made anything: the first follow-up finds nothing
// to record and is done, and only the retry's reads what the retry made. Both
// hold whether the provider names the payment by an id of its own or by its
// checkout's.
func TestDBRefundPurchaseQueuesTheFollowUpOfEveryRequestForAnUnnotifiedRefund(t *testing.T) {
	t.Parallel()

	for id, newFixture := range map[string]func(testing.TB) *readbacktest.Fixture{
		readbacktest.ID:           readbacktest.NewFixture,
		readbacktest.IDByCheckout: readbacktest.NewFixtureByCheckout,
	} {
		t.Run(id, func(t *testing.T) {
			t.Parallel()
			testRefundPurchaseQueuesTheFollowUpOfEveryRequest(t, newRefundFollowFixtureOf(t, newFixture))
		})
	}
}

func testRefundPurchaseQueuesTheFollowUpOfEveryRequest(t *testing.T, f *refundFollowFixture) {
	t.Helper()
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	request := &publiraadminv1.RefundPurchaseRequest{Tenant: f.admin.tenantContext(), PurchaseId: f.purchaseID.String(), Reason: "The reader bought the episode twice."}
	f.fake.API().BreakNextRefund(f.fake.Credentials(), f.paymentID)
	if _, err := f.client().RefundPurchase(ctx, request); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("RefundPurchase the provider did not answer: error = %v, want Unavailable", err)
	}
	if got := f.followUps(t); got != 1 {
		t.Fatalf("follow-ups after the failed request = %d, want 1", got)
	}
	if _, err := f.client().RefundPurchase(ctx, request); err != nil {
		t.Fatalf("RefundPurchase: %v", err)
	}
	if got := f.followUps(t); got != 2 {
		t.Fatalf("follow-ups after the retry = %d, want 2", got)
	}
	if got := f.fake.RefundedTotal(t, f.fake.Credentials(), f.paymentID); got != 500 {
		t.Fatalf("refunded total = %d, want 500", got)
	}
}

func TestDBRefundPurchaseInPartQueuesTheFollowUpOfAnUnnotifiedRefund(t *testing.T) {
	t.Parallel()

	f := newRefundFollowFixture(t)
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	if _, err := f.client().RefundPurchaseInPart(ctx, &publiraadminv1.RefundPurchaseInPartRequest{
		Tenant:     f.admin.tenantContext(),
		PurchaseId: f.purchaseID.String(),
		Amount:     200,
		Reason:     "Part of the episode was missing.",
	}); err != nil {
		t.Fatalf("RefundPurchaseInPart: %v", err)
	}
	if got := f.followUps(t); got != 1 {
		t.Fatalf("follow-ups = %d, want 1", got)
	}
}

// A refund the provider refused made nothing to follow.
func TestDBRefundPurchaseQueuesNoFollowUpOfARefusedRefund(t *testing.T) {
	t.Parallel()

	f := newRefundFollowFixture(t)
	f.fake.FailNextRefund(t, f.fake.Credentials(), f.paymentID)
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	_, err := f.client().RefundPurchase(ctx, &publiraadminv1.RefundPurchaseRequest{Tenant: f.admin.tenantContext(), PurchaseId: f.purchaseID.String(), Reason: "The reader bought the episode twice."})
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || connectErr.Code() != connect.CodeFailedPrecondition {
		t.Fatalf("RefundPurchase error = %v, want FailedPrecondition", err)
	}
	if got := f.followUps(t); got != 0 {
		t.Fatalf("follow-ups = %d, want 0", got)
	}
}

// readBackRefunds runs the worker's handler on every read-back the refunds of
// the fixture's tenant queued, once each is due.
func (f *purchaseFixture) readBackRefunds(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	rows, err := f.env.PG.DB.QueryContext(ctx, "SELECT id FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 ORDER BY id", f.admin.Tenant.ID, outbox.EventTypePaymentRefundReadBack)
	if err != nil {
		t.Fatalf("list the read-backs: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var ids []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan a read-back: %v", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the read-backs: %v", err)
	}
	if len(ids) == 0 {
		t.Fatal("no read-back is queued")
	}
	handle := paymentrecord.NewPaymentRefundFollowHandler(outbox.HandlerConfig{
		DB:               f.env.PG.OpenOutboxDB(t),
		Encryptor:        newAdminTestEncryptor(t),
		PaymentProviders: paymentprovider.NewRegistry(stripe.New(stripe.WithAPIURL(f.stripe.URL()))),
		Logger:           slog.Default(),
	})
	for _, id := range ids {
		event, err := dbmodels.New(f.env.PG.DB).GetOutboxEvent(ctx, id)
		if err != nil {
			t.Fatalf("read a read-back: %v", err)
		}
		if err := handle(ctx, event); err != nil {
			t.Fatalf("read the refunds back: %v", err)
		}
	}
}

// refundNotices counts the mails of a refund owed to the tenant's readers.
func (f *purchaseFixture) refundNotices(t *testing.T) int {
	t.Helper()
	return f.env.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2", f.admin.Tenant.ID, outbox.EventTypePurchaseRefundNotice)
}

// royaltySales answers the sales the month of at counts for royalties, less
// what was refunded of them.
func (f *purchaseFixture) royaltySales(t *testing.T, at time.Time) int64 {
	t.Helper()
	month := time.Date(at.UTC().Year(), at.UTC().Month(), 1, 0, 0, 0, 0, time.UTC)
	totals, err := dbmodels.New(f.env.PG.DB).GetRoyaltySalesTotalsForPeriod(context.Background(), dbmodels.GetRoyaltySalesTotalsForPeriodParams{
		TenantID: f.admin.Tenant.ID,
		Currency: "JPY",
		StartsAt: month,
		EndsAt:   month.AddDate(0, 1, 0),
	})
	if err != nil {
		t.Fatalf("GetRoyaltySalesTotalsForPeriod: %v", err)
	}
	return totals.TotalGross - totals.TotalRefunded
}

// A refund a provider made and whose notification never arrived is recorded
// by the read-back, which waits for the notification first, and a notification
// that arrives after it changes nothing.
func TestDBRefundPurchaseIsRecordedWithoutTheNotificationOfIt(t *testing.T) {
	t.Parallel()

	f := newPurchaseFixture(t)
	purchasedAt := time.Now()
	purchaseID := f.seedPurchase(t, purchaseSeed{reader: f.alice, episode: f.episodeA, purchasedAt: purchasedAt, paymentID: "pi_unnotified"})
	requested := time.Now()
	if _, err := f.refund(purchaseID); err != nil {
		t.Fatalf("RefundPurchase: %v", err)
	}
	if got := f.env.countRows(t,
		"SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND available_at >= $3",
		f.admin.Tenant.ID, outbox.EventTypePaymentRefundReadBack, requested.Add(outbox.PaymentRefundReadBackDelay).Truncate(time.Millisecond),
	); got != 1 {
		t.Fatalf("read-backs that wait for the notification = %d, want 1", got)
	}
	if purchase := f.get(t, purchaseID); purchase.RefundedAt != "" {
		t.Fatalf("purchase = %+v, want its refund still requested", purchase)
	}
	if got := f.royaltySales(t, purchasedAt); got != 500 {
		t.Fatalf("sales royalties count before the refund is recorded = %d, want 500", got)
	}

	// assertRecorded checks the refund recorded once, whatever reported it.
	assertRecorded := func(label string) {
		t.Helper()
		purchase := f.get(t, purchaseID)
		if purchase.RefundedAt == "" || purchase.RefundedAmount != 500 || purchase.RevokedAt == "" {
			t.Fatalf("purchase %s = %+v, want it refunded in full", label, purchase)
		}
		if got := f.refundNotices(t); got != 1 {
			t.Fatalf("refund mails %s = %d, want 1", label, got)
		}
		if got := f.royaltySales(t, purchasedAt); got != 0 {
			t.Fatalf("sales royalties count %s = %d, want 0", label, got)
		}
		revenue := f.env.getRevenueStats(t, f.admin, &publiraadminv1.GetRevenueStatsRequest{
			StartDate: purchasedAt.UTC().AddDate(0, 0, -1).Format(time.DateOnly),
			EndDate:   purchasedAt.UTC().AddDate(0, 0, 1).Format(time.DateOnly),
			GroupBy:   publiraadminv1.RevenueGroupBy_REVENUE_GROUP_BY_DAY,
		})
		assertRevenueTotals(t, label, revenue.Totals, revenueFigures{1, 500, 500, 0})
	}
	f.readBackRefunds(t)
	assertRecorded("after the read-back")
	f.recordRefundNotification(t, "pi_unnotified", 500)
	f.readBackRefunds(t)
	assertRecorded("after a late notification and a second read-back")
}

func TestDBRefundPurchaseInPartIsRecordedWithoutTheNotificationOfIt(t *testing.T) {
	t.Parallel()

	f := newPurchaseFixture(t)
	purchasedAt := time.Now()
	purchaseID := f.seedPurchase(t, purchaseSeed{reader: f.alice, episode: f.episodeA, purchasedAt: purchasedAt, paymentID: "pi_part_unnotified"})
	if _, err := f.refundInPart(purchaseID, 200); err != nil {
		t.Fatalf("RefundPurchaseInPart: %v", err)
	}
	f.readBackRefunds(t)
	purchase := f.get(t, purchaseID)
	if purchase.RefundRequestedAmount != 0 || purchase.RefundedAmount != 200 || purchase.RefundedAt != "" || purchase.RevokedAt != "" {
		t.Fatalf("purchase = %+v, want 200 refunded, none requested, and the episode open", purchase)
	}
	if got := f.refundNotices(t); got != 1 {
		t.Fatalf("refund mails = %d, want 1", got)
	}
	if got := f.royaltySales(t, purchasedAt); got != 300 {
		t.Fatalf("sales royalties count = %d, want 300", got)
	}
}

// A refund the provider failed after accepting it reopens the episode even
// when neither its notification nor that of its failure arrived.
func TestDBRefundPurchaseThatFailedLaterReopensTheEpisodeWithoutANotification(t *testing.T) {
	t.Parallel()

	f := newPurchaseFixture(t)
	purchaseID := f.seedPurchase(t, purchaseSeed{reader: f.alice, episode: f.episodeA, purchasedAt: time.Now(), paymentID: "pi_failed_unnotified"})
	if _, err := f.refund(purchaseID); err != nil {
		t.Fatalf("RefundPurchase: %v", err)
	}
	f.stripe.SetLatestRefundStatus(purchaseTestSecretKey, "pi_failed_unnotified", stripego.RefundStatusFailed)
	f.stripe.SetRefunded(purchaseTestSecretKey, "pi_failed_unnotified", 0)
	f.readBackRefunds(t)
	if purchase := f.get(t, purchaseID); purchase.RevokedAt != "" || purchase.RefundedAmount != 0 || !purchase.Refundable {
		t.Fatalf("purchase = %+v, want it open and refundable again", purchase)
	}
	if got := f.refundNotices(t); got != 0 {
		t.Fatalf("refund mails = %d, want none", got)
	}
}
