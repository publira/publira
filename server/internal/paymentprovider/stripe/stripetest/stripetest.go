// Package stripetest signs Stripe webhook notifications for tests and fakes
// the endpoints of Stripe's API the provider calls: the contract fixture over
// the events under testdata, [API] for a test that drives the fake directly,
// and [SignedEvent] for a test that needs an event of its own shape.
package stripetest

import (
	"cmp"
	"embed"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	stripego "github.com/stripe/stripe-go/v87"
	"github.com/stripe/stripe-go/v87/webhook"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
)

//go:embed testdata/*.json
var events embed.FS

// SignedEvent answers an event of eventType carrying object, signed with
// webhookSecret now, and the headers Stripe would deliver it with.
func SignedEvent(t testing.TB, webhookSecret, eventType string, object map[string]any) ([]byte, http.Header) {
	t.Helper()
	return SignedEventOfVersion(t, webhookSecret, eventType, stripego.APIVersion, object)
}

// SignedEventOfVersion answers what [SignedEvent] does for an event of the
// Stripe API version apiVersion, as an endpoint created with it delivers.
func SignedEventOfVersion(t testing.TB, webhookSecret, eventType, apiVersion string, object map[string]any) ([]byte, http.Header) {
	t.Helper()
	payload, err := json.Marshal(map[string]any{
		"id":          "evt_test",
		"object":      "event",
		"api_version": apiVersion,
		"type":        eventType,
		"data":        map[string]any{"object": object},
	})
	if err != nil {
		t.Fatalf("marshal event: %v", err)
	}
	return sign(payload, webhookSecret)
}

func sign(payload []byte, webhookSecret string) ([]byte, http.Header) {
	signed := webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: payload, Secret: webhookSecret})
	headers := http.Header{}
	headers.Set(stripe.SignatureHeader, signed.Header)
	return signed.Payload, headers
}

// PurchaseMetadata is the metadata a Checkout Session started for purchase
// carries.
func PurchaseMetadata(purchase paymentprovider.Purchase) map[string]string {
	metadata := map[string]string{
		paymentprovider.MetadataTenantID: purchase.TenantID.String(),
		paymentprovider.MetadataUserID:   purchase.ReaderID.String(),
		paymentprovider.MetadataPrice:    strconv.FormatInt(int64(purchase.Price), 10),
	}
	// Each of the four is written when it is set, so a purchase naming two
	// stands for a checkout the provider would have to refuse.
	if purchase.EpisodeID != uuid.Nil {
		metadata[paymentprovider.MetadataEpisodeID] = purchase.EpisodeID.String()
	}
	if purchase.VolumeID != uuid.Nil {
		metadata[paymentprovider.MetadataVolumeID] = purchase.VolumeID.String()
	}
	if purchase.SeriesBundleID != uuid.Nil {
		metadata[paymentprovider.MetadataSeriesBundleID] = purchase.SeriesBundleID.String()
	}
	if purchase.CoinPackID != uuid.Nil {
		metadata[paymentprovider.MetadataCoinPackID] = purchase.CoinPackID.String()
		metadata[paymentprovider.MetadataCoins] = strconv.FormatInt(int64(purchase.Coins), 10)
		metadata[paymentprovider.MetadataBonusCoins] = strconv.FormatInt(int64(purchase.BonusCoins), 10)
		metadata[paymentprovider.MetadataCoinExpiryDays] = strconv.FormatInt(int64(purchase.CoinExpiryDays), 10)
	}
	if purchase.ReadingPeriodHours > 0 {
		metadata[paymentprovider.MetadataReadingPeriodHours] = strconv.FormatInt(int64(purchase.ReadingPeriodHours), 10)
	}
	if purchase.Kind != "" {
		metadata[paymentprovider.MetadataKind] = string(purchase.Kind)
	}
	// Written whenever either is set, so a purchase naming one without the
	// other stands for a checkout the provider would have to refuse.
	if purchase.PromotionCodeID != uuid.Nil || purchase.ListPrice != 0 {
		metadata[paymentprovider.MetadataListPrice] = strconv.FormatInt(int64(purchase.ListPrice), 10)
		metadata[paymentprovider.MetadataPromotionCodeID] = purchase.PromotionCodeID.String()
	}
	return metadata
}

// API is a fake of the Stripe API endpoints the provider calls. Each secret key
// sees only the payment intents, Checkout Sessions, and customers made under
// it, as each Stripe account does.
type API struct {
	server *httptest.Server

	mu      sync.Mutex
	intents map[string]map[string]*paymentIntent
	refunds []Refund
	// idempotent holds the refund each idempotency key created, by secret key.
	idempotent map[string]map[string]Refund
	sessions   []CheckoutSession
	coupons    []Coupon
	// prices and subscriptions are what each secret key's account holds, by
	// id, and portals every billing portal session the fake opened.
	prices        map[string]map[string]Price
	subscriptions map[string]map[string]Subscription
	portals       []BillingPortalSession
	// cancellations are the subscriptions the fake canceled, in order, and
	// failCancel and failRead the ones whose next cancellation and next read it
	// fails, by secret key.
	cancellations []SubscriptionCancellation
	failCancel    map[string]map[string]bool
	failRead      map[string]map[string]bool
	// revoked are the secret keys the fake refuses on its subscription,
	// balance transaction, and refund routes, as Stripe refuses a key that was
	// rolled or revoked.
	revoked map[string]bool
	// sessionStates holds where each Checkout Session the fake made stands,
	// by secret key and session id, and the subscription a completed one
	// started.
	sessionStates map[string]map[string]sessionState
	// invoicePayments holds the PaymentIntent each paid invoice was paid
	// through, by secret key and invoice id.
	invoicePayments map[string]map[string]string
}

type sessionState struct {
	status              string
	subscriptionID      string
	paymentIntentStatus string
}

// Price is a Price on a fake account, in the shape Stripe answers it.
type Price struct {
	ID       string
	Active   bool
	Amount   int64
	Currency string
	// Type is recurring or one_time. Interval and IntervalCount are what a
	// recurring Price bills every.
	Type          string
	Interval      string
	IntervalCount int64
}

// Subscription is a subscription on a fake account, in the shape Stripe
// answers it.
type Subscription struct {
	ID                string
	CustomerID        string
	PriceID           string
	Status            string
	CurrentPeriodEnd  int64
	CancelAtPeriodEnd bool
	// OpenInvoices are when each of its invoices still open was created, in
	// seconds since the epoch.
	OpenInvoices []int64
	// EndedAt is when a canceled subscription stopped, and zero for one that
	// has not, which Stripe answers as null.
	EndedAt  int64
	Metadata map[string]string
	// Test is a subscription of the account's test mode.
	Test bool
}

// SubscriptionCancellation is one subscription the fake canceled.
type SubscriptionCancellation struct {
	SecretKey      string
	SubscriptionID string
}

