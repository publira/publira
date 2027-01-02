// Package payjptest delivers PAY.JP notifications for tests and fakes the
// endpoints of PAY.JP's API v2 the provider calls: the contract fixture over
// the events under testdata, [API] for a test that drives the fake directly,
// and [Event] for a test that needs a notification of its own shape.
package payjptest

import (
	"embed"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest"
)

//go:embed testdata/*.json
var events embed.FS

// timestamp is the instant every object the fake answers was made at.
const timestamp = "2026-01-02T03:04:05Z"

// API is a fake of the PAY.JP API endpoints the provider calls. Each secret
// key sees only the objects made under it, as each PAY.JP account does.
type API struct {
	server *httptest.Server

	mu       sync.Mutex
	flows    map[string]map[string]*paymentFlow
	sessions []CheckoutSession
	// checkouts are the Checkout Sessions each secret key can read back, by
	// id.
	checkouts map[string]map[string]*checkoutSession
	refunds   int
	// idempotent holds the refund each idempotency key created, by secret key.
	idempotent map[string]map[string]refund
	// revoked are the secret keys the fake refuses, as PAY.JP refuses a key
	// that was rolled or revoked.
	revoked map[string]bool
}

type paymentFlow struct {
	status         string
	amountReceived int
	livemode       bool
	// createdAt is when the flow was taken, and zero for a flow the fake
	// lists among none, as every flow is until SetCreated says otherwise.
	createdAt time.Time
	refunds   []refund
	// failNext makes the next refund created on the flow a failed one.
	failNext bool
}

// checkoutSession is a Checkout Session as the fake answers it.
type checkoutSession struct {
	status   string
	livemode bool
	metadata map[string]any
	// paymentFlowID is the flow that paid for the session, and empty until
	// it is paid.
	paymentFlowID string
}

type refund struct {
	id     string
	amount int
	status string
	// created is when the fake made the refund.
	created time.Time
	// metadata is the metadata the refund was created with.
	metadata map[string]any
}

// metadataJSON answers the refund's metadata as the API carries it.
func (r refund) metadataJSON() map[string]any {
	if r.metadata == nil {
		return map[string]any{}
	}
	return r.metadata
}

// CheckoutSession is one request the fake received to create a Checkout
// Session.
type CheckoutSession struct {
	SecretKey      string
	IdempotencyKey string
	Body           map[string]any
}

// NewAPI answers a fake that serves until t ends.
func NewAPI(t testing.TB) *API {
	t.Helper()
	api := &API{flows: map[string]map[string]*paymentFlow{}, checkouts: map[string]map[string]*checkoutSession{}, idempotent: map[string]map[string]refund{}, revoked: map[string]bool{}}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v2/checkout/sessions", api.createCheckoutSession)
	mux.HandleFunc("GET /v2/checkout/sessions/{id}", api.getCheckoutSession)
	mux.HandleFunc("GET /v2/payment_flows", api.listPaymentFlows)
	mux.HandleFunc("GET /v2/payment_flows/{id}", api.getPaymentFlow)
	mux.HandleFunc("GET /v2/payment_refunds", api.listAllRefunds)
	mux.HandleFunc("GET /v2/payment_flows/{id}/refunds", api.listRefunds)
	mux.HandleFunc("POST /v2/payment_refunds", api.createRefund)
	mux.HandleFunc("GET /v2/payment_refunds/{id}", api.getRefund)
	api.server = httptest.NewServer(api.refuseRevoked(mux))
	t.Cleanup(api.server.Close)
	return api
}

// RevokeSecretKey makes the fake refuse secretKey on every route.
func (a *API) RevokeSecretKey(secretKey string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.revoked[secretKey] = true
}

