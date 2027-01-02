package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// subscriptionFixture is a tenant selling through Stripe, whose API is the
// contract fixture's fake, and one reader signed in to it.
type subscriptionFixture struct {
	pg            *testutil.PostgresEnv
	stripe        *stripetest.Fixture
	credentials   paymentprovider.Credentials
	encryptor     *secretcrypto.Manager
	tenant        testutil.Tenant
	reader        testutil.TenantUser
	subscriptions publirav1connect.SubscriptionServiceClient
	purchases     publirav1connect.PurchaseServiceClient
	auth          publirav1connect.AuthServiceClient
}

func newSubscriptionFixture(t *testing.T) *subscriptionFixture {
	t.Helper()
	return newSubscriptionFixtureWithGuards(t, openReaderGuards())
}

func newSubscriptionFixtureWithGuards(t *testing.T, guards readerGuards) *subscriptionFixture {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)

	fixture := stripetest.NewFixture(t)
	credentials := fixture.Credentials()
	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "SUBTENANT", "subscriptions.example.com", "Subscription tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "SUBREADER01", "subscriber@example.com", "Subscriber")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default()).UpsertProvider(ctx, tenant.ID,
		stripeSettings(credentials[stripe.FieldSecretKey], credentials[stripe.FieldWebhookSecret]), paymentsettings.AuditMeta{},
	); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), guards, openMailGuard(), nil)
	server.paymentProviders = paymentprovider.NewRegistry(fixture.Provider())
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))
	return &subscriptionFixture{
		pg:            pg,
		stripe:        fixture,
		credentials:   credentials,
		encryptor:     encryptor,
		tenant:        tenant,
		reader:        reader,
		subscriptions: publirav1connect.NewSubscriptionServiceClient(client),
		purchases:     publirav1connect.NewPurchaseServiceClient(client),
		auth:          publirav1connect.NewAuthServiceClient(client),
	}
}

func (f *subscriptionFixture) readerCtx(t *testing.T) context.Context {
	t.Helper()
	token, _, err := testutil.TokenManager().Issue(f.reader.PublicID, auth.AudiencePublic, f.tenant.ID.String(), f.reader.Role, f.reader.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}
	return testutil.WithBearer(context.Background(), token)
}

// deliver hands a notification to the webhook the way web-storefront does.
func (f *subscriptionFixture) deliver(t *testing.T, payload []byte, headers map[string][]string) error {
	t.Helper()
	_, err := f.purchases.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(f.tenant.ID.String(), payload, headers))
	return err
}

// checkoutIDOf answers the id of the Checkout Session a checkout URL of the
// Stripe fake pays.
func checkoutIDOf(checkoutURL string) string {
	return path.Base(checkoutURL)
}

func withoutScheme(raw string) string {
	_, rest, _ := strings.Cut(raw, "://")
	return rest
}

func (f *subscriptionFixture) countRows(t *testing.T, query string, args ...any) int {
	t.Helper()
	var count int
	if err := f.pg.DB.QueryRowContext(context.Background(), query, args...).Scan(&count); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return count
}

// cancelSubscriptions sends the subscription cancellations queued so far, as
// the worker does.
func (f *subscriptionFixture) cancelSubscriptions(t *testing.T) {
	t.Helper()
	f.pg.ProcessPendingOutboxEvents(t, map[string]func(context.Context, dbmodels.OutboxEvent) error{
		outbox.EventTypeSubscriptionCancel: outbox.NewSubscriptionCancelHandler(outbox.HandlerConfig{
			DB:               f.pg.OpenOutboxDB(t),
			Encryptor:        f.encryptor,
			PaymentProviders: paymentprovider.NewRegistry(f.stripe.Provider()),
		}),
	})
}

func (f *subscriptionFixture) stripeStatus(t *testing.T, subscriptionID string) string {
	t.Helper()
	subscription, ok := f.stripe.API.Subscription(f.credentials[stripe.FieldSecretKey], subscriptionID)
	if !ok {
		t.Fatalf("the tenant's Stripe account holds no subscription %s", subscriptionID)
	}
	return subscription.Status
}

func (f *subscriptionFixture) mySubscription(t *testing.T) *publirav1.Subscription {
	t.Helper()
	res, err := f.subscriptions.GetMySubscription(f.readerCtx(t), &publirav1.GetMySubscriptionRequest{Tenant: tenantContext(f.tenant)})
	if err != nil {
		t.Fatalf("GetMySubscription: %v", err)
	}
	return res.Subscription
}

func TestDBListSubscriptionPlansAnswersThePublishedPlans(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	other := f.pg.SeedTenant(t, "SUBOTHER", "subscriptions-other.example.com", "Other tenant")
	label := f.pg.SeedLabel(t, f.tenant.ID, testutil.LabelSeed{PublicID: "SUBLABEL01", Name: "Label"})
	series := f.pg.SeedSeries(t, f.tenant.ID, testutil.SeriesSeed{Published: true})
	whole := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Everything", Published: true})
	byLabel := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Label", Scope: "label", LabelIDs: []uuid.UUID{label.ID}, Published: true})
	bySeries := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Series", Scope: "series", SeriesIDs: []uuid.UUID{series.ID}, Published: true})
	f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Draft"})
	f.pg.SeedSubscriptionPlan(t, other.ID, testutil.SubscriptionPlanSeed{Name: "Other tenant", Published: true})

	// No session: the plan page is for readers who have not signed in yet.
	res, err := f.subscriptions.ListSubscriptionPlans(context.Background(), &publirav1.ListSubscriptionPlansRequest{Tenant: tenantContext(f.tenant)})
	if err != nil {
		t.Fatalf("ListSubscriptionPlans: %v", err)
	}
	var ids []string
	for _, plan := range res.Plans {
		ids = append(ids, plan.Id)
	}
	if !slices.Equal(ids, []string{whole.ID.String(), byLabel.ID.String(), bySeries.ID.String()}) {
		t.Fatalf("plans = %v, want the three published plans of the tenant in the order they were created", ids)
	}
	first := res.Plans[0]
	if first.Name != "Everything" || first.PublicId != whole.PublicID || first.PriceAmount != 980 || first.Currency != "JPY" ||
		first.Interval != publiratypesv1.SubscriptionInterval_SUBSCRIPTION_INTERVAL_MONTH || first.IntervalCount != 1 ||
		first.Scope != publiratypesv1.SubscriptionPlanScope_SUBSCRIPTION_PLAN_SCOPE_ALL || len(first.LabelIds) != 0 || len(first.SeriesIds) != 0 {
		t.Fatalf("plan = %+v", first)
	}
	if got := res.Plans[1]; got.Scope != publiratypesv1.SubscriptionPlanScope_SUBSCRIPTION_PLAN_SCOPE_LABEL || !slices.Equal(got.LabelIds, []string{label.ID.String()}) {
		t.Fatalf("label plan = %+v", got)
	}
	if got := res.Plans[2]; got.Scope != publiratypesv1.SubscriptionPlanScope_SUBSCRIPTION_PLAN_SCOPE_SERIES || !slices.Equal(got.SeriesIds, []string{series.ID.String()}) {
		t.Fatalf("series plan = %+v", got)
	}
}