// BillingPortalSession is one request the fake received to open a billing
// portal session.
type BillingPortalSession struct {
	SecretKey string
	Form      url.Values
}

// CheckoutSession is one request the fake received to create a Checkout
// Session, with the form it was sent.
type CheckoutSession struct {
	SecretKey      string
	IdempotencyKey string
	Form           url.Values
}

// Coupon is one coupon the fake made, with the form it was made from.
type Coupon struct {
	ID             string
	SecretKey      string
	IdempotencyKey string
	Form           url.Values
}

type paymentIntent struct {
	amount   int64
	currency string
	refunded int64
	// created is when the intent's charge was taken, in seconds since the
	// epoch, and zero for an intent no balance transaction lists, as every
	// intent is until SetCreated says otherwise. livemode is the mode it was
	// taken in.
	created  int64
	livemode bool
	// transactionType is the type of that balance transaction, and empty for a
	// charge.
	transactionType stripego.BalanceTransactionType
	// failNext makes the next refund created on the intent a failed one.
	failNext bool
}

func (i *paymentIntent) balanceTransactionType() stripego.BalanceTransactionType {
	return cmp.Or(i.transactionType, stripego.BalanceTransactionTypeCharge)
}

// chargeID is the id of the charge of the intent id, which Stripe prefixes
// with py_ rather than ch_ when its balance transaction is a payment.
func (i *paymentIntent) chargeID(id string) string {
	if i.balanceTransactionType() == stripego.BalanceTransactionTypePayment {
		return "py_" + id
	}
	return "ch_" + id
}

// Refund is one refund the fake made.
type Refund struct {
	ID              string
	SecretKey       string
	PaymentIntentID string
	Amount          int64
	IdempotencyKey  string
	// Status is succeeded, failed for a refund the fake was told to fail, or
	// what [API.SetLatestRefundStatus] made it.
	Status string
	// Metadata is the metadata the refund was created with.
	Metadata map[string]string
	// Form is the form the refund was created from.
	Form url.Values
}

// NewAPI answers a fake that serves until t ends.
func NewAPI(t testing.TB) *API {
	t.Helper()
	api := &API{
		intents:       map[string]map[string]*paymentIntent{},
		idempotent:    map[string]map[string]Refund{},
		prices:        map[string]map[string]Price{},
		subscriptions: map[string]map[string]Subscription{},
		failCancel:    map[string]map[string]bool{},
		failRead:      map[string]map[string]bool{},
		revoked:       map[string]bool{},
		sessionStates: map[string]map[string]sessionState{},

		invoicePayments: map[string]map[string]string{},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/refunds", api.createRefund)
	mux.HandleFunc("GET /v1/refunds", api.listRefunds)
	mux.HandleFunc("POST /v1/coupons", api.createCoupon)
	mux.HandleFunc("POST /v1/checkout/sessions", api.createCheckoutSession)
	mux.HandleFunc("GET /v1/checkout/sessions/{id}", api.getCheckoutSession)
	mux.HandleFunc("POST /v1/checkout/sessions/{id}/expire", api.expireCheckoutSession)
	mux.HandleFunc("GET /v1/payment_intents/{id}", api.getPaymentIntent)
	mux.HandleFunc("GET /v1/balance_transactions", api.listBalanceTransactions)
	mux.HandleFunc("GET /v1/prices/{id}", api.getPrice)
	mux.HandleFunc("GET /v1/subscriptions/{id}", api.getSubscription)
	mux.HandleFunc("DELETE /v1/subscriptions/{id}", api.cancelSubscription)
	mux.HandleFunc("POST /v1/billing_portal/sessions", api.createBillingPortalSession)
	mux.HandleFunc("GET /v1/invoice_payments", api.listInvoicePayments)
	mux.HandleFunc("GET /v1/invoices", api.listInvoices)
	api.server = httptest.NewServer(mux)
	t.Cleanup(api.server.Close)
	return api
}

// URL is the origin a provider is pointed at with [stripe.WithAPIURL].
func (a *API) URL() string {
	return a.server.URL
}

// SetPaymentIntent makes the payment intent id, under secretKey, one that has
// been paid amount in the minor unit of currency. Refunds already made on it
// stay.
func (a *API) SetPaymentIntent(secretKey, id string, amount int64, currency string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	intent := a.intent(secretKey, id)
	intent.amount = amount
	intent.currency = strings.ToLower(currency)
}

// SetRefunded makes amount the total refunded so far on the payment intent id
// under secretKey, as a refund made in the dashboard does.
func (a *API) SetRefunded(secretKey, id string, amount int64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.intent(secretKey, id).refunded = amount
}

// setCurrency makes currency the one the payment intent id under secretKey is
// in, unless it is in one already, as a refund that arrives before the
// checkout does needs it to be.
func (a *API) setCurrency(secretKey, id, currency string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if intent := a.intent(secretKey, id); intent.currency == "" {
		intent.currency = strings.ToLower(currency)
	}
}

// SetCreated makes the payment intent id under secretKey one whose charge was
// taken at at in the mode livemode names, which the balance transactions list
// as a charge unless [API.SetTransactionType] says otherwise.
func (a *API) SetCreated(secretKey, id string, at time.Time, livemode bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	intent := a.intent(secretKey, id)
	intent.created = at.Unix()
	intent.livemode = livemode
}

// SetTransactionType makes the balance transaction of the payment intent id
// under secretKey one of transactionType, such as the payment Stripe records
// for a method other than a card.
func (a *API) SetTransactionType(secretKey, id string, transactionType stripego.BalanceTransactionType) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.intent(secretKey, id).transactionType = transactionType
}

// FailNextRefund makes the next refund created on the payment intent id under
// secretKey one Stripe answers as failed, which refunds nothing.
func (a *API) FailNextRefund(secretKey, id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.intent(secretKey, id).failNext = true
}

// SetLatestRefundStatus makes status that of the latest refund created on the
// payment intent id under secretKey, as one Stripe leaves pending, or fails
// after it answered it as succeeded, comes to have. What is refunded on the
// intent is [API.SetRefunded]'s to change.
func (a *API) SetLatestRefundStatus(secretKey, id string, status stripego.RefundStatus) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for i := len(a.refunds) - 1; i >= 0; i-- {
		if a.refunds[i].SecretKey == secretKey && a.refunds[i].PaymentIntentID == id {
			a.refunds[i].Status = string(status)
			return
		}
	}
}

// RefundedTotal answers the total refunded so far on the payment intent id
// under secretKey.
func (a *API) RefundedTotal(secretKey, id string) int64 {
	a.mu.Lock()
	defer a.mu.Unlock()
	if intent, ok := a.intents[secretKey][id]; ok {
		return intent.refunded
	}
	return 0
}

// ForgetIdempotencyKeys makes the fake forget the refund each idempotency key
// under secretKey created, as Stripe forgets a key after a day.
func (a *API) ForgetIdempotencyKeys(secretKey string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.idempotent, secretKey)
}

