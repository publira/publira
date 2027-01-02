package stripe_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
)

func TestDescribePriceAnswersOnlyARecurringPrice(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	secretKey := checkoutCredentials[stripe.FieldSecretKey]
	api.SetPrice(secretKey, stripetest.Price{ID: "price_monthly", Active: true, Amount: 980, Currency: "JPY", Type: "recurring", Interval: "month", IntervalCount: 1})
	api.SetPrice(secretKey, stripetest.Price{ID: "price_archived", Active: false, Amount: 9800, Currency: "JPY", Type: "recurring", Interval: "year", IntervalCount: 1})
	api.SetPrice(secretKey, stripetest.Price{ID: "price_once", Active: true, Amount: 500, Currency: "JPY", Type: "one_time"})

	price, err := provider.DescribePrice(t.Context(), checkoutCredentials, "price_monthly")
	if err != nil {
		t.Fatalf("DescribePrice: %v", err)
	}
	want := paymentprovider.Price{ID: "price_monthly", Active: true, Amount: 980, Currency: "JPY", Interval: paymentprovider.IntervalMonth, IntervalCount: 1}
	if price != want {
		t.Fatalf("price = %+v, want %+v", price, want)
	}

	price, err = provider.DescribePrice(t.Context(), checkoutCredentials, "price_archived")
	if err != nil {
		t.Fatalf("DescribePrice of an archived price: %v", err)
	}
	if price.Active {
		t.Fatalf("price = %+v, want it reported inactive", price)
	}

	for _, id := range []string{"price_once", "price_missing"} {
		if _, err := provider.DescribePrice(t.Context(), checkoutCredentials, id); !errors.Is(err, paymentprovider.ErrPriceNotFound) {
			t.Errorf("DescribePrice(%s) = %v, want ErrPriceNotFound", id, err)
		}
	}
	// Each account holds its own prices.
	other := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_other"}
	if _, err := provider.DescribePrice(t.Context(), other, "price_monthly"); !errors.Is(err, paymentprovider.ErrPriceNotFound) {
		t.Errorf("DescribePrice on another account = %v, want ErrPriceNotFound", err)
	}
}

// The session and the subscription it starts both carry the plan, so every
// later notification about the subscription names whose it is.
func TestStartSubscriptionCheckoutCarriesThePlanOnTheSessionAndTheSubscription(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	request := paymentprovider.SubscriptionCheckoutRequest{
		TenantID:       uuid.New(),
		ReaderID:       uuid.New(),
		PlanID:         uuid.New(),
		PriceID:        "price_monthly",
		SuccessURL:     "https://store.example/my?subscription=success",
		CancelURL:      "https://store.example/plans?subscription=cancelled",
		IdempotencyKey: "subscription-checkout:key",
	}
	checkout, err := provider.StartSubscriptionCheckout(t.Context(), checkoutCredentials, request)
	if err != nil {
		t.Fatalf("StartSubscriptionCheckout: %v", err)
	}
	if checkout.ID == "" || checkout.URL == "" || checkout.Status != paymentprovider.SubscriptionCheckoutOpen {
		t.Fatalf("checkout = %+v, want an open one with an id and a URL", checkout)
	}
	api.SetSubscription(checkoutCredentials[stripe.FieldSecretKey], stripetest.Subscription{ID: "sub_earlier", CustomerID: "cus_returning", Status: "canceled"})
	request.CustomerID = "cus_returning"
	if _, err := provider.StartSubscriptionCheckout(t.Context(), checkoutCredentials, request); err != nil {
		t.Fatalf("StartSubscriptionCheckout for a returning customer: %v", err)
	}
	// A customer is its account's own.
	other := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_other"}
	if _, err := provider.StartSubscriptionCheckout(t.Context(), other, request); !errors.Is(err, paymentprovider.ErrCustomerNotFound) {
		t.Fatalf("StartSubscriptionCheckout for a customer of another account = %v, want ErrCustomerNotFound", err)
	}

	sessions := api.CheckoutSessions()
	if len(sessions) != 2 {
		t.Fatalf("checkout sessions = %d, want 2", len(sessions))
	}
	form := sessions[0].Form
	if form.Get("mode") != "subscription" || form.Get("line_items[0][price]") != "price_monthly" || form.Get("line_items[0][quantity]") != "1" {
		t.Fatalf("session = %v, want one line of the plan's price in subscription mode", form)
	}
	for _, prefix := range []string{"metadata", "subscription_data[metadata]"} {
		if form.Get(prefix+"["+paymentprovider.MetadataTenantID+"]") != request.TenantID.String() ||
			form.Get(prefix+"["+paymentprovider.MetadataUserID+"]") != request.ReaderID.String() ||
			form.Get(prefix+"["+stripe.MetadataPlanID+"]") != request.PlanID.String() ||
			form.Get(prefix+"["+stripe.MetadataPriceID+"]") != "price_monthly" {
			t.Fatalf("session = %v, want the tenant, the reader, the plan, and its price in %s", form, prefix)
		}
	}
	if form.Get("success_url") != "https://store.example/my?session_id=%7BCHECKOUT_SESSION_ID%7D&subscription=success" {
		t.Fatalf("success_url = %q, want the session named in it", form.Get("success_url"))
	}
	if form.Get("allow_promotion_codes") != "true" || form.Has("customer") {
		t.Fatalf("session = %v, want promotion codes allowed and no customer named", form)
	}
	if sessions[0].IdempotencyKey != "subscription-checkout:key" {
		t.Fatalf("idempotency key = %q", sessions[0].IdempotencyKey)
	}
	if got := sessions[1].Form.Get("customer"); got != "cus_returning" {
		t.Fatalf("customer = %q, want the reader's earlier customer", got)
	}
}