// A plan names its labels and series by primary key whatever they hold, and
// answers beside them the ones a reader on the calling surface could open: a
// label with a series published there, and a series published there.
func TestDBListSubscriptionPlansNamesWhatEachPlanOpensOnTheSurface(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	shown := f.pg.SeedLabel(t, f.tenant.ID, testutil.LabelSeed{PublicID: "SUBLABELSHOW", Name: "Shown label"})
	empty := f.pg.SeedLabel(t, f.tenant.ID, testutil.LabelSeed{PublicID: "SUBLABELNONE", Name: "Empty label"})
	appOnly := f.pg.SeedLabel(t, f.tenant.ID, testutil.LabelSeed{PublicID: "SUBLABELAPP1", Name: "App label"})
	published := f.pg.SeedSeries(t, f.tenant.ID, testutil.SeriesSeed{PublicID: "SUBSERIESPUB", Title: "Published", Published: true, LabelID: shown.ID})
	draft := f.pg.SeedSeries(t, f.tenant.ID, testutil.SeriesSeed{PublicID: "SUBSERIESDRF", Title: "Draft", LabelID: empty.ID})
	inApp := f.pg.SeedSeries(t, f.tenant.ID, testutil.SeriesSeed{PublicID: "SUBSERIESAPP", Title: "In the app", Published: true, Availability: "app", LabelID: appOnly.ID})
	byLabel := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Labels", Scope: "label", LabelIDs: []uuid.UUID{shown.ID, empty.ID, appOnly.ID}, Published: true})
	bySeries := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Name: "Series", Scope: "series", SeriesIDs: []uuid.UUID{published.ID, draft.ID, inApp.ID}, Published: true})

	plansOn := func(t *testing.T, surface publiratypesv1.ClientSurface) map[string]*publirav1.SubscriptionPlan {
		t.Helper()
		res, err := f.subscriptions.ListSubscriptionPlans(context.Background(), &publirav1.ListSubscriptionPlansRequest{Tenant: tenantContext(f.tenant), Surface: surface})
		if err != nil {
			t.Fatalf("ListSubscriptionPlans: %v", err)
		}
		plans := map[string]*publirav1.SubscriptionPlan{}
		for _, plan := range res.Plans {
			plans[plan.Id] = plan
		}
		return plans
	}
	labelsOf := func(plan *publirav1.SubscriptionPlan) []string {
		var publicIDs []string
		for _, label := range plan.Labels {
			publicIDs = append(publicIDs, label.PublicId)
		}
		slices.Sort(publicIDs)
		return publicIDs
	}
	seriesOf := func(plan *publirav1.SubscriptionPlan) []string {
		var publicIDs []string
		for _, series := range plan.Series {
			publicIDs = append(publicIDs, series.PublicId)
		}
		slices.Sort(publicIDs)
		return publicIDs
	}

	web := plansOn(t, publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB)
	if got := web[byLabel.ID.String()]; len(got.LabelIds) != 3 || !slices.Equal(labelsOf(got), []string{shown.PublicID}) {
		t.Fatalf("label plan on the web = ids %v, labels %v; want three ids and the shown label alone", got.LabelIds, labelsOf(got))
	}
	if got := web[byLabel.ID.String()].Labels[0]; got.Name != "Shown label" || got.PublishedSeriesCount != 1 {
		t.Fatalf("shown label = %+v", got)
	}
	if got := web[bySeries.ID.String()]; len(got.SeriesIds) != 3 || !slices.Equal(seriesOf(got), []string{published.PublicID}) {
		t.Fatalf("series plan on the web = ids %v, series %v; want three ids and the published series alone", got.SeriesIds, seriesOf(got))
	}
	if got := web[bySeries.ID.String()].Series[0]; got.Id != published.ID.String() || got.Title != "Published" {
		t.Fatalf("published series = %+v", got)
	}

	app := plansOn(t, publiratypesv1.ClientSurface_CLIENT_SURFACE_APP)
	if got := labelsOf(app[byLabel.ID.String()]); !slices.Equal(got, []string{appOnly.PublicID, shown.PublicID}) {
		t.Fatalf("labels of the label plan in the app = %v, want the shown label and the app label", got)
	}
	if got := seriesOf(app[bySeries.ID.String()]); !slices.Equal(got, []string{inApp.PublicID, published.PublicID}) {
		t.Fatalf("series of the series plan in the app = %v, want the published series and the one in the app", got)
	}

	// The reader's own plan is reported without them: it is the plan they
	// hold, not one they are choosing.
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, bySeries.ID, testutil.SubscriptionSeed{})
	if got := f.mySubscription(t).Plan; len(got.SeriesIds) != 3 || len(got.Series) != 0 {
		t.Fatalf("plan of the reader's subscription = ids %v, series %v; want the ids alone", got.SeriesIds, got.Series)
	}
}