// Refunds answers every refund the fake made, in the order it made them.
func (a *API) Refunds() []Refund {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]Refund(nil), a.refunds...)
}

// CheckoutSessions answers every Checkout Session creation the fake received.
func (a *API) CheckoutSessions() []CheckoutSession {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]CheckoutSession(nil), a.sessions...)
}

// Coupons answers every coupon the fake made, once each however often a
// request asked for it again.
func (a *API) Coupons() []Coupon {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]Coupon(nil), a.coupons...)
}

// expands reports whether params, the query or the form of a request, ask for
// the expandable field to be answered as its object. Asking for a field of
// that object asks for the object too.
func expands(params url.Values, field string) bool {
	for name, values := range params {
		if !strings.HasPrefix(name, "expand[") {
			continue
		}
		for _, value := range values {
			if value == field || strings.HasPrefix(value, field+".") {
				return true
			}
		}
	}
	return false
}

// expandable answers a field of a response holding object: object itself when
// it was asked to be expanded, and its id otherwise.
func expandable(expanded bool, object map[string]any) any {
	if expanded {
		return object
	}
	return object["id"]
}

// sameForm reports whether a request repeating an idempotency key was sent the
// parameters first used with it.
func sameForm(first, repeated url.Values) bool {
	return maps.EqualFunc(first, repeated, slices.Equal)
}

func writeIdempotencyError(w http.ResponseWriter) {
	writeErrorOfType(w, http.StatusBadRequest, "idempotency_error", "", "Keys for idempotent requests can only be used with the same parameters they were first used with.")
}

// createCoupon makes a coupon, and answers a request repeating an idempotency
// key with the coupon the key first made, or refuses it when its parameters
// are not the ones the key was first used with.
func (a *API) createCoupon(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeError(w, http.StatusBadRequest, "", err.Error())
		return
	}
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	idempotencyKey := r.Header.Get("Idempotency-Key")

	a.mu.Lock()
	var coupon Coupon
	found := false
	for _, made := range a.coupons {
		if idempotencyKey != "" && made.SecretKey == secretKey && made.IdempotencyKey == idempotencyKey {
			coupon, found = made, true
		}
	}
	if found && !sameForm(coupon.Form, r.PostForm) {
		a.mu.Unlock()
		writeIdempotencyError(w)
		return
	}
	if !found {
		coupon = Coupon{
			ID:             fmt.Sprintf("coupon_fake%04d", len(a.coupons)+1),
			SecretKey:      secretKey,
			IdempotencyKey: idempotencyKey,
			Form:           r.PostForm,
		}
		a.coupons = append(a.coupons, coupon)
	}
	a.mu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"id": coupon.ID, "object": "coupon"})
}

// createCheckoutSession records the request and answers a session with a URL.
// A session that both takes a discount and allows promotion codes is refused,
// as Stripe refuses it, and so is one for a customer the account does not
// hold.
func (a *API) createCheckoutSession(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeError(w, http.StatusBadRequest, "", err.Error())
		return
	}
	if r.PostForm.Get("allow_promotion_codes") == "true" && r.PostForm.Has("discounts[0][coupon]") {
		writeError(w, http.StatusBadRequest, "", "You may only specify one of these parameters: allow_promotion_codes, discounts.")
		return
	}
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	a.mu.Lock()
	if customer := r.PostForm.Get("customer"); customer != "" && !a.holdsCustomer(secretKey, customer) {
		a.mu.Unlock()
		writeErrorOfParam(w, http.StatusBadRequest, "resource_missing", "customer", "No such customer: '"+customer+"'")
		return
	}
	a.sessions = append(a.sessions, CheckoutSession{
		SecretKey:      secretKey,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Form:           r.PostForm,
	})
	id := fmt.Sprintf("cs_fake%04d", len(a.sessions))
	state := sessionState{status: "open"}
	a.setSessionState(secretKey, id, state)
	a.mu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(sessionObject(id, state, r.PostForm))
}

// setSessionState records where the Checkout Session id of the account of
// secretKey stands. It needs a.mu held.
func (a *API) setSessionState(secretKey, id string, state sessionState) {
	if a.sessionStates[secretKey] == nil {
		a.sessionStates[secretKey] = map[string]sessionState{}
	}
	a.sessionStates[secretKey][id] = state
}

// CompleteCheckoutSession makes the Checkout Session id, under secretKey, one
// the reader paid, which started subscriptionID, as paying it on Stripe's page
// does.
func (a *API) CompleteCheckoutSession(secretKey, id, subscriptionID string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.sessionStates[secretKey][id]
	state.status, state.subscriptionID = "complete", subscriptionID
	a.setSessionState(secretKey, id, state)
}

// FailCheckoutSessionPayment makes the Checkout Session id, under secretKey,
// one the reader completed with a payment that then failed.
func (a *API) FailCheckoutSessionPayment(secretKey, id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.sessionStates[secretKey][id]
	state.status, state.paymentIntentStatus = "complete", "requires_payment_method"
	a.setSessionState(secretKey, id, state)
}

// CheckoutSessionStatus answers where the Checkout Session id, under
// secretKey, stands: open, complete, or expired, and empty for one the account
// does not hold.
func (a *API) CheckoutSessionStatus(secretKey, id string) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.sessionStates[secretKey][id].status
}

func sessionObject(id string, state sessionState, params url.Values) map[string]any {
	object := map[string]any{
		"id":     id,
		"object": "checkout.session",
		"status": state.status,
	}
	if state.status == "open" {
		object["url"] = "https://checkout.stripe.com/c/pay/" + id
	}
	if state.subscriptionID != "" {
		object["subscription"] = state.subscriptionID
	}
	if state.paymentIntentStatus != "" {
		object["payment_status"] = "unpaid"
		object["payment_intent"] = expandable(expands(params, "payment_intent"), map[string]any{
			"id":     "pi_" + id,
			"object": "payment_intent",
			"status": state.paymentIntentStatus,
		})
	}
	return object
}

// getCheckoutSession answers a session of the requesting account. One another
// account made is missing, as Stripe answers it.
func (a *API) getCheckoutSession(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	id := r.PathValue("id")
	a.mu.Lock()
	state, ok := a.sessionStates[secretKey][id]
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "resource_missing", "No such checkout.session: '"+id+"'")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(sessionObject(id, state, r.URL.Query()))
}

// expireCheckoutSession expires an open session of the requesting account, and
// refuses one that is not open any more, as Stripe does. One another account
// made is missing.
func (a *API) expireCheckoutSession(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeError(w, http.StatusBadRequest, "", err.Error())
		return
	}
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	id := r.PathValue("id")
	a.mu.Lock()
	state, ok := a.sessionStates[secretKey][id]
	wasOpen := ok && state.status == "open"
	if wasOpen {
		state.status = "expired"
		a.setSessionState(secretKey, id, state)
	}
	a.mu.Unlock()
	switch {
	case !ok:
		writeError(w, http.StatusNotFound, "resource_missing", "No such checkout.session: '"+id+"'")
	case !wasOpen:
		writeError(w, http.StatusBadRequest, "", "Only Checkout Sessions with a status of `open` can be expired.")
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(sessionObject(id, state, r.PostForm))
	}
}

