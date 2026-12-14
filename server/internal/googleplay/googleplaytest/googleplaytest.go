// Package googleplaytest stands in for the Google Play Developer API with
// responses recorded from it, so a test can put a purchase in the store and
// watch what the server asks of it.
package googleplaytest

import (
	"embed"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/googleplay"
)

//go:embed testdata/*.json
var recorded embed.FS

// Recorded responses of purchases.products.get.
const (
	Purchased    = "purchased"
	TestPurchase = "test_purchase"
	Pending      = "pending"
	Consumed     = "consumed"
)

// Canceled is a purchases.products.get response for a one-time purchase
// canceled before it was completed, shaped as the API reference documents it.
const Canceled = "canceled"

// Responses of purchases.subscriptionsv2.get, shaped as the API reference
// documents them.
const (
	SubscriptionActive       = "subscription_active"
	SubscriptionTestPurchase = "subscription_test_purchase"
	SubscriptionPending      = "subscription_pending"
	SubscriptionCanceled     = "subscription_canceled"
	SubscriptionGracePeriod  = "subscription_in_grace_period"
	SubscriptionOnHold       = "subscription_on_hold"
	SubscriptionExpired      = "subscription_expired"
	// SubscriptionPendingCanceled is a purchase canceled before it was paid
	// for.
	SubscriptionPendingCanceled = "subscription_pending_purchase_canceled"
)

// Server is a Google Play Developer API holding the purchases a test put.
type Server struct {
	*httptest.Server

	mu        sync.Mutex
	purchases map[string]map[string]any
	consumes  map[string]int
	// subscriptions and acknowledgements are keyed by package and token, which
	// is all subscriptionsv2 looks a subscription up by.
	subscriptions   map[string]map[string]any
	acknowledgments map[string]int
	voided          map[string][]map[string]any
	// orders are keyed by package and order ID.
	orders map[string]map[string]any
	// VoidedRequests records the query of every Voided Purchases request.
	VoidedRequests []url.Values
	// anyProduct answers purchases.products.get by the token alone, whatever
	// product the path names.
	anyProduct bool
	// readStatus and settleStatus, when set, are what every read of a purchase
	// or a subscription, and every consume or acknowledge, is answered with.
	readStatus   int
	settleStatus int
}

// NewServer starts a server that answers the OAuth token exchange and the
// product purchase endpoints. It is closed when t ends.
func NewServer(t testing.TB) *Server {
	t.Helper()
	s := &Server{
		purchases:       map[string]map[string]any{},
		consumes:        map[string]int{},
		subscriptions:   map[string]map[string]any{},
		acknowledgments: map[string]int{},
		voided:          map[string][]map[string]any{},
		orders:          map[string]map[string]any{},
	}
	s.Server = httptest.NewServer(http.HandlerFunc(s.serve))
	t.Cleanup(s.Close)
	return s
}

// Client is a client that talks to this server.
func (s *Server) Client() *googleplay.Client {
	return googleplay.NewClient(googleplay.Config{Endpoint: s.URL, TokenURL: s.URL + "/token"})
}

// Put stores the recorded response named fixture as the purchase token made
// of productID in packageName, carrying accountID as the account the app set,
// and made now.
func (s *Server) Put(t testing.TB, packageName, productID, token, fixture, accountID string) {
	t.Helper()
	s.PutPurchasedAt(t, packageName, productID, token, fixture, accountID, time.Now())
}

// PutPurchasedAt stores a purchase as Put does, made at purchasedAt.
func (s *Server) PutPurchasedAt(t testing.TB, packageName, productID, token, fixture, accountID string, purchasedAt time.Time) {
	t.Helper()
	purchase := load(t, fixture)
	purchase["obfuscatedExternalAccountId"] = accountID
	purchase["purchaseTimeMillis"] = strconv.FormatInt(purchasedAt.UnixMilli(), 10)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.purchases[key(packageName, productID, token)] = purchase
}

// AnswerAnyProduct makes purchases.products.get answer the purchase a token
// names whatever product the request path asks about, which is how a server
// that trusts the path's product would be fooled if Google Play did not check
// it.
func (s *Server) AnswerAnyProduct() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.anyProduct = true
}

// FailReads makes every purchases.products.get, purchases.productsv2.get, and
// purchases.subscriptionsv2.get request from now on answered with status and
// the error body Google APIs answer it with, as through an outage of the
// Developer API.
func (s *Server) FailReads(status int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.readStatus = status
}

// FailSettlements makes every consume and acknowledge request from now on
// answered with status and the error body Google APIs answer it with, and
// counted as neither: a 404 is what Google Play answers for a purchase that
// went between the read and the consume.
func (s *Server) FailSettlements(status int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.settleStatus = status
}