// refuseRevoked answers 401 to a request under a revoked key, as PAY.JP does,
// and hands every other request to next.
func (a *API) refuseRevoked(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		revoked := a.revoked[secretKey(r)]
		a.mu.Unlock()
		if revoked {
			writeError(w, http.StatusUnauthorized, "Invalid API key")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// URL is the origin a provider is pointed at with [payjp.WithBaseURL].
func (a *API) URL() string {
	return a.server.URL
}

// SetPaymentFlow makes the payment flow id, under secretKey, one of status
// that has received amountReceived yen. Refunds already made on it stay.
func (a *API) SetPaymentFlow(secretKey, id, status string, amountReceived int) {
	a.mu.Lock()
	defer a.mu.Unlock()
	flow := a.flow(secretKey, id)
	flow.status = status
	flow.amountReceived = amountReceived
}

// CompleteCheckoutSession makes the Checkout Session id, under secretKey, one
// carrying metadata that the payment flow paymentFlowID paid for. The session
// is in live mode when livemode says so.
func (a *API) CompleteCheckoutSession(secretKey, id, paymentFlowID string, metadata map[string]any, livemode bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	session := a.checkout(secretKey, id)
	session.status = "complete"
	session.paymentFlowID = paymentFlowID
	session.metadata = metadata
	session.livemode = livemode
}

// SetLivemode makes the payment flow id, under secretKey, one made in live
// mode, or in test mode as every flow is until this says otherwise.
func (a *API) SetLivemode(secretKey, id string, livemode bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.flow(secretKey, id).livemode = livemode
}

// SetCreated makes the payment flow id, under secretKey, one taken at at,
// which the list of payment flows answers among the account's flows.
func (a *API) SetCreated(secretKey, id string, at time.Time) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.flow(secretKey, id).createdAt = at.UTC()
}

// AddRefund makes a refund of amount yen, in status, on the payment flow id
// under secretKey, and answers its id.
func (a *API) AddRefund(secretKey, id string, amount int, status string) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.refunds++
	refundID := fmt.Sprintf("re_fake%04d", a.refunds)
	flow := a.flow(secretKey, id)
	flow.refunds = append(flow.refunds, refund{id: refundID, amount: amount, status: status, created: time.Now().UTC()})
	return refundID
}

// ForgetIdempotencyKeys makes the fake forget the refund each idempotency key
// under secretKey created, as PAY.JP forgets a key after a while.
func (a *API) ForgetIdempotencyKeys(secretKey string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.idempotent, secretKey)
}

// FailNextRefund makes the next refund created on the payment flow id under
// secretKey one PAY.JP answers as failed, which refunds nothing.
func (a *API) FailNextRefund(secretKey, id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.flow(secretKey, id).failNext = true
}

// FailRefund makes the latest refund of the payment flow id under secretKey
// that went through a failed one, as a refund PAY.JP could not complete
// becomes, and answers its id.
func (a *API) FailRefund(secretKey, id string) (string, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	refunds := a.flow(secretKey, id).refunds
	for i := len(refunds) - 1; i >= 0; i-- {
		if refunds[i].status == "succeeded" {
			refunds[i].status = "failed"
			return refunds[i].id, true
		}
	}
	return "", false
}

// RefundedTotal answers the yen refunded so far on the payment flow id under
// secretKey.
func (a *API) RefundedTotal(secretKey, id string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	total := 0
	for _, refund := range a.flow(secretKey, id).refunds {
		if refund.status == "succeeded" {
			total += refund.amount
		}
	}
	return total
}

// CheckoutSessions answers every Checkout Session creation the fake received.
func (a *API) CheckoutSessions() []CheckoutSession {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]CheckoutSession(nil), a.sessions...)
}

// flow answers the payment flow id under secretKey, making a new one that
// has succeeded without a payment when there is none. It needs a.mu held.
func (a *API) flow(secretKey, id string) *paymentFlow {
	flows, ok := a.flows[secretKey]
	if !ok {
		flows = map[string]*paymentFlow{}
		a.flows[secretKey] = flows
	}
	flow, ok := flows[id]
	if !ok {
		flow = &paymentFlow{status: "succeeded"}
		flows[id] = flow
	}
	return flow
}

// checkout answers the Checkout Session id under secretKey, making a new open
// one when there is none. It needs a.mu held.
func (a *API) checkout(secretKey, id string) *checkoutSession {
	checkouts, ok := a.checkouts[secretKey]
	if !ok {
		checkouts = map[string]*checkoutSession{}
		a.checkouts[secretKey] = checkouts
	}
	session, ok := checkouts[id]
	if !ok {
		session = &checkoutSession{status: "open"}
		checkouts[id] = session
	}
	return session
}

func secretKey(r *http.Request) string {
	return strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
}

func (a *API) createCheckoutSession(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	a.mu.Lock()
	a.sessions = append(a.sessions, CheckoutSession{
		SecretKey:      secretKey(r),
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Body:           body,
	})
	id := fmt.Sprintf("cs_fake%04d", len(a.sessions))
	metadata, _ := body["metadata"].(map[string]any)
	a.checkout(secretKey(r), id).metadata = metadata
	a.mu.Unlock()
	writeJSON(w, map[string]any{
		"object":      "checkout.session",
		"id":          id,
		"url":         "https://checkout.pay.jp/c/" + id,
		"mode":        body["mode"],
		"status":      "open",
		"ui_mode":     "hosted",
		"submit_type": "auto",
		"currency":    "jpy",
		"locale":      "auto",
		"livemode":    false,
		"metadata":    body["metadata"],
		"created_at":  timestamp,
		"updated_at":  timestamp,
	})
}