// intent answers the payment intent id under secretKey, making one that has
// been paid nothing when there is none. It needs a.mu held.
func (a *API) intent(secretKey, id string) *paymentIntent {
	intents, ok := a.intents[secretKey]
	if !ok {
		intents = map[string]*paymentIntent{}
		a.intents[secretKey] = intents
	}
	intent, ok := intents[id]
	if !ok {
		intent = &paymentIntent{}
		intents[id] = intent
	}
	return intent
}

// createRefund refunds part or all of what a payment intent has left. A
// request repeating an idempotency key answers the refund the key first
// created and refunds nothing more, or is refused when its parameters are not
// the ones the key was first used with. One on an intent refunded in full is
// refused as Stripe refuses it.
func (a *API) createRefund(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeError(w, http.StatusBadRequest, "", err.Error())
		return
	}
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	idempotencyKey := r.Header.Get("Idempotency-Key")
	intentID := r.PostForm.Get("payment_intent")

	a.mu.Lock()
	refund, replayed := a.idempotent[secretKey][idempotencyKey]
	if replayed && !sameForm(refund.Form, r.PostForm) {
		a.mu.Unlock()
		writeIdempotencyError(w)
		return
	}
	if !replayed {
		intent, ok := a.intents[secretKey][intentID]
		if !ok || intent.amount == 0 {
			a.mu.Unlock()
			writeError(w, http.StatusNotFound, "resource_missing", "No such payment_intent: '"+intentID+"'")
			return
		}
		amount := intent.amount - intent.refunded
		if raw := r.PostForm.Get("amount"); raw != "" {
			amount, _ = strconv.ParseInt(raw, 10, 64)
		}
		if intent.refunded >= intent.amount {
			a.mu.Unlock()
			writeError(w, http.StatusBadRequest, string(stripego.ErrorCodeChargeAlreadyRefunded), "Charge has already been refunded.")
			return
		}
		if amount <= 0 || intent.refunded+amount > intent.amount {
			a.mu.Unlock()
			writeError(w, http.StatusBadRequest, "amount_too_large", "Refund amount is greater than unrefunded amount on charge.")
			return
		}
		status := "succeeded"
		if intent.failNext {
			intent.failNext = false
			status = "failed"
		} else {
			intent.refunded += amount
		}
		refund = Refund{
			ID:              fmt.Sprintf("re_fake%04d", len(a.refunds)+1),
			SecretKey:       secretKey,
			PaymentIntentID: intentID,
			Amount:          amount,
			IdempotencyKey:  idempotencyKey,
			Status:          status,
			Metadata:        formMetadata(r.PostForm),
			Form:            r.PostForm,
		}
		a.refunds = append(a.refunds, refund)
		if idempotencyKey != "" {
			if a.idempotent[secretKey] == nil {
				a.idempotent[secretKey] = map[string]Refund{}
			}
			a.idempotent[secretKey][idempotencyKey] = refund
		}
	}
	currency := a.intents[secretKey][refund.PaymentIntentID].currency
	a.mu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(refundJSON(refund, currency))
}

func refundJSON(refund Refund, currency string) map[string]any {
	metadata := refund.Metadata
	if metadata == nil {
		metadata = map[string]string{}
	}
	return map[string]any{
		"id":             refund.ID,
		"object":         "refund",
		"amount":         refund.Amount,
		"currency":       currency,
		"payment_intent": refund.PaymentIntentID,
		"status":         refund.Status,
		"metadata":       metadata,
	}
}

// formMetadata reads the metadata[key] fields of a form.
func formMetadata(form url.Values) map[string]string {
	metadata := map[string]string{}
	for key, values := range form {
		if name, ok := strings.CutPrefix(key, "metadata["); ok && strings.HasSuffix(name, "]") && len(values) > 0 {
			metadata[strings.TrimSuffix(name, "]")] = values[0]
		}
	}
	return metadata
}

// listRefunds answers the refunds made on the payment intent the query names
// under the request's secret key, newest first, in one page.
func (a *API) listRefunds(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	intentID := r.URL.Query().Get("payment_intent")
	a.mu.Lock()
	data := []map[string]any{}
	for i := len(a.refunds) - 1; i >= 0; i-- {
		refund := a.refunds[i]
		if refund.SecretKey == secretKey && refund.PaymentIntentID == intentID {
			data = append(data, refundJSON(refund, a.intents[secretKey][intentID].currency))
		}
	}
	a.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object":   "list",
		"data":     data,
		"has_more": false,
		"url":      "/v1/refunds",
	})
}

// listBalanceTransactions answers the balance transaction of every intent
// under the request's secret key that SetCreated dated within the query's
// created[gte] and created[lt] and whose type is the query's, or of any type
// when it names none, newest first, in one page. The source of each is its
// charge. A revoked key is refused.
func (a *API) listBalanceTransactions(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	query := r.URL.Query()
	gte, _ := strconv.ParseInt(query.Get("created[gte]"), 10, 64)
	lt, err := strconv.ParseInt(query.Get("created[lt]"), 10, 64)
	if err != nil {
		lt = math.MaxInt64
	}
	type listed struct {
		id     string
		intent paymentIntent
	}
	var intents []listed
	wanted := query.Get("type")
	a.mu.Lock()
	for id, intent := range a.intents[secretKey] {
		if intent.created == 0 || intent.created < gte || intent.created >= lt {
			continue
		}
		if wanted == "" || wanted == string(intent.balanceTransactionType()) {
			intents = append(intents, listed{id: id, intent: *intent})
		}
	}
	a.mu.Unlock()
	slices.SortFunc(intents, func(x, y listed) int {
		if x.intent.created != y.intent.created {
			return cmp.Compare(y.intent.created, x.intent.created)
		}
		return strings.Compare(y.id, x.id)
	})
	data := make([]map[string]any, 0, len(intents))
	for _, l := range intents {
		data = append(data, map[string]any{
			"id":       "txn_" + l.id,
			"object":   "balance_transaction",
			"type":     l.intent.balanceTransactionType(),
			"amount":   l.intent.amount,
			"currency": l.intent.currency,
			"created":  l.intent.created,
			"source": expandable(expands(query, "data.source"), map[string]any{
				"id":              l.intent.chargeID(l.id),
				"object":          "charge",
				"amount":          l.intent.amount,
				"amount_refunded": l.intent.refunded,
				"currency":        l.intent.currency,
				"created":         l.intent.created,
				"livemode":        l.intent.livemode,
				"paid":            true,
				"payment_intent":  l.id,
				"refunded":        l.intent.refunded >= l.intent.amount,
				"status":          "succeeded",
			}),
		})
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object":   "list",
		"data":     data,
		"has_more": false,
		"url":      "/v1/balance_transactions",
	})
}