// PutSubscription stores the response named fixture as the subscription token
// was bought as in packageName: productID, paid for until expiry, carrying
// accountID as the account the app set.
func (s *Server) PutSubscription(t testing.TB, packageName, token, fixture, productID, accountID string, expiry time.Time) {
	t.Helper()
	subscription := load(t, fixture)
	subscription["externalAccountIdentifiers"] = map[string]any{"obfuscatedExternalAccountId": accountID}
	items := subscription["lineItems"].([]any)
	item := items[0].(map[string]any)
	item["productId"] = productID
	item["expiryTime"] = expiry.UTC().Format(time.RFC3339Nano)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.subscriptions[packageName+"/"+token] = subscription
}

// LinkSubscription marks the subscription token as the one that replaced
// linkedToken, as Google Play does when the reader changes plans.
func (s *Server) LinkSubscription(packageName, token, linkedToken string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.subscriptions[packageName+"/"+token]["linkedPurchaseToken"] = linkedToken
}

// AcknowledgeInApp marks the subscription token acknowledged, as the app does
// when it acknowledges a purchase itself, without counting a request to the
// server.
func (s *Server) AcknowledgeInApp(packageName, token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.subscriptions[packageName+"/"+token]["acknowledgementState"] = googleplay.AcknowledgementStateAcknowledged
}

// Acknowledgments counts the acknowledge requests the subscription token
// received.
func (s *Server) Acknowledgments(packageName, token string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.acknowledgments[packageName+"/"+token]
}

// Void records that Google Play voided the purchase token in packageName at
// voidedAt, shaped as the recorded Voided Purchases response is.
func (s *Server) Void(t testing.TB, packageName, token string, voidedAt time.Time) {
	t.Helper()
	s.VoidPurchasedAt(t, packageName, token, voidedAt, voidedAt)
}

// VoidPurchasedAt is Void for a purchase made at purchasedAt.
func (s *Server) VoidPurchasedAt(t testing.TB, packageName, token string, purchasedAt, voidedAt time.Time) {
	t.Helper()
	entry := load(t, "voided_purchase")
	entry["purchaseToken"] = token
	entry["purchaseTimeMillis"] = strconv.FormatInt(purchasedAt.UnixMilli(), 10)
	entry["voidedTimeMillis"] = strconv.FormatInt(voidedAt.UnixMilli(), 10)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.voided[packageName] = append(s.voided[packageName], entry)
}

// PutOrder stores the order the purchase token made of productID in
// packageName names, charging total minor units of currency, a currency of
// two decimal places when decimals is 2, refunded as state names. The purchase
// has to be put first, and carries the order's ID from then on; its
// purchaseTimeMillis becomes purchasedAt.
func (s *Server) PutOrder(t testing.TB, packageName, productID, token string, purchasedAt time.Time, currency string, decimals int, total, refunded int64, state string) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	purchase, ok := s.purchases[key(packageName, productID, token)]
	if !ok {
		t.Fatalf("no purchase %s of %s to put an order for", token, productID)
	}
	orderID := "GPA." + token
	purchase["orderId"] = orderID
	purchase["purchaseTimeMillis"] = strconv.FormatInt(purchasedAt.UnixMilli(), 10)
	order := map[string]any{
		"orderId":       orderID,
		"purchaseToken": token,
		"state":         state,
		"createTime":    purchasedAt.UTC().Format(time.RFC3339Nano),
		"total":         money(currency, decimals, total),
	}
	switch state {
	case googleplay.OrderStateRefunded:
		order["orderHistory"] = map[string]any{"refundEvent": map[string]any{"refundDetails": map[string]any{"total": money(currency, decimals, refunded)}}}
	case googleplay.OrderStatePartiallyRefunded:
		order["orderHistory"] = map[string]any{"partialRefundEvents": []any{map[string]any{"state": "PROCESSED_SUCCESSFULLY", "refundDetails": map[string]any{"total": money(currency, decimals, refunded)}}}}
	}
	s.orders[packageName+"/"+orderID] = order
}

// money spells minor units of a currency of decimals places as
// google.type.Money does.
func money(currency string, decimals int, minor int64) map[string]any {
	scale := int64(1)
	for range decimals {
		scale *= 10
	}
	return map[string]any{
		"currencyCode": currency,
		"units":        strconv.FormatInt(minor/scale, 10),
		"nanos":        (minor % scale) * (1_000_000_000 / scale),
	}
}

// Consumes counts the consume requests the purchase received.
func (s *Server) Consumes(packageName, productID, token string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.consumes[key(packageName, productID, token)]
}