// getCheckoutSession answers a Checkout Session the request's secret key can
// read.
func (a *API) getCheckoutSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a.mu.Lock()
	found, ok := a.checkouts[secretKey(r)][id]
	var session checkoutSession
	if ok {
		session = *found
	}
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "No such checkout session: "+id)
		return
	}
	var paymentFlowID any
	if session.paymentFlowID != "" {
		paymentFlowID = session.paymentFlowID
	}
	metadata := session.metadata
	if metadata == nil {
		metadata = map[string]any{}
	}
	writeJSON(w, map[string]any{
		"object":           "checkout.session",
		"id":               id,
		"mode":             "payment",
		"status":           session.status,
		"ui_mode":          "hosted",
		"submit_type":      "auto",
		"currency":         "jpy",
		"locale":           "auto",
		"livemode":         session.livemode,
		"metadata":         metadata,
		"payment_flow_id":  paymentFlowID,
		"redirect_options": map[string]any{},
		"created_at":       timestamp,
		"updated_at":       timestamp,
	})
}

func (a *API) getPaymentFlow(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a.mu.Lock()
	flow, ok := a.flows[secretKey(r)][id]
	var status string
	var amountReceived int
	var livemode bool
	if ok {
		status, amountReceived, livemode = flow.status, flow.amountReceived, flow.livemode
	}
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "No such payment flow: "+id)
		return
	}
	writeJSON(w, map[string]any{
		"object":               "payment_flow",
		"id":                   id,
		"amount":               amountReceived,
		"amount_received":      amountReceived,
		"capture_method":       "automatic",
		"client_secret":        id + "_secret_fake",
		"currency":             "jpy",
		"livemode":             livemode,
		"metadata":             map[string]any{},
		"payment_method_types": []string{"card"},
		"status":               status,
		"created_at":           timestamp,
		"updated_at":           timestamp,
	})
}

func (a *API) listRefunds(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit <= 0 {
		limit = 10
	}
	startingAfter := r.URL.Query().Get("starting_after")
	a.mu.Lock()
	flow, ok := a.flows[secretKey(r)][id]
	var refunds []refund
	if ok {
		refunds = append(refunds, flow.refunds...)
	}
	a.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "No such payment flow: "+id)
		return
	}
	if startingAfter != "" {
		for i, refund := range refunds {
			if refund.id == startingAfter {
				refunds = refunds[i+1:]
				break
			}
		}
	}
	hasMore := len(refunds) > limit
	if hasMore {
		refunds = refunds[:limit]
	}
	data := make([]map[string]any, 0, len(refunds))
	for _, refund := range refunds {
		data = append(data, map[string]any{
			"object":          "refund",
			"id":              refund.id,
			"amount":          refund.amount,
			"payment_flow_id": id,
			"reason":          "requested_by_customer",
			"status":          refund.status,
			"livemode":        false,
			"metadata":        refund.metadataJSON(),
			"created_at":      refund.created.Format(time.RFC3339Nano),
			"updated_at":      refund.created.Format(time.RFC3339Nano),
		})
	}
	writeJSON(w, map[string]any{
		"object":   "list",
		"data":     data,
		"has_more": hasMore,
		"url":      "/v2/payment_flows/" + id + "/refunds",
	})
}

// listPaymentFlows answers the flows under the request's secret key that
// SetCreated dated, newest first, in pages of the limit the query names.
func (a *API) listPaymentFlows(w http.ResponseWriter, r *http.Request) {
	type listed struct {
		id   string
		flow paymentFlow
	}
	a.mu.Lock()
	var flows []listed
	for id, flow := range a.flows[secretKey(r)] {
		if !flow.createdAt.IsZero() {
			flows = append(flows, listed{id: id, flow: *flow})
		}
	}
	a.mu.Unlock()
	slices.SortFunc(flows, func(x, y listed) int {
		if c := y.flow.createdAt.Compare(x.flow.createdAt); c != 0 {
			return c
		}
		return strings.Compare(y.id, x.id)
	})
	page, hasMore := pageAfter(flows, r, func(f listed) string { return f.id })
	data := make([]map[string]any, 0, len(page))
	for _, f := range page {
		created := f.flow.createdAt.Format(time.RFC3339)
		data = append(data, map[string]any{
			"object":               "payment_flow",
			"id":                   f.id,
			"amount":               f.flow.amountReceived,
			"amount_received":      f.flow.amountReceived,
			"capture_method":       "automatic",
			"client_secret":        f.id + "_secret_fake",
			"currency":             "jpy",
			"livemode":             f.flow.livemode,
			"metadata":             map[string]any{},
			"payment_method_types": []string{"card"},
			"status":               f.flow.status,
			"created_at":           created,
			"updated_at":           created,
		})
	}
	writeJSON(w, map[string]any{"object": "list", "data": data, "has_more": hasMore, "url": "/v2/payment_flows"})
}