// getPaymentIntent answers a payment intent, whose charge carries what has
// been refunded on it.
func (a *API) getPaymentIntent(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	id := r.PathValue("id")
	a.mu.Lock()
	held, ok := a.intents[secretKey][id]
	var intent paymentIntent
	if ok {
		intent = *held
	}
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "resource_missing", "No such payment_intent: '"+id+"'")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":       id,
		"object":   "payment_intent",
		"amount":   intent.amount,
		"currency": intent.currency,
		"status":   "succeeded",
		"latest_charge": expandable(expands(r.URL.Query(), "latest_charge"), map[string]any{
			"id":              intent.chargeID(id),
			"object":          "charge",
			"amount":          intent.amount,
			"amount_refunded": intent.refunded,
			"currency":        intent.currency,
			"payment_intent":  id,
			"refunded":        intent.refunded >= intent.amount,
		}),
	})
}

// SetPrice puts price on the account of secretKey, replacing one of the same
// id.
func (a *API) SetPrice(secretKey string, price Price) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.prices[secretKey] == nil {
		a.prices[secretKey] = map[string]Price{}
	}
	a.prices[secretKey][price.ID] = price
}

// SetSubscription puts subscription on the account of secretKey, replacing
// one of the same id, as Stripe changes a subscription in place. The account
// holds the subscription's customer from then on.
func (a *API) SetSubscription(secretKey string, subscription Subscription) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.subscriptions[secretKey] == nil {
		a.subscriptions[secretKey] = map[string]Subscription{}
	}
	a.subscriptions[secretKey][subscription.ID] = subscription
}

// holdsCustomer reports whether the account of secretKey holds the customer
// id, which is one of its subscriptions'. It needs a.mu held.
func (a *API) holdsCustomer(secretKey, id string) bool {
	for _, subscription := range a.subscriptions[secretKey] {
		if subscription.CustomerID == id {
			return true
		}
	}
	return false
}

// Subscription answers the subscription id on the account of secretKey as the
// fake holds it now.
func (a *API) Subscription(secretKey, id string) (Subscription, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	subscription, ok := a.subscriptions[secretKey][id]
	return subscription, ok
}

// FailNextSubscriptionCancel makes the next cancellation of the subscription
// id, under secretKey, fail the way Stripe answers when it cannot take the
// request, and tell the client not to retry it, so the failure reaches the
// caller.
func (a *API) FailNextSubscriptionCancel(secretKey, id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.failCancel[secretKey] == nil {
		a.failCancel[secretKey] = map[string]bool{}
	}
	a.failCancel[secretKey][id] = true
}

// FailNextSubscriptionRead makes the next read of the subscription id, under
// secretKey, fail as [API.FailNextSubscriptionCancel] fails a cancellation.
func (a *API) FailNextSubscriptionRead(secretKey, id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.failRead[secretKey] == nil {
		a.failRead[secretKey] = map[string]bool{}
	}
	a.failRead[secretKey][id] = true
}

// RevokeSecretKey makes the fake refuse secretKey on its subscription routes,
// its balance transactions, and its refunds, as Stripe refuses a key that was
// rolled or revoked, and RestoreSecretKey takes it back.
func (a *API) RevokeSecretKey(secretKey string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.revoked[secretKey] = true
}

func (a *API) RestoreSecretKey(secretKey string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.revoked, secretKey)
}

// refuseRevoked answers 401 for a revoked key, as Stripe does, and reports
// whether it did.
func (a *API) refuseRevoked(w http.ResponseWriter, secretKey string) bool {
	a.mu.Lock()
	revoked := a.revoked[secretKey]
	a.mu.Unlock()
	if revoked {
		writeError(w, http.StatusUnauthorized, "", "Invalid API Key provided: "+secretKey)
	}
	return revoked
}

// SetInvoicePayment makes the invoice invoiceID on the account of secretKey
// one paid through the PaymentIntent paymentIntentID.
func (a *API) SetInvoicePayment(secretKey, invoiceID, paymentIntentID string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.invoicePayments[secretKey] == nil {
		a.invoicePayments[secretKey] = map[string]string{}
	}
	a.invoicePayments[secretKey][invoiceID] = paymentIntentID
}

// listInvoicePayments answers the paid payment of the invoice a request
// names, or of the payment intent it names instead, or none for one the fake
// was told of no payment of.
func (a *API) listInvoicePayments(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	invoiceID := r.URL.Query().Get("invoice")
	a.mu.Lock()
	paymentIntentID, ok := a.invoicePayments[secretKey][invoiceID]
	// A list by the payment rather than by the invoice finds the invoice
	// that payment paid.
	if paid := r.URL.Query().Get("payment[payment_intent]"); paid != "" && invoiceID == "" {
		for invoice, intent := range a.invoicePayments[secretKey] {
			if intent == paid {
				invoiceID, paymentIntentID, ok = invoice, intent, true
			}
		}
	}
	a.mu.Unlock()
	data := []any{}
	if ok && r.URL.Query().Get("status") == "paid" {
		data = append(data, map[string]any{
			"id":         "inpay_" + invoiceID,
			"object":     "invoice_payment",
			"invoice":    invoiceID,
			"is_default": true,
			"status":     "paid",
			"payment": map[string]any{
				"type":           "payment_intent",
				"payment_intent": paymentIntentID,
			},
		})
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object":   "list",
		"data":     data,
		"has_more": false,
		"url":      "/v1/invoice_payments",
	})
}

// listInvoices answers the open invoices of the subscription a request names,
// latest first as Stripe lists them. The fake holds no other invoice.
func (a *API) listInvoices(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	subscriptionID := r.URL.Query().Get("subscription")
	a.mu.Lock()
	subscription := a.subscriptions[secretKey][subscriptionID]
	a.mu.Unlock()
	data := []any{}
	if r.URL.Query().Get("status") == "open" {
		created := slices.Clone(subscription.OpenInvoices)
		slices.Sort(created)
		slices.Reverse(created)
		for i, at := range created {
			data = append(data, map[string]any{
				"id":      fmt.Sprintf("in_%s_%d", subscriptionID, i),
				"object":  "invoice",
				"created": at,
				"status":  "open",
			})
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object":   "list",
		"data":     data,
		"has_more": false,
		"url":      "/v1/invoices",
	})
}

// SubscriptionCancellations answers every subscription the fake canceled.
func (a *API) SubscriptionCancellations() []SubscriptionCancellation {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]SubscriptionCancellation(nil), a.cancellations...)
}

// BillingPortalSessions answers every billing portal session the fake opened.
func (a *API) BillingPortalSessions() []BillingPortalSession {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]BillingPortalSession(nil), a.portals...)
}