func TestStartBillingPortalOpensTheCustomersPortal(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	portalURL, err := provider.StartBillingPortal(t.Context(), checkoutCredentials, paymentprovider.BillingPortalRequest{
		CustomerID: "cus_reader",
		ReturnURL:  "https://store.example/my",
	})
	if err != nil {
		t.Fatalf("StartBillingPortal: %v", err)
	}
	if portalURL == "" {
		t.Fatal("StartBillingPortal answered no URL")
	}
	portals := api.BillingPortalSessions()
	if len(portals) != 1 || portals[0].Form.Get("customer") != "cus_reader" || portals[0].Form.Get("return_url") != "https://store.example/my" {
		t.Fatalf("portal sessions = %+v, want one for the customer returning to /my", portals)
	}
}

// Every notification about a subscription a plan's checkout started names that
// subscription, and leaves reading it to RetrieveSubscription.
func TestParseNotificationNamesTheSubscription(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := fixture.Provider()
	credentials := fixture.Credentials()
	subscription := stripetest.Subscription{
		ID:         "sub_parse",
		CustomerID: "cus_parse",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
	}
	cases := map[string]func() ([]byte, map[string][]string){
		"a completed subscription checkout": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionCheckoutCompleted(t, credentials, "cs_parse", subscription)
		},
		"an update": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionUpdated(t, credentials, subscription)
		},
		"a deletion": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionDeleted(t, credentials, subscription)
		},
	}
	for name, notification := range cases {
		t.Run(name, func(t *testing.T) {
			payload, headers := notification()
			event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
			if err != nil {
				t.Fatalf("ParseNotification: %v", err)
			}
			changed, ok := event.(paymentprovider.SubscriptionChanged)
			if !ok {
				t.Fatalf("event = %T, want SubscriptionChanged", event)
			}
			if changed.ID == "" || changed.SubscriptionID != "sub_parse" {
				t.Fatalf("event = %+v, want it to name sub_parse", changed)
			}
		})
	}
}

