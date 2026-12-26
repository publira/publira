package publicapi

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest/readbacktest"
	"github.com/publira/publira/server/internal/paymentrecord"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

// storedCheckoutEnv is a tenant that sells one episode through the fake of a
// provider that carries nothing on its payments.
type storedCheckoutEnv struct {
	pg          *testutil.PostgresEnv
	tenant      testutil.Tenant
	reader      testutil.TenantUser
	episode     testutil.Episode
	fixture     readbackFixture
	registry    *paymentprovider.Registry
	encryptor   secretcrypto.SecretManager
	purchases   publirav1connect.PurchaseServiceClient
	coins       publirav1connect.CoinServiceClient
	token       string
	credentials paymentprovider.Credentials
}

// readbackFixture is a contract fixture of the fake a storedCheckoutEnv sells
// through, of whichever shape.
type readbackFixture interface {
	API() *readbacktest.API
	Provider() paymentprovider.Provider
	Credentials() paymentprovider.Credentials
}

func newStoredCheckoutEnv(t *testing.T) storedCheckoutEnv {
	t.Helper()
	return newStoredCheckoutEnvOf(t, readbacktest.NewFixture)
}

// newStoredCheckoutEnvOf answers the tenant of newStoredCheckoutEnv selling
// through the fake newFixture answers.
func newStoredCheckoutEnvOf(t *testing.T, newFixture func(testing.TB) *readbacktest.Fixture) storedCheckoutEnv {
	t.Helper()
	return newStoredCheckoutEnvWith(t, newFixture(t), func(*platformpolicy.Policy) {})
}

// newStoredCheckoutEnvWith answers the tenant of newStoredCheckoutEnv selling
// through fixture under the policy adjust leaves, behind an edge that names
// each request's client in X-Forwarded-For.
func newStoredCheckoutEnvWith(t *testing.T, fixture readbackFixture, adjust func(*platformpolicy.Policy)) storedCheckoutEnv {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "STORED", "stored-checkout.example.com", "Stored checkout tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "STOREDBUYR01", "stored-buyer@example.com", "Stored buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Price:       500,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})

	registry := paymentprovider.NewRegistry(fixture.Provider())
	credentials := fixture.Credentials()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var fields []paymentsettings.FieldUpdate
	for _, field := range fixture.Provider().Declaration().Fields {
		if value, ok := credentials[field.Name]; ok {
			fields = append(fields, paymentsettings.FieldUpdate{Name: field.Name, Mode: secretupdate.Replace, Value: value})
		}
	}
	if _, err := paymentsettings.New(dbmodels.New(pg.DB), encryptor, registry, nil, slog.Default()).UpsertProvider(ctx, tenant.ID, paymentsettings.ProviderInput{
		Provider: fixture.Provider().Declaration().ID,
		Enabled:  true,
		Fields:   fields,
	}, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	guards := guardsWith(func(policy *platformpolicy.Policy) {
		policy.TenantCoinsAllowed = true
		adjust(policy)
	})
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), guards, openMailGuard(), nil)
	server.paymentProviders = registry
	ts := httptest.NewServer(clientip.New(clientip.Config{TrustedProxies: clientip.DefaultTrustedProxies}).Middleware(handlerFromServer(server)))
	t.Cleanup(ts.Close)
	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	return storedCheckoutEnv{
		pg:          pg,
		tenant:      tenant,
		reader:      reader,
		episode:     episode,
		fixture:     fixture,
		registry:    registry,
		encryptor:   encryptor,
		purchases:   publirav1connect.NewPurchaseServiceClient(connect.NewClient(transport)),
		coins:       publirav1connect.NewCoinServiceClient(connect.NewClient(transport)),
		token:       tokenFor(t, tenant, reader),
		credentials: credentials,
	}
}

// start starts the reader's checkout of the episode and answers the id the
// provider was given for it.
func (e storedCheckoutEnv) start(t *testing.T) string {
	t.Helper()
	if _, err := e.purchases.StartEpisodeCheckout(testutil.WithBearer(t.Context(), e.token), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: e.episode.ID.String(),
		Tenant:    tenantContext(e.tenant),
	}); err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	started := e.fixture.API().Started()
	return started[len(started)-1].CheckoutID
}

func (e storedCheckoutEnv) deliver(t *testing.T, payload []byte) error {
	t.Helper()
	_, err := e.purchases.ProcessPaymentWebhook(t.Context(), paymentWebhookRequest(e.tenant.ID.String(), e.fixture.Provider().Declaration().ID, payload, http.Header{}))
	return err
}