// A subscription is started through Stripe Checkout and from then on is what
// Stripe last reported it to be: active, set to cancel, past due, and ended.
func TestDBASubscriptionFollowsStripesWebhooks(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})

	if got := f.mySubscription(t); got != nil {
		t.Fatalf("subscription before subscribing = %+v, want none", got)
	}
	started, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	if started.CheckoutUrl == "" {
		t.Fatal("StartSubscriptionCheckout answered no URL")
	}
	sessions := f.stripe.API.CheckoutSessions()
	if len(sessions) != 1 {
		t.Fatalf("checkout sessions = %d, want 1", len(sessions))
	}
	form := sessions[0].Form
	if form.Get("mode") != "subscription" || form.Get("line_items[0][price]") != "price_monthly" || form.Has("customer") {
		t.Fatalf("session = %v, want the plan's price in subscription mode for a new customer", form)
	}
	if form.Get("subscription_data[metadata]["+stripe.MetadataPlanID+"]") != plan.ID.String() ||
		form.Get("subscription_data[metadata]["+paymentprovider.MetadataUserID+"]") != f.reader.ID.String() ||
		form.Get("subscription_data[metadata]["+paymentprovider.MetadataTenantID+"]") != f.tenant.ID.String() ||
		form.Get("subscription_data[metadata]["+stripe.MetadataPriceID+"]") != "price_monthly" {
		t.Fatalf("session = %v, want the subscription to carry the tenant, the reader, the plan, and its price", form)
	}
	// The scheme is the deployment's; the host is the tenant's own domain.
	if withoutScheme(form.Get("success_url")) != "subscriptions.example.com/my?session_id=%7BCHECKOUT_SESSION_ID%7D&subscription=success" ||
		withoutScheme(form.Get("cancel_url")) != "subscriptions.example.com/plans?subscription=cancelled" {
		t.Fatalf("return URLs = %q, %q", form.Get("success_url"), form.Get("cancel_url"))
	}

	periodEnd := time.Now().Add(30 * 24 * time.Hour).Truncate(time.Second).UTC()
	subscription := stripetest.Subscription{
		ID:               "sub_lifecycle",
		CustomerID:       "cus_lifecycle",
		PriceID:          "price_monthly",
		Status:           "active",
		CurrentPeriodEnd: periodEnd.Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, checkoutIDOf(started.CheckoutUrl), subscription)
	for range 2 {
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the completed checkout: %v", err)
		}
	}
	if got := f.countRows(t, "SELECT count(*) FROM subscriptions WHERE tenant_id = $1", f.tenant.ID); got != 1 {
		t.Fatalf("subscriptions = %d, want one however often the notification is delivered", got)
	}
	got := f.mySubscription(t)
	if got == nil || got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE || got.CancelAtPeriodEnd ||
		got.CurrentPeriodEnd != periodEnd.Format(time.RFC3339) || got.Plan.GetId() != plan.ID.String() {
		t.Fatalf("subscription = %+v, want an active one on the plan ending %s", got, periodEnd.Format(time.RFC3339))
	}

	// One reader holds one subscription.
	_, err = f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("StartSubscriptionCheckout while subscribed = %v, want already_exists", err)
	}

	portal, err := f.subscriptions.CreateBillingPortalSession(f.readerCtx(t), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(f.tenant)})
	if err != nil {
		t.Fatalf("CreateBillingPortalSession: %v", err)
	}
	portals := f.stripe.API.BillingPortalSessions()
	if portal.Url == "" || len(portals) != 1 || portals[0].Form.Get("customer") != "cus_lifecycle" || withoutScheme(portals[0].Form.Get("return_url")) != "subscriptions.example.com/my" {
		t.Fatalf("portal %q opened as %+v, want the reader's customer returning to /my", portal.Url, portals)
	}

	subscription.CancelAtPeriodEnd = true
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the update: %v", err)
	}
	if got := f.mySubscription(t); got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE || !got.CancelAtPeriodEnd {
		t.Fatalf("subscription = %+v, want it active and set to cancel at the period's end", got)
	}

	subscription.CancelAtPeriodEnd = false
	subscription.Status = "past_due"
	payload, headers = f.stripe.InvoicePaymentFailed(t, f.credentials, subscription, stripetest.FailedInvoice{})
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the failed payment: %v", err)
	}
	if got := f.mySubscription(t); got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_PAST_DUE {
		t.Fatalf("subscription = %+v, want it past due", got)
	}

	stale, staleHeaders := f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the deletion: %v", err)
	}
	if got := f.mySubscription(t); got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_CANCELED {
		t.Fatalf("subscription = %+v, want it canceled", got)
	}
	// A notification Stripe sent before the deletion and delivered after it
	// records what Stripe holds now, not what it carried.
	if err := f.deliver(t, stale, staleHeaders); err != nil {
		t.Fatalf("deliver the late update: %v", err)
	}
	if got := f.mySubscription(t); got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_CANCELED {
		t.Fatalf("subscription after a late update = %+v, want it still canceled", got)
	}

	// The reader may subscribe again once it has ended, as the customer they
	// were, and on a checkout of its own rather than the one they completed.
	if _, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()}); err != nil {
		t.Fatalf("StartSubscriptionCheckout after the subscription ended: %v", err)
	}
	sessions = f.stripe.API.CheckoutSessions()
	if len(sessions) != 2 || sessions[1].Form.Get("customer") != "cus_lifecycle" || sessions[1].IdempotencyKey == sessions[0].IdempotencyKey {
		t.Fatalf("sessions = %+v, want a second one for the same customer under another key", sessions)
	}
}

func TestDBStartSubscriptionCheckoutRefusesWhatItCannotSell(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	other := f.pg.SeedTenant(t, "SUBNOPAY", "subscriptions-nopay.example.com", "No payments")
	draft := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{})
	foreign := f.pg.SeedSubscriptionPlan(t, other.ID, testutil.SubscriptionPlanSeed{Published: true})
	published := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Published: true})

	for name, planID := range map[string]string{
		"an unpublished plan":        draft.ID.String(),
		"another tenant's plan":      foreign.ID.String(),
		"a plan that does not exist": uuid.NewString(),
	} {
		_, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: planID})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("StartSubscriptionCheckout of %s = %v, want not_found", name, err)
		}
	}
	_, err := f.subscriptions.StartSubscriptionCheckout(context.Background(), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: published.ID.String()})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("StartSubscriptionCheckout without a session = %v, want unauthenticated", err)
	}
	if got := len(f.stripe.API.CheckoutSessions()); got != 0 {
		t.Fatalf("checkout sessions = %d, want none", got)
	}

	// A tenant that takes no payments sells no plan.
	otherReader := f.pg.SeedEndUser(t, other.ID, "SUBNOPAYR1", "nopay@example.com", "No payments reader")
	token, _, err := testutil.TokenManager().Issue(otherReader.PublicID, auth.AudiencePublic, other.ID.String(), otherReader.Role, otherReader.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}
	_, err = f.subscriptions.StartSubscriptionCheckout(testutil.WithBearer(context.Background(), token), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(other), PlanId: foreign.ID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("StartSubscriptionCheckout without payments = %v, want failed_precondition", err)
	}
	_, err = f.subscriptions.CreateBillingPortalSession(testutil.WithBearer(context.Background(), token), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(other)})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("CreateBillingPortalSession without payments = %v, want failed_precondition", err)
	}
}

// A reader who subscribed in the app holds a subscription a second one would
// run beside, so the web checkout refuses them as it refuses a Stripe
// subscriber, and asks Stripe for nothing. Stripe has never billed them
// either, so they have no billing portal to open.
func TestDBStartSubscriptionCheckoutRefusesAStoreSubscriber(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Published: true, AppStoreProductID: "com.example.reader.monthly"})
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{Provider: "app_store", StoreProductID: "com.example.reader.monthly"})

	_, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("StartSubscriptionCheckout of a store subscriber = %v, want already_exists", err)
	}
	if got := len(f.stripe.API.CheckoutSessions()); got != 0 {
		t.Fatalf("checkout sessions = %d, want none", got)
	}
	_, err = f.subscriptions.CreateBillingPortalSession(f.readerCtx(t), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(f.tenant)})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("CreateBillingPortalSession of a store subscriber = %v, want failed_precondition", err)
	}
}