// A failed attempt at a renewal names the subscription to read again and the
// invoice it could not collect: what it asks for, when Stripe tries again, and
// whether it is of the test mode. One that asks for nothing only names the
// subscription.
func TestParseNotificationReadsAFailedRenewal(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := fixture.Provider()
	credentials := fixture.Credentials()
	subscription := stripetest.Subscription{
		ID:         "sub_failed",
		CustomerID: "cus_failed",
		PriceID:    "price_monthly",
		Status:     "past_due",
		Metadata:   stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
	}
	nextAttempt := time.Date(2026, time.April, 5, 3, 0, 0, 0, time.UTC)
	cases := map[string]struct {
		invoice stripetest.FailedInvoice
		want    paymentprovider.SubscriptionPaymentFailed
	}{
		"an attempt Stripe follows with another": {
			invoice: stripetest.FailedInvoice{EventID: "evt_failed_first", InvoiceID: "in_failed", Amount: 980, Currency: "JPY", NextAttempt: nextAttempt},
			want: paymentprovider.SubscriptionPaymentFailed{
				ID: "evt_failed_first", SubscriptionID: "sub_failed", InvoiceID: "in_failed",
				Amount: 980, Currency: "JPY", NextAttempt: nextAttempt,
			},
		},
		"an attempt of the test mode that names no next one": {
			invoice: stripetest.FailedInvoice{EventID: "evt_failed_last", InvoiceID: "in_failed", Amount: 1500, Currency: "USD", Test: true},
			want: paymentprovider.SubscriptionPaymentFailed{
				ID: "evt_failed_last", SubscriptionID: "sub_failed", InvoiceID: "in_failed",
				Amount: 1500, Currency: "USD", Test: true,
			},
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			payload, headers := fixture.InvoicePaymentFailed(t, credentials, subscription, tc.invoice)
			event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
			if err != nil {
				t.Fatalf("ParseNotification: %v", err)
			}
			failed, ok := event.(paymentprovider.SubscriptionPaymentFailed)
			if !ok {
				t.Fatalf("event = %T, want SubscriptionPaymentFailed", event)
			}
			if !failed.NextAttempt.Equal(tc.want.NextAttempt) {
				t.Fatalf("next attempt = %s, want %s", failed.NextAttempt, tc.want.NextAttempt)
			}
			failed.NextAttempt = tc.want.NextAttempt
			if failed != tc.want {
				t.Fatalf("event = %+v, want %+v", failed, tc.want)
			}
		})
	}

	t.Run("an invoice that asks for nothing", func(t *testing.T) {
		payload, headers := stripetest.SignedEvent(t, credentials[stripe.FieldWebhookSecret], "invoice.payment_failed", map[string]any{
			"id":         "in_nothing",
			"object":     "invoice",
			"amount_due": 0,
			"parent": map[string]any{
				"type": "subscription_details",
				"subscription_details": map[string]any{
					"metadata":     subscription.Metadata,
					"subscription": subscription.ID,
				},
			},
		})
		event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
		if err != nil {
			t.Fatalf("ParseNotification: %v", err)
		}
		if changed, ok := event.(paymentprovider.SubscriptionChanged); !ok || changed.SubscriptionID != "sub_failed" {
			t.Fatalf("event = %+v, want SubscriptionChanged naming sub_failed", event)
		}
	})
}