func (e storedCheckoutEnv) count(t *testing.T, query string) int {
	t.Helper()
	var n int
	if err := e.pg.DB.QueryRowContext(t.Context(), query, e.tenant.ID).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

// A provider that carries nothing on its payments is handed the id its
// purchase was written down under, and its notification of the payment opens
// the episode the checkout sold.
func TestDBAStoredCheckoutIsFoundAgainByItsNotification(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	checkoutID := env.start(t)
	if checkoutID == "" {
		t.Fatal("the provider was given no checkout id")
	}
	if again := env.start(t); again != checkoutID {
		t.Fatalf("a retried checkout was started as %q, want %q", again, checkoutID)
	}
	if got := env.count(t, "SELECT count(*) FROM payment_checkouts WHERE tenant_id = $1"); got != 1 {
		t.Fatalf("stored checkouts = %d, want 1", got)
	}
	// The retry may be what makes the provider's checkout, so it is the
	// latest start that bounds when the checkout can be paid.
	if got := env.count(t, "SELECT count(*) FROM payment_checkouts WHERE tenant_id = $1 AND last_started_at > created_at"); got != 1 {
		t.Fatalf("stored checkouts started again since = %d, want 1", got)
	}
	// The worker reads the checkout back for as long as it can be paid,
	// however many times a request starts it.
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = '"+outbox.EventTypePaymentCheckoutFollow+"'"); got != 1 {
		t.Fatalf("readings back of the checkout queued = %d, want 1", got)
	}

	payload := env.fixture.API().Pay(env.credentials, checkoutID, "payment_stored", 500, "JPY", false, time.Now())
	for delivery := range 2 {
		if err := env.deliver(t, payload); err != nil {
			t.Fatalf("delivery %d: %v", delivery+1, err)
		}
	}
	var (
		episodeID, readerID string
		price               int32
		storedCheckoutID    string
	)
	if err := env.pg.DB.QueryRowContext(t.Context(),
		`SELECT episode_id::text, user_id::text, price_at_purchase, provider_checkout_id FROM purchases WHERE tenant_id = $1`, env.tenant.ID,
	).Scan(&episodeID, &readerID, &price, &storedCheckoutID); err != nil {
		t.Fatalf("read the purchase: %v", err)
	}
	if episodeID != env.episode.ID.String() || readerID != env.reader.ID.String() || price != 500 || storedCheckoutID != checkoutID {
		t.Fatalf("purchase = (%s, %s, %d, %s), want (%s, %s, 500, %s)", episodeID, readerID, price, storedCheckoutID, env.episode.ID, env.reader.ID, checkoutID)
	}
}

func TestDBAStoredCheckoutPaidAnotherAmountCreatesNothing(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	checkoutID := env.start(t)
	payload := env.fixture.API().Pay(env.credentials, checkoutID, "payment_short", 400, "JPY", false, time.Now())
	if err := env.deliver(t, payload); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("delivery error = %v, want InvalidArgument", err)
	}
	if got := env.count(t, "SELECT count(*) FROM purchases WHERE tenant_id = $1"); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
}

func TestDBANotificationOfACheckoutTheTenantDidNotStartCreatesNothing(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	payload := env.fixture.API().Pay(env.credentials, paymentprovider.StoredCheckoutID("never started"), "payment_unknown", 500, "JPY", false, time.Now())
	if err := env.deliver(t, payload); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("delivery error = %v, want Unauthenticated", err)
	}
	if got := env.count(t, "SELECT count(*) FROM purchases WHERE tenant_id = $1"); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
}

// An expiry of a stored checkout moves the reader's next checkout onto a new
// one, as the expiry of a checkout another provider carried does.
func TestDBAStoredCheckoutThatExpiredIsStartedAfresh(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	first := env.start(t)
	if err := env.deliver(t, env.fixture.API().Expire(env.credentials, first, "JPY")); err != nil {
		t.Fatalf("expiry: %v", err)
	}
	if got := env.count(t, "SELECT count(*) FROM expired_checkouts WHERE tenant_id = $1"); got != 1 {
		t.Fatalf("expired checkouts = %d, want 1", got)
	}
	if second := env.start(t); second == first {
		t.Fatal("the checkout after an expiry was started under the expired one's id")
	}
}

// storedCheckoutStart starts the reader's checkout of one thing a tenant
// sells.
type storedCheckoutStart struct {
	name  string
	start func() error
}