func (a *API) getPrice(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	id := r.PathValue("id")
	a.mu.Lock()
	price, ok := a.prices[secretKey][id]
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "resource_missing", "No such price: '"+id+"'")
		return
	}
	answer := map[string]any{
		"id":             price.ID,
		"object":         "price",
		"active":         price.Active,
		"billing_scheme": "per_unit",
		"currency":       strings.ToLower(price.Currency),
		"type":           price.Type,
		"unit_amount":    price.Amount,
	}
	if price.Type == "recurring" {
		answer["recurring"] = map[string]any{
			"interval":       price.Interval,
			"interval_count": price.IntervalCount,
			"usage_type":     "licensed",
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(answer)
}

func (a *API) getSubscription(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	id := r.PathValue("id")
	a.mu.Lock()
	subscription, ok := a.subscriptions[secretKey][id]
	fail := a.failRead[secretKey][id]
	delete(a.failRead[secretKey], id)
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "resource_missing", "No such subscription: '"+id+"'")
		return
	}
	if fail {
		w.Header().Set("Stripe-Should-Retry", "false")
		writeErrorOfType(w, http.StatusInternalServerError, "api_error", "", "The fake was told to fail this read.")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(SubscriptionObject(subscription))
}

// cancelSubscription cancels a subscription at once, as Stripe does when no
// period end is asked for. Stripe refuses to cancel one that has already ended.
func (a *API) cancelSubscription(w http.ResponseWriter, r *http.Request) {
	secretKey := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if a.refuseRevoked(w, secretKey) {
		return
	}
	id := r.PathValue("id")
	a.mu.Lock()
	subscription, ok := a.subscriptions[secretKey][id]
	fail := a.failCancel[secretKey][id]
	delete(a.failCancel[secretKey], id)
	ended := subscription.Status == "canceled" || subscription.Status == "incomplete_expired"
	if ok && !fail && !ended {
		subscription.Status = "canceled"
		subscription.CancelAtPeriodEnd = false
		subscription.EndedAt = time.Now().Unix()
		a.subscriptions[secretKey][id] = subscription
		a.cancellations = append(a.cancellations, SubscriptionCancellation{SecretKey: secretKey, SubscriptionID: id})
	}
	a.mu.Unlock()
	switch {
	case !ok:
		writeError(w, http.StatusNotFound, "resource_missing", "No such subscription: '"+id+"'")
	case fail:
		w.Header().Set("Stripe-Should-Retry", "false")
		writeErrorOfType(w, http.StatusInternalServerError, "api_error", "", "The fake was told to fail this cancellation.")
	case ended:
		writeError(w, http.StatusBadRequest, "", "A canceled subscription can only update its cancellation_details and metadata.")
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(SubscriptionObject(subscription))
	}
}

// SubscriptionObject is subscription in the shape Stripe answers it and puts
// in a customer.subscription event.
func SubscriptionObject(subscription Subscription) map[string]any {
	var endedAt any
	if subscription.EndedAt > 0 {
		endedAt = subscription.EndedAt
	}
	return map[string]any{
		"id":                   subscription.ID,
		"object":               "subscription",
		"cancel_at_period_end": subscription.CancelAtPeriodEnd,
		"customer":             subscription.CustomerID,
		"ended_at":             endedAt,
		"livemode":             !subscription.Test,
		"metadata":             subscription.Metadata,
		"status":               subscription.Status,
		"items": map[string]any{
			"object": "list",
			"data": []any{map[string]any{
				"id":                 "si_" + subscription.ID,
				"object":             "subscription_item",
				"current_period_end": subscription.CurrentPeriodEnd,
				"price":              map[string]any{"id": subscription.PriceID, "object": "price"},
				"quantity":           1,
			}},
		},
	}
}

func (a *API) createBillingPortalSession(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeError(w, http.StatusBadRequest, "", err.Error())
		return
	}
	a.mu.Lock()
	a.portals = append(a.portals, BillingPortalSession{
		SecretKey: strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "),
		Form:      r.PostForm,
	})
	id := fmt.Sprintf("bps_fake%04d", len(a.portals))
	a.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":     id,
		"object": "billing_portal.session",
		"url":    "https://billing.stripe.com/p/session/" + id,
	})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeErrorOfType(w, status, "invalid_request_error", code, message)
}

// writeErrorOfParam answers an invalid request that Stripe blames on the
// parameter param.
func writeErrorOfParam(w http.ResponseWriter, status int, code, param, message string) {
	writeErrorObject(w, status, map[string]any{
		"type":    "invalid_request_error",
		"code":    code,
		"param":   param,
		"message": message,
	})
}

func writeErrorOfType(w http.ResponseWriter, status int, errorType, code, message string) {
	writeErrorObject(w, status, map[string]any{
		"type":    errorType,
		"code":    code,
		"message": message,
	})
}

func writeErrorObject(w http.ResponseWriter, status int, object map[string]any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": object})
}

// Fixture is Stripe's contract fixture, over a fake of its API.
type Fixture struct {
	API *API
}

var (
	_ paymentprovidertest.SubscriptionFixture    = (*Fixture)(nil)
	_ paymentprovidertest.FailingRefundFixture   = (*Fixture)(nil)
	_ paymentprovidertest.ForeignCheckoutFixture = (*Fixture)(nil)
)

// NewFixture answers a fixture whose fake API serves until t ends.
func NewFixture(t testing.TB) *Fixture {
	api := NewAPI(t)
	api.RevokeSecretKey(refusedSecretKey)
	return &Fixture{API: api}
}

// refusedSecretKey is the key of the fixture's RefusedCredentials, which its
// fake refuses as revoked.
const refusedSecretKey = "sk_test_51ContractFixtureRevoked"

func (f *Fixture) Provider() paymentprovider.Provider {
	return stripe.New(stripe.WithAPIURL(f.API.URL()))
}

func (*Fixture) Credentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		stripe.FieldSecretKey:     "sk_test_51ContractFixtureAAAA",
		stripe.FieldWebhookSecret: "whsec_ContractFixtureAAAA",
	}
}

func (*Fixture) RefusedCredentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		stripe.FieldSecretKey:     refusedSecretKey,
		stripe.FieldWebhookSecret: "whsec_ContractFixtureAAAA",
	}
}

func (*Fixture) OtherCredentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		stripe.FieldSecretKey:     "sk_test_51ContractFixtureBBBB",
		stripe.FieldWebhookSecret: "whsec_ContractFixtureBBBB",
	}
}

func (f *Fixture) CheckoutCompleted(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout) ([]byte, http.Header) {
	t.Helper()
	if checkout.PaymentID != "" {
		f.API.SetPaymentIntent(credentials[stripe.FieldSecretKey], checkout.PaymentID, int64(checkout.Purchase.Price), checkout.Purchase.Currency)
	}
	return recorded(t, credentials, "checkout.session.completed.json", map[string]any{
		"id":              checkout.CheckoutID,
		"amount_subtotal": checkout.Purchase.Price,
		"amount_total":    checkout.Purchase.Price,
		"currency":        strings.ToLower(checkout.Purchase.Currency),
		"livemode":        !checkout.Test,
		"payment_intent":  checkout.PaymentID,
		"metadata":        PurchaseMetadata(checkout.Purchase),
	})
}