// RetrieveSubscription answers the subscription as Stripe holds it at the
// moment it is asked, whatever a notification about it carried.
func TestRetrieveSubscriptionAnswersTheSubscriptionAsStripeHoldsItNow(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := stripe.New(stripe.WithAPIURL(fixture.API.URL()))
	credentials := fixture.Credentials()
	tenantID, readerID, planID := uuid.New(), uuid.New(), uuid.New()
	periodEnd := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	subscription := stripetest.Subscription{
		ID:               "sub_retrieve",
		CustomerID:       "cus_retrieve",
		PriceID:          "price_monthly",
		Status:           "active",
		CurrentPeriodEnd: periodEnd.Unix(),
		Metadata:         stripetest.SubscriptionMetadata(tenantID, readerID, planID, "price_monthly"),
	}
	fixture.SubscriptionUpdated(t, credentials, subscription)
	// The subscription changes again after the notification was sent.
	subscription.Status = "past_due"
	subscription.CancelAtPeriodEnd = true
	fixture.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)

	got, err := provider.RetrieveSubscription(t.Context(), credentials, "sub_retrieve")
	if err != nil {
		t.Fatalf("RetrieveSubscription: %v", err)
	}
	want := paymentprovider.Subscription{
		ID:                "sub_retrieve",
		CustomerID:        "cus_retrieve",
		TenantID:          tenantID,
		ReaderID:          readerID,
		PlanID:            planID,
		CheckoutPriceID:   "price_monthly",
		PriceID:           "price_monthly",
		Status:            paymentprovider.SubscriptionPastDue,
		CurrentPeriodEnd:  periodEnd,
		CancelAtPeriodEnd: true,
	}
	if got != want {
		t.Fatalf("subscription = %+v, want %+v", got, want)
	}

	// Canceled at once, in the account's test mode.
	endedAt := periodEnd.AddDate(0, 0, -10)
	subscription.Status, subscription.EndedAt, subscription.Test = "canceled", endedAt.Unix(), true
	fixture.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)
	got, err = provider.RetrieveSubscription(t.Context(), credentials, "sub_retrieve")
	if err != nil {
		t.Fatalf("RetrieveSubscription of the canceled subscription: %v", err)
	}
	want.Status, want.EndedAt, want.Test = paymentprovider.SubscriptionCanceled, endedAt, true
	if got != want {
		t.Fatalf("canceled subscription = %+v, want %+v", got, want)
	}
}

// Stripe moves a subscription's period on when it raises a renewal invoice,
// paid or not, so a past-due subscription is read as ending PastDueGrace after
// the oldest of its open invoices was created, however long Stripe's period
// runs and wherever in it that invoice fell. One with no invoice open, and any
// other subscription, ends where Stripe says its period does.
func TestRetrieveSubscriptionEndsAPastDueSubscriptionWithItsGrace(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := stripe.New(stripe.WithAPIURL(fixture.API.URL()))
	credentials := fixture.Credentials()
	periodEnd := time.Date(2027, 6, 1, 0, 0, 0, 0, time.UTC)
	renewal := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		status string
		open   []time.Time
		want   time.Time
	}{
		{"past due on one renewal", "past_due", []time.Time{renewal}, renewal.Add(stripe.PastDueGrace)},
		{"past due on renewals raised since", "past_due", []time.Time{renewal.AddDate(0, 2, 0), renewal, renewal.AddDate(0, 1, 0)}, renewal.Add(stripe.PastDueGrace)},
		{"past due on a proration in the middle of the period", "past_due", []time.Time{renewal.AddDate(0, 0, 10)}, renewal.AddDate(0, 0, 10).Add(stripe.PastDueGrace)},
		{"past due with nothing open", "past_due", nil, periodEnd},
		{"active", "active", nil, periodEnd},
		{"unpaid", "unpaid", []time.Time{renewal}, periodEnd},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var open []int64
			for _, at := range tc.open {
				open = append(open, at.Unix())
			}
			fixture.API.SetSubscription(credentials[stripe.FieldSecretKey], stripetest.Subscription{
				ID:               "sub_grace",
				CustomerID:       "cus_grace",
				PriceID:          "price_monthly",
				Status:           tc.status,
				CurrentPeriodEnd: periodEnd.Unix(),
				OpenInvoices:     open,
				Metadata:         stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
			})
			got, err := provider.RetrieveSubscription(t.Context(), credentials, "sub_grace")
			if err != nil {
				t.Fatalf("RetrieveSubscription: %v", err)
			}
			if !got.CurrentPeriodEnd.Equal(tc.want) {
				t.Fatalf("current period end = %s, want %s", got.CurrentPeriodEnd, tc.want)
			}
		})
	}
}