// listAllRefunds answers every refund under the request's secret key, newest
// first, in pages of the limit the query names.
func (a *API) listAllRefunds(w http.ResponseWriter, r *http.Request) {
	type listed struct {
		flowID string
		refund refund
	}
	a.mu.Lock()
	var refunds []listed
	for flowID, flow := range a.flows[secretKey(r)] {
		for _, refund := range flow.refunds {
			refunds = append(refunds, listed{flowID: flowID, refund: refund})
		}
	}
	a.mu.Unlock()
	slices.SortFunc(refunds, func(x, y listed) int {
		if c := y.refund.created.Compare(x.refund.created); c != 0 {
			return c
		}
		return strings.Compare(y.refund.id, x.refund.id)
	})
	page, hasMore := pageAfter(refunds, r, func(l listed) string { return l.refund.id })
	data := make([]map[string]any, 0, len(page))
	for _, l := range page {
		created := l.refund.created.Format(time.RFC3339Nano)
		data = append(data, map[string]any{
			"object":          "refund",
			"id":              l.refund.id,
			"amount":          l.refund.amount,
			"payment_flow_id": l.flowID,
			"reason":          "requested_by_customer",
			"status":          l.refund.status,
			"livemode":        false,
			"metadata":        l.refund.metadataJSON(),
			"created_at":      created,
			"updated_at":      created,
		})
	}
	writeJSON(w, map[string]any{"object": "list", "data": data, "has_more": hasMore, "url": "/v2/payment_refunds"})
}

// pageAfter answers the page of items that follows the one the query's
// starting_after names, as long as its limit, and whether more follow.
func pageAfter[T any](items []T, r *http.Request, id func(T) string) ([]T, bool) {
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit <= 0 {
		limit = 10
	}
	if after := r.URL.Query().Get("starting_after"); after != "" {
		for i, item := range items {
			if id(item) == after {
				items = items[i+1:]
				break
			}
		}
	}
	if len(items) > limit {
		return items[:limit], true
	}
	return items, false
}