// startsOfEveryKind seeds one of everything the tenant sells besides the
// episode, and answers a start of the reader's checkout of each kind.
func (e storedCheckoutEnv) startsOfEveryKind(t *testing.T) []storedCheckoutStart {
	t.Helper()
	series := e.pg.SeedSeries(t, e.tenant.ID, testutil.SeriesSeed{PublicID: "STOREDSERIE2", Published: true})
	seed := func(publicID string, price int32) testutil.Episode {
		return e.pg.SeedEpisode(t, e.tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:    publicID,
			Price:       price,
			Status:      testutil.EpisodeStatusPublished,
			PublishedAt: time.Now().Add(-time.Hour),
		})
	}
	first, second := seed("STOREDEPISO2", 300), seed("STOREDEPISO3", 200)
	volume := e.pg.SeedVolume(t, e.tenant.ID, series.ID, testutil.VolumeSeed{
		PublicID:   "STOREDVOLUM1",
		Title:      "Volume One",
		Price:      400,
		Published:  true,
		EpisodeIDs: []uuid.UUID{first.ID, second.ID},
	})
	takeTips(t, e.pg, e.tenant.ID, 100)
	e.pg.SeedCoinSettings(t, e.tenant.ID, testutil.CoinSettingsSeed{Names: map[string]string{"en": "Points"}})
	pack := e.pg.SeedCoinPack(t, e.tenant.ID, testutil.CoinPackSeed{PublicID: "STOREDPACK01", Coins: 100, Price: 1000})

	ctx := testutil.WithBearer(t.Context(), e.token)
	tenant := tenantContext(e.tenant)
	return []storedCheckoutStart{
		{"episode", func() error {
			_, err := e.purchases.StartEpisodeCheckout(ctx, &publirav1.StartEpisodeCheckoutRequest{Tenant: tenant, EpisodeId: e.episode.ID.String()})
			return err
		}},
		{"tip", func() error {
			_, err := e.purchases.StartTipCheckout(ctx, &publirav1.StartTipCheckoutRequest{Tenant: tenant, EpisodeId: e.episode.ID.String(), Amount: 100, Locale: "en"})
			return err
		}},
		{"volume", func() error {
			_, err := e.purchases.StartVolumeCheckout(ctx, &publirav1.StartVolumeCheckoutRequest{Tenant: tenant, VolumeId: volume.ID.String()})
			return err
		}},
		{"series remainder", func() error {
			_, err := e.purchases.StartSeriesRemainderCheckout(ctx, &publirav1.StartSeriesRemainderCheckoutRequest{Tenant: tenant, SeriesId: series.ID.String()})
			return err
		}},
		{"coin pack", func() error {
			_, err := e.coins.StartCoinPackCheckout(ctx, &publirav1.StartCoinPackCheckoutRequest{Tenant: tenant, CoinPackId: pack.ID.String(), Locale: "en"})
			return err
		}},
	}
}

// A provider that reports no expiry answers a checkout id it has seen with the
// checkout it made for it, so once the provider's lifetime of a checkout has
// passed since it was first started, the reader's next request of whatever
// they buy names a checkout of its own, which a retry reuses in turn while it
// can still be paid.
func TestDBAStoredCheckoutPastItsLifetimeIsStartedAfresh(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	starts := env.startsOfEveryKind(t)
	// The cases share the fake, which answers the checkout last started, so
	// they run one after another.
	for _, tc := range starts {
		t.Run(tc.name, func(t *testing.T) {
			start := func() string {
				t.Helper()
				if err := tc.start(); err != nil {
					t.Fatalf("start the checkout: %v", err)
				}
				started := env.fixture.API().Started()
				return started[len(started)-1].CheckoutID
			}
			// startedAgo moves the checkout's starts to ago in the past.
			startedAgo := func(checkoutID string, ago time.Duration) {
				t.Helper()
				if _, err := env.pg.DB.ExecContext(t.Context(), `
					UPDATE payment_checkouts
					SET created_at = now() - make_interval(secs => $3), last_started_at = now() - make_interval(secs => $3)
					WHERE tenant_id = $1 AND checkout_id = $2
				`, env.tenant.ID, checkoutID, ago.Seconds()); err != nil {
					t.Fatalf("move the starts of %s: %v", checkoutID, err)
				}
			}

			lapsed := start()
			if again := start(); again != lapsed {
				t.Fatalf("a retry was started as %q, want %q", again, lapsed)
			}
			startedAgo(lapsed, readbacktest.CheckoutLifetime-time.Minute)
			if again := start(); again != lapsed {
				t.Fatalf("a retry within the checkout's lifetime was started as %q, want %q", again, lapsed)
			}

			startedAgo(lapsed, readbacktest.CheckoutLifetime+time.Minute)
			fresh := start()
			if fresh == lapsed {
				t.Fatal("the checkout after its lifetime was started under its own id again")
			}
			if again := start(); again != fresh {
				t.Fatalf("a retry of the new checkout was started as %q, want %q", again, fresh)
			}

			// A checkout that runs out after one that ran out moves on as
			// well, rather than back onto either.
			startedAgo(fresh, readbacktest.CheckoutLifetime+time.Minute)
			if third := start(); third == fresh || third == lapsed {
				t.Fatalf("the checkout after a second lifetime was started as %q, one of the lapsed %q and %q", third, lapsed, fresh)
			}
		})
	}
}