// CancelSubscription ends the subscription at once, rather than at the end of
// the period the reader paid for.
func TestCancelSubscriptionEndsTheSubscriptionNow(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	secretKey := checkoutCredentials[stripe.FieldSecretKey]
	api.SetSubscription(secretKey, stripetest.Subscription{
		ID:                "sub_cancel",
		CustomerID:        "cus_cancel",
		PriceID:           "price_monthly",
		Status:            "active",
		CancelAtPeriodEnd: true,
		Metadata:          stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
	})

	if err := provider.CancelSubscription(t.Context(), checkoutCredentials, "sub_cancel"); err != nil {
		t.Fatalf("CancelSubscription: %v", err)
	}
	if got, _ := api.Subscription(secretKey, "sub_cancel"); got.Status != "canceled" {
		t.Fatalf("status after the cancellation = %q, want canceled", got.Status)
	}
	if got := api.SubscriptionCancellations(); len(got) != 1 || got[0].SubscriptionID != "sub_cancel" {
		t.Fatalf("cancellations = %+v, want sub_cancel's alone", got)
	}

	if err := provider.CancelSubscription(t.Context(), checkoutCredentials, "sub_missing"); !errors.Is(err, paymentprovider.ErrSubscriptionNotFound) {
		t.Fatalf("CancelSubscription of a subscription the account does not hold = %v, want ErrSubscriptionNotFound", err)
	}
	other := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_other"}
	if err := provider.CancelSubscription(t.Context(), other, "sub_cancel"); !errors.Is(err, paymentprovider.ErrSubscriptionNotFound) {
		t.Fatalf("CancelSubscription on another account = %v, want ErrSubscriptionNotFound", err)
	}
	api.FailNextSubscriptionCancel(secretKey, "sub_cancel")
	if err := provider.CancelSubscription(t.Context(), checkoutCredentials, "sub_cancel"); err == nil ||
		errors.Is(err, paymentprovider.ErrSubscriptionNotFound) || errors.Is(err, paymentprovider.ErrCredentialsRefused) {
		t.Fatalf("CancelSubscription Stripe could not take = %v, want an error about neither the subscription nor the key", err)
	}

	// A rolled or revoked key is refused before Stripe looks the subscription up.
	api.RevokeSecretKey(secretKey)
	if err := provider.CancelSubscription(t.Context(), checkoutCredentials, "sub_cancel"); !errors.Is(err, paymentprovider.ErrCredentialsRefused) {
		t.Fatalf("CancelSubscription with a revoked key = %v, want ErrCredentialsRefused", err)
	}
	if _, err := provider.RetrieveSubscription(t.Context(), checkoutCredentials, "sub_cancel"); !errors.Is(err, paymentprovider.ErrCredentialsRefused) {
		t.Fatalf("RetrieveSubscription with a revoked key = %v, want ErrCredentialsRefused", err)
	}
}

// A subscription Stripe does not hold, one in a state this server does not
// know, or one no plan's checkout started is refused for that reason, rather
// than recorded as something it was not read as.
func TestRetrieveSubscriptionRefusesASubscriptionItCannotRead(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := stripe.New(stripe.WithAPIURL(fixture.API.URL()))
	credentials := fixture.Credentials()

	if _, err := provider.RetrieveSubscription(t.Context(), credentials, "sub_missing"); !errors.Is(err, paymentprovider.ErrSubscriptionNotFound) {
		t.Fatalf("RetrieveSubscription of a missing subscription = %v, want ErrSubscriptionNotFound", err)
	}
	fixture.API.SetSubscription(credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:         "sub_unknown_status",
		CustomerID: "cus_unknown_status",
		PriceID:    "price_monthly",
		Status:     "suspended",
		Metadata:   stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
	})
	if _, err := provider.RetrieveSubscription(t.Context(), credentials, "sub_unknown_status"); err == nil || !strings.Contains(err.Error(), `unknown subscription status "suspended"`) {
		t.Fatalf("RetrieveSubscription of an unknown status = %v, want the status refused", err)
	}
	fixture.API.SetSubscription(credentials[stripe.FieldSecretKey], stripetest.Subscription{
		ID:         "sub_no_metadata",
		CustomerID: "cus_no_metadata",
		PriceID:    "price_monthly",
		Status:     "active",
		Metadata:   map[string]string{},
	})
	if _, err := provider.RetrieveSubscription(t.Context(), credentials, "sub_no_metadata"); err == nil || !strings.Contains(err.Error(), "invalid "+paymentprovider.MetadataTenantID+" metadata") {
		t.Fatalf("RetrieveSubscription of a subscription no plan started = %v, want its missing metadata refused", err)
	}
}