// ForeignCheckoutCompleted answers the notification of checkout paid through
// a Payment Link of the tenant's own, which carries none of the metadata this
// integration starts a session with.
func (*Fixture) ForeignCheckoutCompleted(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout) ([]byte, http.Header) {
	t.Helper()
	return recorded(t, credentials, "checkout.session.completed.json", map[string]any{
		"id":              checkout.CheckoutID,
		"amount_subtotal": checkout.Purchase.Price,
		"amount_total":    checkout.Purchase.Price,
		"currency":        strings.ToLower(checkout.Purchase.Currency),
		"livemode":        !checkout.Test,
		"payment_intent":  checkout.PaymentID,
		"payment_link":    "plink_foreign",
		"metadata":        map[string]string{"order": "foreign"},
	})
}

func (f *Fixture) PaymentTaken(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout, at time.Time) {
	t.Helper()
	secretKey := credentials[stripe.FieldSecretKey]
	f.API.SetPaymentIntent(secretKey, checkout.PaymentID, int64(checkout.Purchase.Price), checkout.Purchase.Currency)
	f.API.SetCreated(secretKey, checkout.PaymentID, at, !checkout.Test)
}

func (f *Fixture) Refunded(t testing.TB, credentials paymentprovider.Credentials, refund paymentprovidertest.Refund) ([]byte, http.Header) {
	t.Helper()
	f.API.SetRefunded(credentials[stripe.FieldSecretKey], refund.PaymentID, refund.AmountRefunded)
	f.API.setCurrency(credentials[stripe.FieldSecretKey], refund.PaymentID, refund.Currency)
	return recorded(t, credentials, "charge.refunded.json", map[string]any{
		"amount_refunded": refund.AmountRefunded,
		"currency":        strings.ToLower(refund.Currency),
		"payment_intent":  refund.PaymentID,
	})
}

func (f *Fixture) RefundedTotal(_ testing.TB, credentials paymentprovider.Credentials, paymentID string) int64 {
	return f.API.RefundedTotal(credentials[stripe.FieldSecretKey], paymentID)
}

func (f *Fixture) FailNextRefund(_ testing.TB, credentials paymentprovider.Credentials, paymentID string) {
	f.API.FailNextRefund(credentials[stripe.FieldSecretKey], paymentID)
}

func (f *Fixture) ForgetIdempotencyKeys(_ testing.TB, credentials paymentprovider.Credentials) {
	f.API.ForgetIdempotencyKeys(credentials[stripe.FieldSecretKey])
}

func (f *Fixture) RefundFailed(t testing.TB, credentials paymentprovider.Credentials, refund paymentprovidertest.Refund) ([]byte, http.Header) {
	t.Helper()
	f.API.SetRefunded(credentials[stripe.FieldSecretKey], refund.PaymentID, refund.AmountRefunded)
	f.API.setCurrency(credentials[stripe.FieldSecretKey], refund.PaymentID, refund.Currency)
	f.API.SetLatestRefundStatus(credentials[stripe.FieldSecretKey], refund.PaymentID, stripego.RefundStatusFailed)
	metadata := map[string]any{}
	if refund.Key != "" {
		metadata[paymentprovider.MetadataRefundKey] = refund.Key
	}
	return recorded(t, credentials, "refund.failed.json", map[string]any{
		"currency":       strings.ToLower(refund.Currency),
		"metadata":       metadata,
		"payment_intent": refund.PaymentID,
	})
}

// Disputed answers Stripe's notification that the charge of paymentID is
// disputed. It is not part of the contract, which no provider but Stripe
// reports a dispute through yet.
func (*Fixture) Disputed(t testing.TB, credentials paymentprovider.Credentials, paymentID string) ([]byte, http.Header) {
	t.Helper()
	return recorded(t, credentials, "charge.dispute.created.json", map[string]any{
		"payment_intent": paymentID,
	})
}

// DisputeClosed answers Stripe's notification that the dispute of the charge
// of paymentID closed with status, such as "lost" or "won". It is not part of
// the contract either.
func (*Fixture) DisputeClosed(t testing.TB, credentials paymentprovider.Credentials, paymentID string, status stripego.DisputeStatus) ([]byte, http.Header) {
	t.Helper()
	return recorded(t, credentials, "charge.dispute.closed.json", map[string]any{
		"payment_intent": paymentID,
		"status":         status,
	})
}

// CheckoutExpired answers Stripe's notification that the Checkout Session of
// checkout expired unpaid. It is not part of the contract either.
func (*Fixture) CheckoutExpired(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout) ([]byte, http.Header) {
	t.Helper()
	return recorded(t, credentials, "checkout.session.expired.json", map[string]any{
		"id":              checkout.CheckoutID,
		"amount_subtotal": checkout.Purchase.Price,
		"amount_total":    checkout.Purchase.Price,
		"currency":        strings.ToLower(checkout.Purchase.Currency),
		"livemode":        !checkout.Test,
		"metadata":        PurchaseMetadata(checkout.Purchase),
	})
}

// SubscriptionMetadata is the metadata a subscription checkout of planID at
// priceID, and the subscription it starts, carry.
func SubscriptionMetadata(tenantID, readerID, planID uuid.UUID, priceID string) map[string]string {
	return map[string]string{
		paymentprovider.MetadataTenantID: tenantID.String(),
		paymentprovider.MetadataUserID:   readerID.String(),
		stripe.MetadataPlanID:            planID.String(),
		stripe.MetadataPriceID:           priceID,
	}
}

// SubscriptionCheckoutCompleted answers Stripe's notification that the
// subscription checkout checkoutID completed, starting subscription, and puts
// subscription on the account of the credentials and marks the checkout
// complete, as paying it does. It is not part of the contract, which no provider but Stripe sells a
// subscription through.
func (f *Fixture) SubscriptionCheckoutCompleted(t testing.TB, credentials paymentprovider.Credentials, checkoutID string, subscription Subscription) ([]byte, http.Header) {
	t.Helper()
	f.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)
	f.API.CompleteCheckoutSession(credentials[stripe.FieldSecretKey], checkoutID, subscription.ID)
	return recorded(t, credentials, "checkout.session.completed.subscription.json", map[string]any{
		"id":           checkoutID,
		"customer":     subscription.CustomerID,
		"metadata":     subscription.Metadata,
		"subscription": subscription.ID,
	})
}

// SubscriptionUpdated answers Stripe's notification that subscription
// changed, and puts it on the account of the credentials as it now stands.
func (f *Fixture) SubscriptionUpdated(t testing.TB, credentials paymentprovider.Credentials, subscription Subscription) ([]byte, http.Header) {
	t.Helper()
	f.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)
	return recorded(t, credentials, "customer.subscription.updated.json", SubscriptionObject(subscription))
}