// A subscription still recorded as active after the period it was paid for
// has passed is read again from Stripe before the checkout decides. One Stripe
// has ended, whose notification never arrived, is recorded canceled, owes its
// reader the mail of its end, and lets them subscribe again; one Stripe has
// renewed is recorded on its new period, and still refuses a second.
func TestDBStartSubscriptionCheckoutReadsAgainASubscriptionPastItsPeriod(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	lapsed := time.Now().UTC().Add(-24 * time.Hour).Truncate(time.Second)
	seed := func(t *testing.T, reader testutil.TenantUser, id string) {
		t.Helper()
		f.pg.SeedSubscription(t, f.tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{
			StripeSubscriptionID: id,
			StripeCustomerID:     "cus_" + id,
			StripePriceID:        "price_monthly",
			CurrentPeriodEnd:     lapsed,
		})
	}
	start := func(t *testing.T, reader testutil.TenantUser) error {
		t.Helper()
		token, _, err := testutil.TokenManager().Issue(reader.PublicID, auth.AudiencePublic, f.tenant.ID.String(), reader.Role, reader.CredentialsVersion, time.Now())
		if err != nil {
			t.Fatalf("issue token: %v", err)
		}
		_, err = f.subscriptions.StartSubscriptionCheckout(testutil.WithBearer(context.Background(), token), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
		return err
	}
	recorded := func(t *testing.T, id string) (string, time.Time) {
		t.Helper()
		var status string
		var periodEnd time.Time
		if err := f.pg.DB.QueryRowContext(context.Background(),
			"SELECT status, current_period_end FROM subscriptions WHERE tenant_id = $1 AND stripe_subscription_id = $2", f.tenant.ID, id,
		).Scan(&status, &periodEnd); err != nil {
			t.Fatalf("read subscription %s: %v", id, err)
		}
		return status, periodEnd.UTC()
	}

	seed(t, f.reader, "sub_end_lost")
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:               "sub_end_lost",
		CustomerID:       "cus_sub_end_lost",
		PriceID:          "price_monthly",
		Status:           "canceled",
		CurrentPeriodEnd: lapsed.Unix(),
		EndedAt:          lapsed.Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	})
	if err := start(t, f.reader); err != nil {
		t.Fatalf("StartSubscriptionCheckout over a subscription Stripe has ended: %v", err)
	}
	if got, _ := recorded(t, "sub_end_lost"); got != "canceled" {
		t.Fatalf("the ended subscription is recorded %s, want canceled", got)
	}
	if mails := f.subscriptionEndedMails(t); len(mails) != 1 || !mails[0].EndedAt.Equal(lapsed) {
		t.Fatalf("mails of the end = %+v, want one ending at %s", mails, lapsed)
	}
	if sessions := f.stripe.API.CheckoutSessions(); len(sessions) != 1 || sessions[0].Form.Get("customer") != "cus_sub_end_lost" {
		t.Fatalf("checkout sessions = %+v, want one for the reader's customer", sessions)
	}

	renewed := f.pg.SeedEndUser(t, f.tenant.ID, "SUBREADER02", "renewed@example.com", "Renewed subscriber")
	seed(t, renewed, "sub_renewal_lost")
	nextEnd := time.Now().UTC().Add(29 * 24 * time.Hour).Truncate(time.Second)
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:               "sub_renewal_lost",
		CustomerID:       "cus_sub_renewal_lost",
		PriceID:          "price_monthly",
		Status:           "active",
		CurrentPeriodEnd: nextEnd.Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, renewed.ID, plan.ID, "price_monthly"),
	})
	if err := start(t, renewed); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("StartSubscriptionCheckout over a subscription Stripe has renewed = %v, want already_exists", err)
	}
	if got, periodEnd := recorded(t, "sub_renewal_lost"); got != "active" || !periodEnd.Equal(nextEnd) {
		t.Fatalf("the renewed subscription is recorded %s until %s, want active until %s", got, periodEnd, nextEnd)
	}
	if got := len(f.stripe.API.CheckoutSessions()); got != 1 {
		t.Fatalf("checkout sessions = %d, want the first reader's alone", got)
	}
}

func TestDBCreateBillingPortalSessionRefusesAReaderWhoNeverSubscribed(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	_, err := f.subscriptions.CreateBillingPortalSession(f.readerCtx(t), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(f.tenant)})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("CreateBillingPortalSession = %v, want failed_precondition", err)
	}
	if got := len(f.stripe.API.BillingPortalSessions()); got != 0 {
		t.Fatalf("portal sessions = %d, want none", got)
	}
}

// A subscription is recorded on the plan of the Price Stripe bills it at,
// which follows a reader who changed their Price in the billing portal.
func TestDBProcessPaymentWebhookRecordsASubscriptionOnThePlanOfItsPrice(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	monthly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	yearly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_yearly", Published: true})
	subscription := stripetest.Subscription{
		ID:         "sub_switch",
		CustomerID: "cus_switch",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, monthly.ID, "price_monthly"),
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, "cs_switch", subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the completed checkout: %v", err)
	}
	subscription.PriceID = "price_yearly"
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the update: %v", err)
	}
	if got := f.mySubscription(t); got.GetPlan().GetId() != yearly.ID.String() {
		t.Fatalf("subscription plan = %s, want the yearly plan its price now names", got.GetPlan().GetId())
	}
	// Staff give the yearly plan another Price. The reader goes on being billed
	// at the old one, which no plan names any more, and stays on the yearly
	// plan rather than falling back to the monthly one the checkout named.
	if _, err := f.pg.DB.ExecContext(context.Background(), "UPDATE subscription_plans SET stripe_price_id = 'price_yearly_v2' WHERE id = $1", yearly.ID); err != nil {
		t.Fatalf("give the yearly plan another price: %v", err)
	}
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the update after the price changed: %v", err)
	}
	if got := f.mySubscription(t); got.GetPlan().GetId() != yearly.ID.String() {
		t.Fatalf("subscription plan after the price changed = %s, want it kept on the yearly plan", got.GetPlan().GetId())
	}
	// Staff then hand the old Price to the monthly plan. The reader is still
	// billed at the Price the subscription was recorded at, so it stays on the
	// yearly plan rather than following the Price to its new plan.
	if _, err := f.pg.DB.ExecContext(context.Background(), "UPDATE subscription_plans SET stripe_price_id = 'price_yearly' WHERE id = $1", monthly.ID); err != nil {
		t.Fatalf("hand the old price to the monthly plan: %v", err)
	}
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the update after the price moved: %v", err)
	}
	if got := f.mySubscription(t); got.GetPlan().GetId() != yearly.ID.String() {
		t.Fatalf("subscription plan after the price moved = %s, want it kept on the yearly plan", got.GetPlan().GetId())
	}
	// A subscription with no current period recorded is answered without one.
	if got := f.mySubscription(t); got.CurrentPeriodEnd != "" {
		t.Fatalf("current period end = %q, want none", got.CurrentPeriodEnd)
	}

	// A subscription whose metadata names another tenant is refused.
	foreign := subscription
	foreign.ID = "sub_foreign_tenant"
	foreign.Metadata = stripetest.SubscriptionMetadata(uuid.New(), f.reader.ID, monthly.ID, "price_monthly")
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, foreign)
	if err := f.deliver(t, payload, headers); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("deliver a subscription of another tenant = %v, want invalid_argument", err)
	}

	// One whose plan is gone is acknowledged, since no redelivery would find
	// it, and records nothing.
	orphan := subscription
	orphan.ID = "sub_orphan"
	orphan.PriceID = "price_deleted"
	orphan.Metadata = stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, uuid.New(), "price_deleted")
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, orphan)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver a subscription of no plan: %v", err)
	}
	if got := f.countRows(t, "SELECT count(*) FROM subscriptions WHERE tenant_id = $1", f.tenant.ID); got != 1 {
		t.Fatalf("subscriptions = %d, want the first alone", got)
	}
}