// An open checkout can be read and expired; one that is no longer open is
// refused as such, so the caller reads it again.
func TestSubscriptionCheckoutsCanBeReadAndExpired(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	start := func() paymentprovider.SubscriptionCheckout {
		t.Helper()
		checkout, err := provider.StartSubscriptionCheckout(t.Context(), checkoutCredentials, paymentprovider.SubscriptionCheckoutRequest{
			TenantID:   uuid.New(),
			ReaderID:   uuid.New(),
			PlanID:     uuid.New(),
			PriceID:    "price_monthly",
			SuccessURL: "https://store.example/my",
			CancelURL:  "https://store.example/plans",
		})
		if err != nil {
			t.Fatalf("StartSubscriptionCheckout: %v", err)
		}
		return checkout
	}

	open := start()
	got, err := provider.GetSubscriptionCheckout(t.Context(), checkoutCredentials, open.ID)
	if err != nil || got.Status != paymentprovider.SubscriptionCheckoutOpen || got.URL == "" {
		t.Fatalf("GetSubscriptionCheckout = (%+v, %v), want it open with its URL", got, err)
	}
	if err := provider.ExpireSubscriptionCheckout(t.Context(), checkoutCredentials, open.ID); err != nil {
		t.Fatalf("ExpireSubscriptionCheckout: %v", err)
	}
	got, err = provider.GetSubscriptionCheckout(t.Context(), checkoutCredentials, open.ID)
	if err != nil || got.Status != paymentprovider.SubscriptionCheckoutExpired || got.URL != "" {
		t.Fatalf("GetSubscriptionCheckout after expiring = (%+v, %v), want it expired", got, err)
	}
	if err := provider.ExpireSubscriptionCheckout(t.Context(), checkoutCredentials, open.ID); !errors.Is(err, paymentprovider.ErrCheckoutNotOpen) {
		t.Fatalf("ExpireSubscriptionCheckout of an expired checkout = %v, want ErrCheckoutNotOpen", err)
	}

	paid := start()
	api.CompleteCheckoutSession(checkoutCredentials[stripe.FieldSecretKey], paid.ID, "sub_paid")
	if err := provider.ExpireSubscriptionCheckout(t.Context(), checkoutCredentials, paid.ID); !errors.Is(err, paymentprovider.ErrCheckoutNotOpen) {
		t.Fatalf("ExpireSubscriptionCheckout of a paid checkout = %v, want ErrCheckoutNotOpen", err)
	}
	got, err = provider.GetSubscriptionCheckout(t.Context(), checkoutCredentials, paid.ID)
	if err != nil || got.Status != paymentprovider.SubscriptionCheckoutComplete || got.SubscriptionID != "sub_paid" {
		t.Fatalf("GetSubscriptionCheckout of a paid checkout = (%+v, %v), want it complete with its subscription", got, err)
	}

	// A checkout is its account's own, so one started under the keys a tenant
	// has since replaced is not found under the new ones.
	other := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_other"}
	if _, err := provider.GetSubscriptionCheckout(t.Context(), other, start().ID); !errors.Is(err, paymentprovider.ErrCheckoutNotFound) {
		t.Fatalf("GetSubscriptionCheckout of another account's checkout = %v, want ErrCheckoutNotFound", err)
	}
}