func key(packageName, productID, token string) string {
	return packageName + "/" + productID + "/" + token
}

func load(t testing.TB, name string) map[string]any {
	t.Helper()
	body, err := recorded.ReadFile("testdata/" + name + ".json")
	if err != nil {
		t.Fatalf("read recorded response %s: %v", name, err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(body, &decoded); err != nil {
		t.Fatalf("decode recorded response %s: %v", name, err)
	}
	return decoded
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.URL.Path == "/token" {
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "test-access-token", "token_type": "Bearer", "expires_in": 3600})
		return
	}
	if r.Header.Get("Authorization") != "Bearer test-access-token" {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	// /androidpublisher/v3/applications/{package}/purchases/voidedpurchases
	if packageName, ok := strings.CutSuffix(strings.TrimPrefix(r.URL.Path, "/androidpublisher/v3/applications/"), "/purchases/voidedpurchases"); ok {
		s.serveVoided(w, r, packageName)
		return
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/androidpublisher/v3/applications/"), "/")
	// /androidpublisher/v3/applications/{package}/orders/{orderId}
	if len(parts) == 3 && parts[1] == "orders" {
		s.mu.Lock()
		order, ok := s.orders[parts[0]+"/"+parts[2]]
		s.mu.Unlock()
		if !ok {
			body, _ := recorded.ReadFile("testdata/not_found.json")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write(body)
			return
		}
		_ = json.NewEncoder(w).Encode(order)
		return
	}
	// /androidpublisher/v3/applications/{package}/purchases/productsv2/tokens/{token}
	if len(parts) == 5 && parts[1] == "purchases" && parts[2] == "productsv2" && parts[3] == "tokens" {
		if s.failed(w, false) {
			return
		}
		s.serveProductV2(w, parts[0], parts[4])
		return
	}
	// /androidpublisher/v3/applications/{package}/purchases/subscriptionsv2/tokens/{token}
	if len(parts) == 5 && parts[1] == "purchases" && parts[2] == "subscriptionsv2" && parts[3] == "tokens" {
		if s.failed(w, false) {
			return
		}
		s.serveSubscription(w, parts[0], parts[4], "", false)
		return
	}
	// /androidpublisher/v3/applications/{package}/purchases/subscriptions/{product}/tokens/{token}:acknowledge
	if len(parts) == 6 && parts[1] == "purchases" && parts[2] == "subscriptions" && parts[4] == "tokens" && r.Method == http.MethodPost {
		token, acknowledge := strings.CutSuffix(parts[5], ":acknowledge")
		if acknowledge {
			if s.failed(w, true) {
				return
			}
			s.serveSubscription(w, parts[0], token, parts[3], true)
			return
		}
	}
	// /androidpublisher/v3/applications/{package}/purchases/products/{product}/tokens/{token}[:consume]
	if len(parts) != 6 || parts[1] != "purchases" || parts[2] != "products" || parts[4] != "tokens" {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	token, consume := strings.CutSuffix(parts[5], ":consume")
	if s.failed(w, consume) {
		return
	}
	k := key(parts[0], parts[3], token)

	s.mu.Lock()
	defer s.mu.Unlock()
	purchase, ok := s.purchases[k]
	if !ok && s.anyProduct {
		_, purchase, ok = s.purchaseByToken(parts[0], token)
	}
	if !ok {
		body, _ := recorded.ReadFile("testdata/not_found.json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write(body)
		return
	}
	if consume && r.Method == http.MethodPost {
		s.consumes[k]++
		purchase["consumptionState"] = googleplay.ConsumptionStateConsumed
		purchase["acknowledgementState"] = 1
		return
	}
	_ = json.NewEncoder(w).Encode(purchase)
}

// failed answers the request with the status [Server.FailReads] or
// [Server.FailSettlements] set for its kind, and reports whether it did.
func (s *Server) failed(w http.ResponseWriter, settle bool) bool {
	s.mu.Lock()
	status := s.readStatus
	if settle {
		status = s.settleStatus
	}
	s.mu.Unlock()
	if status == 0 {
		return false
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{
		"code":    status,
		"message": http.StatusText(status),
	}})
	return true
}

// purchaseByToken finds the one-time purchase token names in packageName,
// and the product it was bought as. s.mu is held.
func (s *Server) purchaseByToken(packageName, token string) (string, map[string]any, bool) {
	for k, purchase := range s.purchases {
		rest, ok := strings.CutPrefix(k, packageName+"/")
		if !ok {
			continue
		}
		if productID, ok := strings.CutSuffix(rest, "/"+token); ok && !strings.Contains(productID, "/") {
			return productID, purchase, true
		}
	}
	return "", nil, false
}

// serveProductV2 answers purchases.productsv2.get for the purchase token
// names, shaped as the API reference documents ProductPurchaseV2 and built
// from the recorded purchases.products.get response it was put as.
func (s *Server) serveProductV2(w http.ResponseWriter, packageName, token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	productID, purchase, ok := s.purchaseByToken(packageName, token)
	if !ok {
		body, _ := recorded.ReadFile("testdata/not_found.json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write(body)
		return
	}
	state := map[float64]string{
		googleplay.PurchaseStatePurchased: googleplay.PurchaseStateV2Purchased,
		googleplay.PurchaseStateCanceled:  googleplay.PurchaseStateV2Cancelled,
		googleplay.PurchaseStatePending:   googleplay.PurchaseStateV2Pending,
	}[toFloat(purchase["purchaseState"])]
	consumption := "CONSUMPTION_STATE_YET_TO_BE_CONSUMED"
	if toFloat(purchase["consumptionState"]) == googleplay.ConsumptionStateConsumed {
		consumption = "CONSUMPTION_STATE_CONSUMED"
	}
	acknowledgement := "ACKNOWLEDGEMENT_STATE_PENDING"
	if toFloat(purchase["acknowledgementState"]) == 1 {
		acknowledgement = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
	}
	response := map[string]any{
		"kind": "androidpublisher#productPurchaseV2",
		"productLineItem": []any{map[string]any{
			"productId": productID,
			"productOfferDetails": map[string]any{
				"quantity":           1,
				"refundableQuantity": 1,
				"consumptionState":   consumption,
			},
		}},
		"purchaseStateContext":        map[string]any{"purchaseState": state},
		"obfuscatedExternalAccountId": purchase["obfuscatedExternalAccountId"],
		"regionCode":                  purchase["regionCode"],
		"acknowledgementState":        acknowledgement,
	}
	if orderID, ok := purchase["orderId"]; ok {
		response["orderId"] = orderID
	}
	// Absent until the purchase is paid for, as the reference says of a
	// pending one.
	if millis, err := strconv.ParseInt(toString(purchase["purchaseTimeMillis"]), 10, 64); err == nil && state != googleplay.PurchaseStateV2Pending {
		response["purchaseCompletionTime"] = time.UnixMilli(millis).UTC().Format(time.RFC3339Nano)
	}
	if purchaseType, ok := purchase["purchaseType"]; ok && toFloat(purchaseType) == googleplay.PurchaseTypeTest {
		response["testPurchaseContext"] = map[string]any{"fopType": "TEST"}
	}
	_ = json.NewEncoder(w).Encode(response)
}

// toFloat reads a number a recorded response decoded to, or one a test set.
func toFloat(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	}
	return -1
}

func toString(v any) string {
	s, _ := v.(string)
	return s
}

// serveSubscription answers the subscription a token names, or acknowledges
// it as productID, which has to be the product it subscribes to.
func (s *Server) serveSubscription(w http.ResponseWriter, packageName, token, productID string, acknowledge bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := packageName + "/" + token
	subscription, ok := s.subscriptions[k]
	if ok && acknowledge {
		item := subscription["lineItems"].([]any)[0].(map[string]any)
		ok = item["productId"] == productID
	}
	if !ok {
		body, _ := recorded.ReadFile("testdata/not_found.json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write(body)
		return
	}
	if acknowledge {
		s.acknowledgments[k]++
		subscription["acknowledgementState"] = googleplay.AcknowledgementStateAcknowledged
		return
	}
	_ = json.NewEncoder(w).Encode(subscription)
}

// serveVoided answers one voided purchase per page, so a client that reads
// only the first page misses the rest.
func (s *Server) serveVoided(w http.ResponseWriter, r *http.Request, packageName string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.VoidedRequests = append(s.VoidedRequests, r.URL.Query())
	since, _ := strconv.ParseInt(r.URL.Query().Get("startTime"), 10, 64)
	until, _ := strconv.ParseInt(r.URL.Query().Get("endTime"), 10, 64)
	var matching []map[string]any
	for _, entry := range s.voided[packageName] {
		at, _ := strconv.ParseInt(entry["voidedTimeMillis"].(string), 10, 64)
		if at >= since && at <= until {
			matching = append(matching, entry)
		}
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("token"))
	response := map[string]any{}
	if offset < len(matching) {
		response["voidedPurchases"] = matching[offset : offset+1]
		if offset+1 < len(matching) {
			response["tokenPagination"] = map[string]string{"nextPageToken": strconv.Itoa(offset + 1)}
		}
	}
	_ = json.NewEncoder(w).Encode(response)
}