// A checkout started before staff handed its Price to another plan records the
// subscription it starts on the plan the reader chose, and keeps it there.
func TestDBProcessPaymentWebhookRecordsANewSubscriptionOnThePlanItsCheckoutNamed(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	monthly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	yearly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_yearly", Published: true})
	subscription := stripetest.Subscription{
		ID:         "sub_reassigned",
		CustomerID: "cus_reassigned",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, monthly.ID, "price_monthly"),
	}
	// While the checkout is open, the monthly plan gets another Price and its
	// old one goes to the yearly plan.
	for _, update := range []struct {
		planID  uuid.UUID
		priceID string
	}{{monthly.ID, "price_monthly_v2"}, {yearly.ID, "price_monthly"}} {
		if _, err := f.pg.DB.ExecContext(context.Background(), "UPDATE subscription_plans SET stripe_price_id = $2 WHERE id = $1", update.planID, update.priceID); err != nil {
			t.Fatalf("give plan %s the price %s: %v", update.planID, update.priceID, err)
		}
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, "cs_reassigned", subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the completed checkout: %v", err)
	}
	if got := f.mySubscription(t); got.GetPlan().GetId() != monthly.ID.String() {
		t.Fatalf("subscription plan = %s, want the monthly plan the checkout named", got.GetPlan().GetId())
	}
	payload, headers = f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the update: %v", err)
	}
	if got := f.mySubscription(t); got.GetPlan().GetId() != monthly.ID.String() {
		t.Fatalf("subscription plan after an update = %s, want it kept on the monthly plan", got.GetPlan().GetId())
	}
}

// The reader's current subscription is the latest one that is not over,
// rather than the one changed last.
func TestDBGetMySubscriptionPrefersOneThatIsNotOver(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Published: true})
	live := f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{Status: "active"})
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{Status: "canceled"})

	got := f.mySubscription(t)
	if got.GetId() != live.String() || got.Status != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE {
		t.Fatalf("subscription = %+v, want the active one", got)
	}
	if _, err := f.subscriptions.GetMySubscription(context.Background(), &publirav1.GetMySubscriptionRequest{Tenant: tenantContext(f.tenant)}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMySubscription without a session = %v, want unauthenticated", err)
	}
}

// The site and the app offer a plan only to a reader GetMySubscription
// answers no live subscription for, so a subscription still recorded as active
// after its period has passed is read again from Stripe before it is answered:
// one Stripe has ended is answered as ended. One Stripe no longer holds, as
// after the tenant replaced its keys, is answered as recorded.
func TestDBGetMySubscriptionReadsAgainASubscriptionPastItsPeriod(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	lapsed := time.Now().UTC().Add(-24 * time.Hour).Truncate(time.Second)
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{
		StripeSubscriptionID: "sub_unknown_to_stripe",
		StripePriceID:        "price_monthly",
		CurrentPeriodEnd:     lapsed,
	})
	if got := f.mySubscription(t); got.GetStatus() != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE {
		t.Fatalf("a subscription Stripe does not hold = %+v, want it answered active as recorded", got)
	}

	if _, err := f.pg.DB.ExecContext(context.Background(), "DELETE FROM subscriptions WHERE tenant_id = $1", f.tenant.ID); err != nil {
		t.Fatalf("delete the subscription: %v", err)
	}
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{
		StripeSubscriptionID: "sub_end_lost",
		StripeCustomerID:     "cus_end_lost",
		StripePriceID:        "price_monthly",
		CurrentPeriodEnd:     lapsed,
	})
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:               "sub_end_lost",
		CustomerID:       "cus_end_lost",
		PriceID:          "price_monthly",
		Status:           "canceled",
		CurrentPeriodEnd: lapsed.Unix(),
		EndedAt:          lapsed.Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	})
	if got := f.mySubscription(t); got.GetStatus() != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_CANCELED {
		t.Fatalf("a subscription Stripe has ended = %+v, want it answered canceled", got)
	}
}

// Reading a subscription again asks Stripe on the tenant's credentials, so
// GetMySubscription spends the allowance a subscription start spends, and only
// when there is a subscription to read again. Past it, the subscription is
// answered as recorded without asking Stripe, and the start that shares the
// allowance is refused.
func TestDBGetMySubscriptionSpendsTheReadersAllowanceToReadAgain(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixtureWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.SubscriptionCheckout = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	for range 2 {
		if got := f.mySubscription(t); got.GetStatus() != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE {
			t.Fatalf("a subscription within its period = %+v, want it answered active", got)
		}
	}

	if _, err := f.pg.DB.ExecContext(context.Background(), "UPDATE subscriptions SET current_period_end = NOW() - INTERVAL '1 day' WHERE tenant_id = $1", f.tenant.ID); err != nil {
		t.Fatalf("move the period into the past: %v", err)
	}
	var id string
	if err := f.pg.DB.QueryRowContext(context.Background(), "SELECT stripe_subscription_id FROM subscriptions WHERE tenant_id = $1", f.tenant.ID).Scan(&id); err != nil {
		t.Fatalf("read the subscription: %v", err)
	}
	stillUnpaid := stripetest.Subscription{
		ID:               id,
		CustomerID:       "cus_unpaid",
		PriceID:          "price_monthly",
		Status:           "unpaid",
		CurrentPeriodEnd: time.Now().Add(-24 * time.Hour).Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	}
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stillUnpaid)
	if got := f.mySubscription(t); got.GetStatus() != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNPAID {
		t.Fatalf("a subscription Stripe holds unpaid = %+v, want it read again and answered unpaid", got)
	}

	stillUnpaid.Status = "canceled"
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stillUnpaid)
	if got := f.mySubscription(t); got.GetStatus() != publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNPAID {
		t.Fatalf("a subscription past the reader's allowance = %+v, want it answered unpaid as recorded", got)
	}
	_, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("StartSubscriptionCheckout after the allowance was spent reading again = %v, want resource_exhausted", err)
	}
}