// A Stripe account can sell subscriptions this integration did not start; a
// notification about one is acknowledged and changes nothing.
func TestParseNotificationIgnoresSubscriptionsItDidNotStart(t *testing.T) {
	fixture := stripetest.NewFixture(t)
	provider := fixture.Provider()
	credentials := fixture.Credentials()
	foreign := stripetest.Subscription{
		ID:         "sub_foreign",
		CustomerID: "cus_foreign",
		PriceID:    "price_other",
		Status:     "active",
		Metadata:   map[string]string{},
	}
	cases := map[string]func() ([]byte, map[string][]string){
		"checkout": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionCheckoutCompleted(t, credentials, "cs_foreign", foreign)
		},
		"update": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionUpdated(t, credentials, foreign)
		},
		"deletion": func() ([]byte, map[string][]string) {
			return fixture.SubscriptionDeleted(t, credentials, foreign)
		},
		"failed renewal": func() ([]byte, map[string][]string) {
			return fixture.InvoicePaymentFailed(t, credentials, foreign, stripetest.FailedInvoice{})
		},
	}
	for name, notification := range cases {
		t.Run(name, func(t *testing.T) {
			payload, headers := notification()
			event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
			if err != nil {
				t.Fatalf("ParseNotification: %v", err)
			}
			if _, ok := event.(paymentprovider.Ignored); !ok {
				t.Fatalf("event = %T, want Ignored", event)
			}
		})
	}

	t.Run("an invoice no subscription raised", func(t *testing.T) {
		payload, headers := stripetest.SignedEvent(t, credentials[stripe.FieldWebhookSecret], "invoice.payment_failed", map[string]any{
			"id":     "in_once",
			"object": "invoice",
		})
		event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
		if err != nil {
			t.Fatalf("ParseNotification: %v", err)
		}
		if _, ok := event.(paymentprovider.Ignored); !ok {
			t.Fatalf("event = %T, want Ignored", event)
		}
	})
}

func TestParseNotificationIgnoresAnExpiredSubscriptionCheckout(t *testing.T) {
	payload, headers := stripetest.SignedEvent(t, testWebhookSecret, "checkout.session.expired", map[string]any{
		"id":       "cs_expired_subscription",
		"object":   "checkout.session",
		"mode":     "subscription",
		"metadata": stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly"),
	})
	event, err := stripe.New().ParseNotification(t.Context(), payload, headers, paymentprovider.Credentials{
		stripe.FieldWebhookSecret: testWebhookSecret,
	})
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	if _, ok := event.(paymentprovider.Ignored); !ok {
		t.Fatalf("event = %T, want Ignored", event)
	}
}

// invoicePaid is a paid invoice of a plan's subscription in the shape Stripe
// delivers it, with lines billing for the periods given.
func invoicePaid(id string, amount int64, metadata map[string]string, periods ...[2]int64) map[string]any {
	lines := make([]any, 0, len(periods))
	for _, period := range periods {
		lines = append(lines, map[string]any{
			"object": "line_item",
			"parent": map[string]any{
				"type":                      "subscription_item_details",
				"subscription_item_details": map[string]any{"subscription": "sub_paid"},
			},
			"period": map[string]any{"start": period[0], "end": period[1]},
		})
	}
	return map[string]any{
		"id":          id,
		"object":      "invoice",
		"amount_paid": amount,
		"currency":    "jpy",
		"livemode":    true,
		"lines":       map[string]any{"object": "list", "data": lines},
		"parent": map[string]any{
			"type": "subscription_details",
			"subscription_details": map[string]any{
				"metadata":     metadata,
				"subscription": "sub_paid",
			},
		},
		"status_transitions": map[string]any{"paid_at": int64(1772409655)},
	}
}