// SubscriptionDeleted answers Stripe's notification that subscription ended,
// and puts it on the account of the credentials as canceled, ended now unless
// subscription says when.
func (f *Fixture) SubscriptionDeleted(t testing.TB, credentials paymentprovider.Credentials, subscription Subscription) ([]byte, http.Header) {
	t.Helper()
	subscription.Status = string(stripego.SubscriptionStatusCanceled)
	if subscription.EndedAt == 0 {
		subscription.EndedAt = time.Now().Unix()
	}
	f.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)
	return recorded(t, credentials, "customer.subscription.deleted.json", SubscriptionObject(subscription))
}

// FailedInvoice is one attempt to collect a renewal invoice that did not go
// through, as [Fixture.InvoicePaymentFailed] delivers it. Each field left
// empty keeps what the recorded notification carries, but for NextAttempt,
// whose zero is a notification that names no next attempt, and Test, whose
// zero is a live-mode invoice.
type FailedInvoice struct {
	// EventID is the id of the notification, which is one attempt.
	EventID     string
	InvoiceID   string
	Amount      int64
	Currency    string
	NextAttempt time.Time
	Test        bool
}

// InvoicePaymentFailed answers Stripe's notification that an attempt at a
// renewal invoice of subscription did not go through, and puts subscription on
// the account of the credentials as it now stands, past due as Stripe leaves
// it.
func (f *Fixture) InvoicePaymentFailed(t testing.TB, credentials paymentprovider.Credentials, subscription Subscription, invoice FailedInvoice) ([]byte, http.Header) {
	t.Helper()
	f.API.SetSubscription(credentials[stripe.FieldSecretKey], subscription)
	fields := map[string]any{
		"customer": subscription.CustomerID,
		"livemode": !invoice.Test,
		"parent": map[string]any{
			"type": "subscription_details",
			"subscription_details": map[string]any{
				"metadata":     subscription.Metadata,
				"subscription": subscription.ID,
			},
		},
		"next_payment_attempt": nil,
	}
	if invoice.InvoiceID != "" {
		fields["id"] = invoice.InvoiceID
	}
	if invoice.Amount > 0 {
		fields["amount_due"] = invoice.Amount
		fields["amount_remaining"] = invoice.Amount
	}
	if invoice.Currency != "" {
		fields["currency"] = strings.ToLower(invoice.Currency)
	}
	if !invoice.NextAttempt.IsZero() {
		fields["next_payment_attempt"] = invoice.NextAttempt.Unix()
	}
	return recordedEvent(t, credentials, "invoice.payment_failed.json", invoice.EventID, fields)
}

// SubscriptionPaid answers Stripe's notification that an invoice of a plan's
// subscription was paid, and makes the fake report the invoice as paid through
// payment.PaymentID, or through nothing when that is empty, as an invoice
// marked paid outside Stripe is.
func (f *Fixture) SubscriptionPaid(t testing.TB, credentials paymentprovider.Credentials, payment paymentprovidertest.SubscriptionPayment) ([]byte, http.Header) {
	t.Helper()
	if payment.PaymentID != "" {
		f.API.SetInvoicePayment(credentials[stripe.FieldSecretKey], payment.InvoiceID, payment.PaymentID)
		f.API.SetPaymentIntent(credentials[stripe.FieldSecretKey], payment.PaymentID, payment.Amount, payment.Currency)
	}
	billingReason := stripego.InvoiceBillingReasonSubscriptionCycle
	if payment.Started {
		billingReason = stripego.InvoiceBillingReasonSubscriptionCreate
	}
	return recorded(t, credentials, "invoice.paid.json", map[string]any{
		"id":             payment.InvoiceID,
		"billing_reason": billingReason,
		"amount_due":     payment.Amount,
		"amount_paid":    payment.Amount,
		"currency":       strings.ToLower(payment.Currency),
		"livemode":       !payment.Test,
		"lines": map[string]any{
			"object": "list",
			"data": []any{map[string]any{
				"id":       "il_" + payment.InvoiceID,
				"object":   "line_item",
				"amount":   payment.Amount,
				"currency": strings.ToLower(payment.Currency),
				"parent": map[string]any{
					"type": "subscription_item_details",
					"subscription_item_details": map[string]any{
						"subscription":      payment.SubscriptionID,
						"subscription_item": "si_" + payment.SubscriptionID,
					},
				},
				"period": map[string]any{
					"start": payment.PeriodStart.Unix(),
					"end":   payment.PeriodEnd.Unix(),
				},
				"quantity": 1,
			}},
			"has_more": false,
		},
		"parent": map[string]any{
			"type": "subscription_details",
			"subscription_details": map[string]any{
				"metadata":     SubscriptionMetadata(payment.TenantID, payment.ReaderID, payment.PlanID, "price_"+payment.SubscriptionID),
				"subscription": payment.SubscriptionID,
			},
		},
		"status_transitions": map[string]any{
			"finalized_at": payment.PeriodStart.Unix(),
			"paid_at":      payment.PeriodStart.Unix() + 55,
		},
	})
}

func (*Fixture) Unrelated(t testing.TB, credentials paymentprovider.Credentials) ([]byte, http.Header) {
	t.Helper()
	return recorded(t, credentials, "payment_intent.created.json", nil)
}

// recorded answers the event under testdata/name with fields replaced on its
// object, signed with the credentials' webhook secret.
func recorded(t testing.TB, credentials paymentprovider.Credentials, name string, fields map[string]any) ([]byte, http.Header) {
	t.Helper()
	return recordedEvent(t, credentials, name, "", fields)
}

// recordedEvent is [recorded] delivered as the notification eventID, or under
// the recorded notification's own id when that is empty.
func recordedEvent(t testing.TB, credentials paymentprovider.Credentials, name, eventID string, fields map[string]any) ([]byte, http.Header) {
	t.Helper()
	raw, err := events.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	var event map[string]any
	if err := json.Unmarshal(raw, &event); err != nil {
		t.Fatalf("decode %s: %v", name, err)
	}
	data, _ := event["data"].(map[string]any)
	object, _ := data["object"].(map[string]any)
	if object == nil {
		t.Fatalf("%s has no data.object", name)
	}
	maps.Copy(object, fields)
	// An event is delivered in the mode of the object it is about.
	if livemode, ok := fields["livemode"]; ok {
		event["livemode"] = livemode
	}
	if eventID != "" {
		event["id"] = eventID
	}
	// The recordings carry no API version, so they are delivered as of the
	// one stripe-go pins.
	event["api_version"] = stripego.APIVersion
	payload, err := json.Marshal(event)
	if err != nil {
		t.Fatalf("encode %s: %v", name, err)
	}
	return sign(payload, credentials[stripe.FieldWebhookSecret])
}