// A reader holds at most one checkout they could pay: asking again for the
// same plan answers the open checkout, and asking for another expires it
// first, so two subscriptions can never be paid for side by side.
func TestDBStartSubscriptionCheckoutKeepsOneCheckoutPerReader(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	monthly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	yearly := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_yearly", Published: true})
	start := func(planID uuid.UUID) (string, error) {
		t.Helper()
		res, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: planID.String()})
		return res.GetCheckoutUrl(), err
	}

	first, err := start(monthly.ID)
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	again, err := start(monthly.ID)
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout of the same plan again: %v", err)
	}
	if again != first || len(f.stripe.API.CheckoutSessions()) != 1 {
		t.Fatalf("checkout = %q after %q with %d sessions, want the open one reused", again, first, len(f.stripe.API.CheckoutSessions()))
	}

	other, err := start(yearly.ID)
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout of another plan: %v", err)
	}
	if other == first || f.stripe.API.CheckoutSessionStatus(f.credentials[stripe.FieldSecretKey], checkoutIDOf(first)) != "expired" {
		t.Fatalf("checkout of another plan = %q, first is %s, want a new one and the first expired", other, f.stripe.API.CheckoutSessionStatus(f.credentials[stripe.FieldSecretKey], checkoutIDOf(first)))
	}

	// The reader pays the open checkout, and asks for another before Stripe's
	// notification has recorded the subscription.
	f.stripe.API.CompleteCheckoutSession(f.credentials[stripe.FieldSecretKey], checkoutIDOf(other), "sub_on_its_way")
	if _, err := start(monthly.ID); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("StartSubscriptionCheckout after paying one = %v, want already_exists", err)
	}
	if got := len(f.stripe.API.CheckoutSessions()); got != 2 {
		t.Fatalf("checkout sessions = %d, want no third", got)
	}

	// Recorded but not over, as one whose first payment is still pending is,
	// it still holds the reader to the one subscription.
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:         "sub_on_its_way",
		CustomerID: "cus_on_its_way",
		PriceID:    "price_yearly",
		Status:     "incomplete",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, yearly.ID, "price_yearly"),
	})
	payload, headers := f.stripe.SubscriptionUpdated(t, f.credentials, stripetest.Subscription{
		ID:         "sub_on_its_way",
		CustomerID: "cus_on_its_way",
		PriceID:    "price_yearly",
		Status:     "incomplete",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, yearly.ID, "price_yearly"),
	})
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the incomplete subscription: %v", err)
	}
	if _, err := start(monthly.ID); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("StartSubscriptionCheckout while the paid checkout's subscription is incomplete = %v, want already_exists", err)
	}

	// Once the subscription is recorded and has ended, the reader may start
	// again.
	f.stripe.API.SetSubscription(f.credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:         "sub_on_its_way",
		CustomerID: "cus_on_its_way",
		PriceID:    "price_yearly",
		Status:     "canceled",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, yearly.ID, "price_yearly"),
	})
	payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, stripetest.Subscription{
		ID:         "sub_on_its_way",
		CustomerID: "cus_on_its_way",
		PriceID:    "price_yearly",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, yearly.ID, "price_yearly"),
	})
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the deletion: %v", err)
	}
	if _, err := start(monthly.ID); err != nil {
		t.Fatalf("StartSubscriptionCheckout after the subscription ended: %v", err)
	}
	sessions := f.stripe.API.CheckoutSessions()
	if len(sessions) != 3 || sessions[2].Form.Get("customer") != "cus_on_its_way" {
		t.Fatalf("sessions = %d, the last for %q, want a third for the reader's customer", len(sessions), sessions[len(sessions)-1].Form.Get("customer"))
	}
}

// replaceCredentials replaces the tenant's Stripe keys, as a tenant does when
// moving from test keys to live ones or to another account.
func (f *subscriptionFixture) replaceCredentials(t *testing.T, credentials paymentprovider.Credentials) {
	t.Helper()
	if _, err := paymentsettings.New(dbmodels.New(f.pg.DB), f.encryptor, providers.Registry(), nil, slog.Default()).UpsertProvider(t.Context(), f.tenant.ID,
		stripeSettings(credentials[stripe.FieldSecretKey], credentials[stripe.FieldWebhookSecret]), paymentsettings.AuditMeta{},
	); err != nil {
		t.Fatalf("replace payment settings: %v", err)
	}
}

// A checkout started under the keys a tenant has since replaced is not one the
// new account holds, so it is passed over as an expired one would be rather
// than keeping the reader from ever starting another.
func TestDBStartSubscriptionCheckoutPassesOverACheckoutOfReplacedKeys(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	start := func() (string, error) {
		t.Helper()
		res, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
		return res.GetCheckoutUrl(), err
	}

	first, err := start()
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	other := f.stripe.OtherCredentials()
	f.replaceCredentials(t, other)

	second, err := start()
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout under the replaced keys: %v", err)
	}
	sessions := f.stripe.API.CheckoutSessions()
	if second == first || len(sessions) != 2 || sessions[1].SecretKey != other[stripe.FieldSecretKey] {
		t.Fatalf("checkout = %q after %q with sessions %+v, want a new one on the new account", second, first, sessions)
	}
	// The new checkout is the one the next start settles.
	again, err := start()
	if err != nil || again != second {
		t.Fatalf("StartSubscriptionCheckout again = (%q, %v), want the open %q reused", again, err, second)
	}
}

// A reader who subscribed as a customer of the account the tenant has since
// replaced subscribes again as a new customer of the account in use.
func TestDBStartSubscriptionCheckoutDropsACustomerOfReplacedKeys(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	start := func() (string, error) {
		t.Helper()
		res, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
		return res.GetCheckoutUrl(), err
	}

	paid, err := start()
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	subscription := stripetest.Subscription{
		ID:         "sub_replaced",
		CustomerID: "cus_replaced",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, checkoutIDOf(paid), subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the completed checkout: %v", err)
	}
	payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, subscription)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the deletion: %v", err)
	}
	other := f.stripe.OtherCredentials()
	f.replaceCredentials(t, other)

	if _, err := start(); err != nil {
		t.Fatalf("StartSubscriptionCheckout under the replaced keys: %v", err)
	}
	var created []stripetest.CheckoutSession
	for _, session := range f.stripe.API.CheckoutSessions() {
		if session.SecretKey == other[stripe.FieldSecretKey] {
			created = append(created, session)
		}
	}
	if len(created) != 1 || created[0].Form.Has("customer") {
		t.Fatalf("sessions on the new account = %+v, want one for a new customer", created)
	}
}

// Starting a subscription checkout spends the reader's allowance before
// anything is written or asked of the provider.
func TestDBStartSubscriptionCheckoutSpendsTheReadersAllowance(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixtureWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.SubscriptionCheckout = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Published: true})
	request := &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()}
	if _, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), request); err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	if _, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), request); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a second start over the limit = %v, want resource_exhausted", err)
	}
	if got := len(f.stripe.API.CheckoutSessions()); got != 1 {
		t.Fatalf("checkout sessions = %d, want the refused start to have asked Stripe for nothing", got)
	}
}

// A reader who closes their account can reach no billing page to cancel their
// subscription, so the deletion cancels it, at once, on the tenant's Stripe
// account. A subscription that is over, and another reader's, are left alone.
func TestDBDeleteMeCancelsTheReadersSubscription(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	other := f.pg.SeedEndUser(t, f.tenant.ID, "SUBREADER02", "other@example.com", "Other subscriber")
	subscribe := func(id string, readerID uuid.UUID, status string) stripetest.Subscription {
		t.Helper()
		subscription := stripetest.Subscription{
			ID:         id,
			CustomerID: "cus_" + id,
			PriceID:    "price_monthly",
			Status:     status,
			Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, readerID, plan.ID, "price_monthly"),
		}
		payload, headers := f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the subscription %s: %v", id, err)
		}
		return subscription
	}
	subscribe("sub_earlier", f.reader.ID, "canceled")
	billed := subscribe("sub_billed", f.reader.ID, "active")
	subscribe("sub_other", other.ID, "active")

	if _, err := f.auth.DeleteMe(f.readerCtx(t), &publirav1.DeleteMeRequest{Tenant: tenantContext(f.tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe: %v", err)
	}
	if got := f.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2", f.tenant.ID, outbox.EventTypeSubscriptionCancel); got != 1 {
		t.Fatalf("cancellations queued = %d, want the billed subscription's alone", got)
	}
	f.cancelSubscriptions(t)

	if got := f.stripeStatus(t, "sub_billed"); got != "canceled" {
		t.Fatalf("the deleted reader's subscription is %q on Stripe, want canceled", got)
	}
	if got := f.stripeStatus(t, "sub_other"); got != "active" {
		t.Fatalf("another reader's subscription is %q on Stripe, want active", got)
	}
	if got := f.stripe.API.SubscriptionCancellations(); len(got) != 1 {
		t.Fatalf("cancellations sent = %+v, want one", got)
	}

	// Stripe then reports the cancellation, which is recorded for no one and
	// owes nothing further.
	billed.Status = "canceled"
	payload, headers := f.stripe.SubscriptionDeleted(t, f.credentials, billed)
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the deletion: %v", err)
	}
	if got := f.countRows(t, "SELECT count(*) FROM subscriptions WHERE tenant_id = $1 AND stripe_subscription_id = 'sub_billed' AND status = 'canceled' AND user_id IS NULL", f.tenant.ID); got != 1 {
		t.Fatalf("recorded cancellations without the reader = %d, want 1", got)
	}
	if got := f.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND status = 'pending'", f.tenant.ID, outbox.EventTypeSubscriptionCancel); got != 0 {
		t.Fatalf("cancellations pending after Stripe reported the cancellation = %d, want 0", got)
	}
}