func TestParseNotificationReadsAPaidSubscriptionInvoice(t *testing.T) {
	api := stripetest.NewAPI(t)
	provider := stripe.New(stripe.WithAPIURL(api.URL()))
	credentials := paymentprovider.Credentials{
		stripe.FieldSecretKey:     "sk_test_invoices",
		stripe.FieldWebhookSecret: testWebhookSecret,
	}
	metadata := stripetest.SubscriptionMetadata(uuid.New(), uuid.New(), uuid.New(), "price_monthly")
	parse := func(t *testing.T, invoice map[string]any) paymentprovider.Event {
		t.Helper()
		payload, headers := stripetest.SignedEvent(t, testWebhookSecret, "invoice.paid", invoice)
		event, err := provider.ParseNotification(t.Context(), payload, headers, credentials)
		if err != nil {
			t.Fatalf("ParseNotification: %v", err)
		}
		return event
	}

	t.Run("a proration billed beside the period widens the period paid for", func(t *testing.T) {
		api.SetInvoicePayment(credentials[stripe.FieldSecretKey], "in_prorated", "pi_prorated")
		event := parse(t, invoicePaid("in_prorated", 1500, metadata, [2]int64{1772409600, 1775088000}, [2]int64{1771804800, 1772409600}))
		paid, ok := event.(paymentprovider.SubscriptionPaid)
		if !ok {
			t.Fatalf("event = %T, want SubscriptionPaid", event)
		}
		if got, want := paid.PeriodStart, time.Unix(1771804800, 0).UTC(); !got.Equal(want) {
			t.Errorf("period start = %s, want %s", got, want)
		}
		if got, want := paid.PeriodEnd, time.Unix(1775088000, 0).UTC(); !got.Equal(want) {
			t.Errorf("period end = %s, want %s", got, want)
		}
		if got, want := paid.PaidAt, time.Unix(1772409655, 0).UTC(); !got.Equal(want) {
			t.Errorf("paid at = %s, want %s", got, want)
		}
		if paid.PaymentID != "pi_prorated" {
			t.Errorf("payment = %q, want pi_prorated", paid.PaymentID)
		}
	})

	t.Run("an invoice marked paid outside Stripe names no payment", func(t *testing.T) {
		event := parse(t, invoicePaid("in_out_of_band", 980, metadata, [2]int64{1772409600, 1775088000}))
		paid, ok := event.(paymentprovider.SubscriptionPaid)
		if !ok {
			t.Fatalf("event = %T, want SubscriptionPaid", event)
		}
		if paid.PaymentID != "" {
			t.Errorf("payment = %q, want none", paid.PaymentID)
		}
	})

	t.Run("only the invoice the subscription was created with started it", func(t *testing.T) {
		for reason, want := range map[string]bool{
			"subscription_create": true,
			"subscription_cycle":  false,
			"subscription_update": false,
		} {
			invoice := invoicePaid("in_"+reason, 980, metadata, [2]int64{1772409600, 1775088000})
			invoice["billing_reason"] = reason
			paid, ok := parse(t, invoice).(paymentprovider.SubscriptionPaid)
			if !ok {
				t.Fatalf("%s: event is not SubscriptionPaid", reason)
			}
			if paid.Started != want {
				t.Errorf("%s: started = %t, want %t", reason, paid.Started, want)
			}
		}
	})

	t.Run("an invoice that paid nothing is ignored", func(t *testing.T) {
		if event := parse(t, invoicePaid("in_trial", 0, metadata, [2]int64{1772409600, 1775088000})); !isIgnored(event) {
			t.Fatalf("event = %T, want Ignored", event)
		}
	})

	t.Run("an invoice of a subscription another integration started is ignored", func(t *testing.T) {
		if event := parse(t, invoicePaid("in_foreign", 980, map[string]string{}, [2]int64{1772409600, 1775088000})); !isIgnored(event) {
			t.Fatalf("event = %T, want Ignored", event)
		}
	})

	t.Run("an invoice with no line billing a period is malformed", func(t *testing.T) {
		payload, headers := stripetest.SignedEvent(t, testWebhookSecret, "invoice.paid", invoicePaid("in_no_lines", 980, metadata))
		if _, err := provider.ParseNotification(t.Context(), payload, headers, credentials); !errors.Is(err, paymentprovider.ErrMalformedNotification) {
			t.Fatalf("ParseNotification error = %v, want ErrMalformedNotification", err)
		}
	})
}