// A provider whose checkouts run out on a clock of its own answers one that
// has as expired when it is handed it again, however long before the
// provider's lifetime of a checkout that is, and the reader is sent to a new
// checkout of whatever they buy in the same request, which a retry reuses in
// turn.
func TestDBAStoredCheckoutTheProviderAnswersAsExpiredIsStartedAfresh(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	// The cases share the fake, which answers the checkout last started, so
	// they run one after another.
	for _, tc := range env.startsOfEveryKind(t) {
		t.Run(tc.name, func(t *testing.T) {
			// start answers the ids the provider was handed for one request.
			start := func() []string {
				t.Helper()
				before := len(env.fixture.API().Started())
				if err := tc.start(); err != nil {
					t.Fatalf("start the checkout: %v", err)
				}
				var ids []string
				for _, started := range env.fixture.API().Started()[before:] {
					ids = append(ids, started.CheckoutID)
				}
				return ids
			}

			ranOut := start()
			if again := start(); !slices.Equal(again, ranOut) || len(ranOut) != 1 {
				t.Fatalf("a retry was started as %q, want %q once", again, ranOut)
			}
			env.fixture.(*readbacktest.Fixture).CheckoutRanOut(t, env.credentials, paymentprovidertest.Checkout{CheckoutID: ranOut[0], Purchase: paymentprovider.Purchase{Currency: "JPY"}})
			restarted := start()
			if len(restarted) != 2 || restarted[0] != ranOut[0] || restarted[1] == ranOut[0] {
				t.Fatalf("the request after the checkout ran out started %q, want %q and then a new one", restarted, ranOut[0])
			}
			if again := start(); !slices.Equal(again, restarted[1:]) {
				t.Fatalf("a retry of the new checkout was started as %q, want %q once", again, restarted[1])
			}
		})
	}
}

// A provider that answers the checkout started once more as expired too is
// answering one started before as well, so the request is answered as
// unavailable rather than walking on, and the reader's next attempt moves on
// from both.
func TestDBAStoredCheckoutAnsweredAsExpiredTwiceInARequestMovesOnNextTime(t *testing.T) {
	t.Parallel()

	env := newStoredCheckoutEnv(t)
	ranOut := paymentprovidertest.Checkout{CheckoutID: env.start(t), Purchase: paymentprovider.Purchase{Currency: "JPY"}}
	env.fixture.(*readbacktest.Fixture).CheckoutRanOut(t, env.credentials, ranOut)
	next := paymentprovidertest.Checkout{CheckoutID: env.start(t), Purchase: paymentprovider.Purchase{Currency: "JPY"}}
	env.fixture.(*readbacktest.Fixture).CheckoutRanOut(t, env.credentials, next)
	// The first's expiry is forgotten, so the next request is handed it
	// again as a checkout the server never heard had run out.
	if _, err := env.pg.DB.ExecContext(t.Context(), `DELETE FROM expired_checkouts WHERE tenant_id = $1`, env.tenant.ID); err != nil {
		t.Fatalf("forget the expiry: %v", err)
	}

	before := len(env.fixture.API().Started())
	_, err := env.purchases.StartEpisodeCheckout(testutil.WithBearer(t.Context(), env.token), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: env.episode.ID.String(),
		Tenant:    tenantContext(env.tenant),
	})
	if connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("StartEpisodeCheckout error = %v, want Unavailable", err)
	}
	var handed []string
	for _, started := range env.fixture.API().Started()[before:] {
		handed = append(handed, started.CheckoutID)
	}
	if want := []string{ranOut.CheckoutID, next.CheckoutID}; !slices.Equal(handed, want) {
		t.Fatalf("the request handed the provider %q, want %q", handed, want)
	}
	if fresh := env.start(t); fresh == ranOut.CheckoutID || fresh == next.CheckoutID {
		t.Fatalf("the next attempt was started as %q, one of the expired %q and %q", fresh, ranOut.CheckoutID, next.CheckoutID)
	}
}