// A checkout paid by a reader who closed their account before Stripe reported
// it starts a subscription the deletion could not find. The webhook that
// records it for no one cancels it.
func TestDBProcessPaymentWebhookCancelsASubscriptionWhoseReaderIsGone(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	if _, err := f.auth.DeleteMe(f.readerCtx(t), &publirav1.DeleteMeRequest{Tenant: tenantContext(f.tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe: %v", err)
	}

	subscription := stripetest.Subscription{
		ID:         "sub_late",
		CustomerID: "cus_late",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, "cs_late", subscription)
	for range 2 {
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the completed checkout: %v", err)
		}
	}
	if got := f.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2", f.tenant.ID, outbox.EventTypeSubscriptionCancel); got != 1 {
		t.Fatalf("cancellations queued = %d, want one however often the notification is delivered", got)
	}
	f.cancelSubscriptions(t)
	if got := f.stripeStatus(t, "sub_late"); got != "canceled" {
		t.Fatalf("the subscription is %q on Stripe, want canceled", got)
	}
}

// A webhook that records a reader's subscription while their account is being
// deleted, after the deletion read which subscriptions to cancel, waits for
// the deletion and then finds the reader gone, so the subscription it records
// is canceled too rather than left billing for no one.
func TestDBProcessPaymentWebhookWaitsForAnAccountDeletionInProgress(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	deletion, err := f.pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the deletion: %v", err)
	}
	defer deletion.Rollback() //nolint:errcheck
	if err := outbox.QueueSubscriptionCancellationsForUser(ctx, dbmodels.New(deletion), f.tenant.ID, f.reader.ID); err != nil {
		t.Fatalf("QueueSubscriptionCancellationsForUser: %v", err)
	}

	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, "cs_during_deletion", stripetest.Subscription{
		ID:         "sub_during_deletion",
		CustomerID: "cus_during_deletion",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
	})
	delivered := make(chan error, 1)
	go func() {
		_, err := f.purchases.ProcessPaymentWebhook(ctx, stripeWebhookRequest(f.tenant.ID.String(), payload, headers))
		delivered <- err
	}()

	// Without the lock the webhook would commit here with the reader on the
	// row, and the delete below would leave it naming no one.
	testutil.WaitForBlockedCall(t, f.pg.DB, delivered)

	if _, err := deletion.ExecContext(ctx, "DELETE FROM users WHERE id = $1", f.reader.ID); err != nil {
		t.Fatalf("delete the account: %v", err)
	}
	if err := deletion.Commit(); err != nil {
		t.Fatalf("commit the deletion: %v", err)
	}
	if err := <-delivered; err != nil {
		t.Fatalf("deliver the completed checkout: %v", err)
	}

	if got := f.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND payload->>'subscription_id' = 'sub_during_deletion'", f.tenant.ID, outbox.EventTypeSubscriptionCancel); got != 1 {
		t.Fatalf("cancellations queued for the subscription = %d, want 1", got)
	}
}

// A subscription owes the endpoint that subscribed to it subscription.started
// when it starts to be billed and subscription.ended when it stops, once each
// however often a notification is delivered, and nothing for a change that
// keeps it billed.
func TestDBASubscriptionOwesItsWebhookEndpointItsStartAndItsEnd(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_hooked", Published: true})
	if _, err := f.pg.DB.ExecContext(context.Background(), `
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://crm.example.com/publira', 'sealed', 'whsec_••••', ARRAY['subscription.started', 'subscription.ended'])
	`, uuid.Must(uuid.NewV7()), f.tenant.ID); err != nil {
		t.Fatalf("insert webhook endpoint: %v", err)
	}
	owed := func() []string {
		t.Helper()
		rows, err := f.pg.DB.QueryContext(context.Background(), `
			SELECT event_type || ':' || (payload->'data'->>'status') || ':' || (payload->'data'->>'reader_public_id')
			FROM webhook_deliveries WHERE tenant_id = $1 ORDER BY created_at, id
		`, f.tenant.ID)
		if err != nil {
			t.Fatalf("read webhook deliveries: %v", err)
		}
		defer rows.Close() //nolint:errcheck
		var got []string
		for rows.Next() {
			var row string
			if err := rows.Scan(&row); err != nil {
				t.Fatalf("scan webhook delivery: %v", err)
			}
			got = append(got, row)
		}
		return got
	}

	started, err := f.subscriptions.StartSubscriptionCheckout(f.readerCtx(t), &publirav1.StartSubscriptionCheckoutRequest{Tenant: tenantContext(f.tenant), PlanId: plan.ID.String()})
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	subscription := stripetest.Subscription{
		ID:               "sub_hooked",
		CustomerID:       "cus_hooked",
		PriceID:          "price_hooked",
		Status:           "active",
		CurrentPeriodEnd: time.Now().Add(30 * 24 * time.Hour).Unix(),
		Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_hooked"),
	}
	payload, headers := f.stripe.SubscriptionCheckoutCompleted(t, f.credentials, checkoutIDOf(started.CheckoutUrl), subscription)
	for range 2 {
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the completed checkout: %v", err)
		}
	}
	subscription.Status = "past_due"
	payload, headers = f.stripe.InvoicePaymentFailed(t, f.credentials, subscription, stripetest.FailedInvoice{})
	if err := f.deliver(t, payload, headers); err != nil {
		t.Fatalf("deliver the failed payment: %v", err)
	}
	payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, subscription)
	for range 2 {
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the deletion: %v", err)
		}
	}

	want := []string{
		"subscription.started:active:" + f.reader.PublicID,
		"subscription.ended:canceled:" + f.reader.PublicID,
	}
	if got := owed(); !slices.Equal(got, want) {
		t.Fatalf("webhook deliveries = %v, want %v", got, want)
	}
}