// createRefund refunds part or all of what a payment flow has received and not
// refunded yet. A request repeating an idempotency key answers the refund the
// key first created and refunds nothing more.
func (a *API) createRefund(w http.ResponseWriter, r *http.Request) {
	var body struct {
		PaymentFlowID string         `json:"payment_flow_id"`
		Amount        *int           `json:"amount"`
		Metadata      map[string]any `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	key, idempotencyKey := secretKey(r), r.Header.Get("Idempotency-Key")
	a.mu.Lock()
	created, replayed := a.idempotent[key][idempotencyKey]
	flow, ok := a.flows[key][body.PaymentFlowID]
	if !replayed && ok {
		refunded := 0
		for _, refund := range flow.refunds {
			if refund.status == "succeeded" {
				refunded += refund.amount
			}
		}
		amount := flow.amountReceived - refunded
		if body.Amount != nil {
			amount = *body.Amount
		}
		if amount <= 0 || refunded+amount > flow.amountReceived {
			a.mu.Unlock()
			writeError(w, http.StatusBadRequest, "The refund amount exceeds what is left to refund.")
			return
		}
		a.refunds++
		status := "succeeded"
		if flow.failNext {
			flow.failNext = false
			status = "failed"
		}
		created = refund{id: fmt.Sprintf("re_fake%04d", a.refunds), amount: amount, status: status, metadata: body.Metadata, created: time.Now().UTC()}
		flow.refunds = append(flow.refunds, created)
		if idempotencyKey != "" {
			if a.idempotent[key] == nil {
				a.idempotent[key] = map[string]refund{}
			}
			a.idempotent[key][idempotencyKey] = created
		}
	}
	a.mu.Unlock()
	if !replayed && !ok {
		writeError(w, http.StatusNotFound, "No such payment flow: "+body.PaymentFlowID)
		return
	}
	writeJSON(w, map[string]any{
		"object":          "refund",
		"id":              created.id,
		"amount":          created.amount,
		"payment_flow_id": body.PaymentFlowID,
		"reason":          "requested_by_customer",
		"status":          created.status,
		"livemode":        false,
		"metadata":        created.metadataJSON(),
		"created_at":      timestamp,
		"updated_at":      timestamp,
	})
}

// getRefund answers one refund made under the request's secret key.
func (a *API) getRefund(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a.mu.Lock()
	var found refund
	var flowID string
	for fid, flow := range a.flows[secretKey(r)] {
		for _, refund := range flow.refunds {
			if refund.id == id {
				found, flowID = refund, fid
			}
		}
	}
	a.mu.Unlock()
	if flowID == "" {
		writeError(w, http.StatusNotFound, "No such refund: "+id)
		return
	}
	writeJSON(w, map[string]any{
		"object":          "refund",
		"id":              found.id,
		"amount":          found.amount,
		"payment_flow_id": flowID,
		"reason":          "requested_by_customer",
		"status":          found.status,
		"livemode":        false,
		"metadata":        found.metadataJSON(),
		"created_at":      timestamp,
		"updated_at":      timestamp,
	})
}

func writeJSON(w http.ResponseWriter, body any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, detail string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"type":   "about:blank",
		"title":  http.StatusText(status),
		"status": status,
		"detail": detail,
	})
}

// PurchaseMetadata is the metadata a Checkout Session started for purchase
// carries.
func PurchaseMetadata(purchase paymentprovider.Purchase) map[string]any {
	metadata := map[string]any{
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

// Event answers the notification under testdata/name with fields replaced on
// its object, and the headers PAY.JP would deliver it with for an account
// whose webhook token is webhookToken.
func Event(t testing.TB, webhookToken, name string, fields map[string]any) ([]byte, http.Header) {
	t.Helper()
	raw, err := events.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	var event map[string]any
	if err := json.Unmarshal(raw, &event); err != nil {
		t.Fatalf("decode %s: %v", name, err)
	}
	object, _ := event["data"].(map[string]any)
	if object == nil {
		t.Fatalf("%s has no data", name)
	}
	maps.Copy(object, fields)
	payload, err := json.Marshal(event)
	if err != nil {
		t.Fatalf("encode %s: %v", name, err)
	}
	headers := http.Header{}
	headers.Set(payjp.WebhookTokenHeader, webhookToken)
	return payload, headers
}

// Fixture is PAY.JP's contract fixture, over a fake of its API.
type Fixture struct {
	API *API
}

var (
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
const refusedSecretKey = "sk_test_ContractFixtureRevoked"

func (f *Fixture) Provider() paymentprovider.Provider {
	return payjp.New(payjp.WithBaseURL(f.API.URL()))
}

func (*Fixture) Credentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		payjp.FieldSecretKey:    "sk_test_ContractFixtureAAAA",
		payjp.FieldWebhookToken: "whook_ContractFixtureAAAA",
	}
}

func (*Fixture) RefusedCredentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		payjp.FieldSecretKey:    refusedSecretKey,
		payjp.FieldWebhookToken: "whook_ContractFixtureAAAA",
	}
}

func (*Fixture) OtherCredentials() paymentprovider.Credentials {
	return paymentprovider.Credentials{
		payjp.FieldSecretKey:    "sk_test_ContractFixtureBBBB",
		payjp.FieldWebhookToken: "whook_ContractFixtureBBBB",
	}
}

func (f *Fixture) CheckoutCompleted(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout) ([]byte, http.Header) {
	t.Helper()
	secretKey := credentials[payjp.FieldSecretKey]
	f.API.SetPaymentFlow(secretKey, checkout.PaymentID, "succeeded", int(checkout.Purchase.Price))
	f.API.SetLivemode(secretKey, checkout.PaymentID, !checkout.Test)
	metadata := PurchaseMetadata(checkout.Purchase)
	f.API.CompleteCheckoutSession(secretKey, checkout.CheckoutID, checkout.PaymentID, metadata, !checkout.Test)
	return Event(t, credentials[payjp.FieldWebhookToken], "checkout.session.completed.json", map[string]any{
		"id":              checkout.CheckoutID,
		"livemode":        !checkout.Test,
		"amount_subtotal": checkout.Purchase.Price,
		"amount_total":    checkout.Purchase.Price,
		"payment_flow_id": checkout.PaymentID,
		"metadata":        metadata,
	})
}

// ForeignCheckoutCompleted answers the notification of checkout paid through
// a Checkout Session something else on the tenant's account started, which
// carries none of the metadata this integration starts one with.
func (f *Fixture) ForeignCheckoutCompleted(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout) ([]byte, http.Header) {
	t.Helper()
	secretKey := credentials[payjp.FieldSecretKey]
	f.API.SetPaymentFlow(secretKey, checkout.PaymentID, "succeeded", int(checkout.Purchase.Price))
	f.API.SetLivemode(secretKey, checkout.PaymentID, !checkout.Test)
	metadata := map[string]any{"order": "foreign"}
	f.API.CompleteCheckoutSession(secretKey, checkout.CheckoutID, checkout.PaymentID, metadata, !checkout.Test)
	return Event(t, credentials[payjp.FieldWebhookToken], "checkout.session.completed.json", map[string]any{
		"id":              checkout.CheckoutID,
		"livemode":        !checkout.Test,
		"amount_subtotal": checkout.Purchase.Price,
		"amount_total":    checkout.Purchase.Price,
		"payment_flow_id": checkout.PaymentID,
		"metadata":        metadata,
	})
}

func (f *Fixture) PaymentTaken(t testing.TB, credentials paymentprovider.Credentials, checkout paymentprovidertest.Checkout, at time.Time) {
	t.Helper()
	secretKey := credentials[payjp.FieldSecretKey]
	f.API.SetPaymentFlow(secretKey, checkout.PaymentID, "succeeded", int(checkout.Purchase.Price))
	f.API.SetLivemode(secretKey, checkout.PaymentID, !checkout.Test)
	f.API.SetCreated(secretKey, checkout.PaymentID, at)
}

func (f *Fixture) Refunded(t testing.TB, credentials paymentprovider.Credentials, refund paymentprovidertest.Refund) ([]byte, http.Header) {
	t.Helper()
	secretKey := credentials[payjp.FieldSecretKey]
	amount := int(refund.AmountRefunded) - f.API.RefundedTotal(secretKey, refund.PaymentID)
	if amount <= 0 {
		t.Fatalf("refund to %d on %s refunds nothing new", refund.AmountRefunded, refund.PaymentID)
	}
	refundID := f.API.AddRefund(secretKey, refund.PaymentID, amount, "succeeded")
	return Event(t, credentials[payjp.FieldWebhookToken], "refund.created.json", map[string]any{
		"id":              refundID,
		"amount":          amount,
		"payment_flow_id": refund.PaymentID,
	})
}

func (f *Fixture) RefundedTotal(_ testing.TB, credentials paymentprovider.Credentials, paymentID string) int64 {
	return int64(f.API.RefundedTotal(credentials[payjp.FieldSecretKey], paymentID))
}

func (f *Fixture) FailNextRefund(_ testing.TB, credentials paymentprovider.Credentials, paymentID string) {
	f.API.FailNextRefund(credentials[payjp.FieldSecretKey], paymentID)
}

func (f *Fixture) ForgetIdempotencyKeys(_ testing.TB, credentials paymentprovider.Credentials) {
	f.API.ForgetIdempotencyKeys(credentials[payjp.FieldSecretKey])
}

func (f *Fixture) RefundFailed(t testing.TB, credentials paymentprovider.Credentials, refund paymentprovidertest.Refund) ([]byte, http.Header) {
	t.Helper()
	secretKey := credentials[payjp.FieldSecretKey]
	refundID, ok := f.API.FailRefund(secretKey, refund.PaymentID)
	if !ok {
		t.Fatalf("no refund on %s went through to fail", refund.PaymentID)
	}
	if got := int64(f.API.RefundedTotal(secretKey, refund.PaymentID)); got != refund.AmountRefunded {
		t.Fatalf("failing the latest refund on %s leaves %d refunded, want %d", refund.PaymentID, got, refund.AmountRefunded)
	}
	return Event(t, credentials[payjp.FieldWebhookToken], "refund.updated.json", map[string]any{
		"id":              refundID,
		"payment_flow_id": refund.PaymentID,
		"status":          "failed",
	})
}

func (*Fixture) Unrelated(t testing.TB, credentials paymentprovider.Credentials) ([]byte, http.Header) {
	t.Helper()
	return Event(t, credentials[payjp.FieldWebhookToken], "customer.created.json", nil)
}