// A refund asked of a provider that notifies none is read back by the
// follow-up the worker runs, and waits while the provider has not settled it,
// whether the provider names the payment by an id of its own or by its
// checkout's.
func TestDBARefundFollowUpRecordsWhatTheProviderSettled(t *testing.T) {
	t.Parallel()

	for id, newFixture := range map[string]func(testing.TB) *readbacktest.Fixture{
		readbacktest.ID:           readbacktest.NewFixture,
		readbacktest.IDByCheckout: readbacktest.NewFixtureByCheckout,
	} {
		t.Run(id, func(t *testing.T) {
			t.Parallel()
			testRefundFollowUpRecordsWhatTheProviderSettled(t, newStoredCheckoutEnvOf(t, newFixture))
		})
	}
}

func testRefundFollowUpRecordsWhatTheProviderSettled(t *testing.T, env storedCheckoutEnv) {
	t.Helper()
	checkoutID := env.start(t)
	if err := env.deliver(t, env.fixture.API().Pay(env.credentials, checkoutID, "payment_followed", 500, "JPY", false, time.Now())); err != nil {
		t.Fatalf("checkout: %v", err)
	}
	// The payment as the purchase recorded it, which is the id the provider
	// reports.
	paymentID := env.fixture.API().PaymentID(checkoutID, "payment_followed")
	var recorded string
	if err := env.pg.DB.QueryRowContext(t.Context(),
		`SELECT provider_payment_id FROM purchases WHERE tenant_id = $1`, env.tenant.ID,
	).Scan(&recorded); err != nil {
		t.Fatalf("read the purchase: %v", err)
	}
	if recorded != paymentID {
		t.Fatalf("the purchase records the payment %q, want %q", recorded, paymentID)
	}
	env.fixture.API().HoldNextRefund(env.credentials, paymentID)
	if _, err := env.fixture.Provider().Refund(t.Context(), env.credentials, paymentprovider.RefundRequest{PaymentID: paymentID, IdempotencyKey: "refund_followed"}); err != nil {
		t.Fatalf("Refund: %v", err)
	}
	if err := outbox.QueuePaymentRefundFollow(t.Context(), dbmodels.New(env.pg.DB), env.tenant.ID, env.fixture.Provider().Declaration().ID, paymentID); err != nil {
		t.Fatalf("QueuePaymentRefundFollow: %v", err)
	}
	var eventID uuid.UUID
	if err := env.pg.DB.QueryRowContext(t.Context(),
		`SELECT id FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`, env.tenant.ID, outbox.EventTypePaymentRefundFollow,
	).Scan(&eventID); err != nil {
		t.Fatalf("find the follow-up: %v", err)
	}
	event, err := dbmodels.New(env.pg.DB).GetOutboxEvent(t.Context(), eventID)
	if err != nil {
		t.Fatalf("read the follow-up: %v", err)
	}
	handle := paymentrecord.NewPaymentRefundFollowHandler(outbox.HandlerConfig{
		DB:               env.pg.OpenOutboxDB(t),
		Encryptor:        env.encryptor,
		PaymentProviders: env.registry,
		Logger:           slog.Default(),
	})
	refunded := func() int {
		return env.count(t, "SELECT count(*) FROM purchases WHERE tenant_id = $1 AND refunded_at IS NOT NULL")
	}

	if err := handle(t.Context(), event); !outbox.IsBlocked(err) {
		t.Fatalf("follow-up of a pending refund = %v, want it blocked", err)
	}
	if got := refunded(); got != 0 {
		t.Fatalf("refunded purchases while the refund is pending = %d, want 0", got)
	}
	env.fixture.API().SettleRefunds(env.credentials, paymentID, false)
	if err := handle(t.Context(), event); err != nil {
		t.Fatalf("follow-up of a settled refund: %v", err)
	}
	if got := refunded(); got != 1 {
		t.Fatalf("refunded purchases = %d, want 1", got)
	}
}