// subscriptionEndedMails answers the mails of ended subscriptions the webhook
// has queued for the fixture's tenant, with the outbox key each was queued
// under.
func (f *subscriptionFixture) subscriptionEndedMails(t *testing.T) []outbox.SubscriptionEndedPayload {
	t.Helper()
	rows, err := f.pg.DB.QueryContext(context.Background(),
		"SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 ORDER BY created_at, id",
		f.tenant.ID, outbox.EventTypeSubscriptionEnded)
	if err != nil {
		t.Fatalf("read the mails queued: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var mails []outbox.SubscriptionEndedPayload
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatalf("scan a mail queued: %v", err)
		}
		var payload outbox.SubscriptionEndedPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode a mail queued: %v", err)
		}
		mails = append(mails, payload)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the mails queued: %v", err)
	}
	return mails
}

// A subscription the reader cancels at once, one set to cancel at the end of
// its period, and one Stripe gives up collecting each owe the reader one mail
// of their end, however often the notification of the end is delivered,
// carrying the instant Stripe ended it at.
// A subscription whose first payment never went through was never billed, and
// one whose reader's account is gone has nobody to tell; neither owes a mail.
func TestDBProcessPaymentWebhookOwesTheReaderOneMailWhenTheSubscriptionEnds(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	periodEnd := time.Now().UTC().Add(30 * 24 * time.Hour).Truncate(time.Second)
	subscriptionOf := func(id, status string) stripetest.Subscription {
		return stripetest.Subscription{
			ID:               id,
			CustomerID:       "cus_ending",
			PriceID:          "price_monthly",
			Status:           status,
			CurrentPeriodEnd: periodEnd.Unix(),
			Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
		}
	}
	deliver := func(t *testing.T, what string, payload []byte, headers http.Header, deliveries int) {
		t.Helper()
		for delivery := range deliveries {
			if err := f.deliver(t, payload, headers); err != nil {
				t.Fatalf("delivery %d of %s: %v", delivery+1, what, err)
			}
		}
	}
	end := func(t *testing.T, subscription stripetest.Subscription, endedAt time.Time) {
		t.Helper()
		payload, headers := f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
		deliver(t, "the update of "+subscription.ID, payload, headers, 1)
		stale, staleHeaders := f.stripe.SubscriptionUpdated(t, f.credentials, subscription)
		subscription.EndedAt = endedAt.Unix()
		payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, subscription)
		deliver(t, "the end of "+subscription.ID, payload, headers, 3)
		// A notification Stripe sent before the end and delivered after it
		// reads the subscription canceled, as it already is.
		deliver(t, "a late update of "+subscription.ID, stale, staleHeaders, 1)
	}
	recordedID := func(t *testing.T, stripeID string) uuid.UUID {
		t.Helper()
		var id uuid.UUID
		if err := f.pg.DB.QueryRowContext(context.Background(),
			"SELECT id FROM subscriptions WHERE tenant_id = $1 AND stripe_subscription_id = $2", f.tenant.ID, stripeID,
		).Scan(&id); err != nil {
			t.Fatalf("read subscription %s: %v", stripeID, err)
		}
		return id
	}

	canceledAt := time.Now().UTC().Truncate(time.Second)
	end(t, subscriptionOf("sub_canceled_at_once", "active"), canceledAt)
	atPeriodEnd := subscriptionOf("sub_canceled_at_period_end", "active")
	atPeriodEnd.CancelAtPeriodEnd = true
	end(t, atPeriodEnd, periodEnd)
	gaveUpAt := canceledAt.Add(time.Minute)
	end(t, subscriptionOf("sub_given_up", "past_due"), gaveUpAt)

	for stripeID, want := range map[string]time.Time{
		"sub_canceled_at_once":       canceledAt,
		"sub_canceled_at_period_end": periodEnd,
		"sub_given_up":               gaveUpAt,
	} {
		var endedAt sql.NullTime
		if err := f.pg.DB.QueryRowContext(context.Background(), "SELECT ended_at FROM subscriptions WHERE id = $1", recordedID(t, stripeID)).Scan(&endedAt); err != nil {
			t.Fatalf("read the end of %s: %v", stripeID, err)
		}
		if !endedAt.Valid || !endedAt.Time.Equal(want) {
			t.Errorf("%s is recorded as ended at %+v, want %s", stripeID, endedAt, want)
		}
	}

	mails := f.subscriptionEndedMails(t)
	if len(mails) != 3 {
		t.Fatalf("ended subscription mails = %d, want one per subscription however often its end is delivered", len(mails))
	}
	for i, want := range []struct {
		stripeID string
		endedAt  time.Time
	}{
		{"sub_canceled_at_once", canceledAt},
		{"sub_canceled_at_period_end", periodEnd},
		{"sub_given_up", gaveUpAt},
	} {
		mail := mails[i]
		if mail.TenantID != f.tenant.ID.String() || mail.SubscriptionID != recordedID(t, want.stripeID).String() ||
			mail.PlanID != plan.ID.String() || !mail.EndedAt.Equal(want.endedAt) {
			t.Errorf("mail %d = %+v, want %s of plan %s ended at %s", i, mail, want.stripeID, plan.ID, want.endedAt)
		}
	}

	end(t, subscriptionOf("sub_never_paid", "incomplete"), canceledAt)
	if got := len(f.subscriptionEndedMails(t)); got != 3 {
		t.Fatalf("ended subscription mails after one that was never billed = %d, want none for it", got)
	}

	orphan := subscriptionOf("sub_orphaned", "active")
	payload, headers := f.stripe.SubscriptionUpdated(t, f.credentials, orphan)
	deliver(t, "the update of the orphaned subscription", payload, headers, 1)
	if _, err := f.auth.DeleteMe(f.readerCtx(t), &publirav1.DeleteMeRequest{Tenant: tenantContext(f.tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe: %v", err)
	}
	payload, headers = f.stripe.SubscriptionDeleted(t, f.credentials, orphan)
	deliver(t, "the end of the orphaned subscription", payload, headers, 1)
	if got := len(f.subscriptionEndedMails(t)); got != 3 {
		t.Fatalf("ended subscription mails after the reader is gone = %d, want none for them", got)
	}
}

// A subscription is recorded in the mode Stripe holds it in, and has no end
// until it ends.
func TestDBStripeSubscriptionIsRecordedInItsMode(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixture(t)
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{StripePriceID: "price_monthly", Published: true})
	for stripeID, test := range map[string]bool{"sub_live": false, "sub_test": true} {
		payload, headers := f.stripe.SubscriptionUpdated(t, f.credentials, stripetest.Subscription{
			ID:               stripeID,
			CustomerID:       "cus_mode",
			PriceID:          "price_monthly",
			Status:           "active",
			CurrentPeriodEnd: time.Now().Add(30 * 24 * time.Hour).Unix(),
			Metadata:         stripetest.SubscriptionMetadata(f.tenant.ID, f.reader.ID, plan.ID, "price_monthly"),
			Test:             test,
		})
		if err := f.deliver(t, payload, headers); err != nil {
			t.Fatalf("deliver the update of %s: %v", stripeID, err)
		}
		if got := f.countRows(t, "SELECT count(*) FROM subscriptions WHERE stripe_subscription_id = $1 AND is_test = $2 AND ended_at IS NULL", stripeID, test); got != 1 {
			t.Errorf("%s is not recorded as going on with is_test = %v", stripeID, test)
		}
	}
}
