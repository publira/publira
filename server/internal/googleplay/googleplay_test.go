package googleplay_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/googleplay"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	packageName = "com.example.reader"
	productID   = "episode_300"
	token       = "opaque-token-up-to-150-chars.AO-J1Oy"
	accountID   = "0192f7a6-3c5e-7b3a-9d2e-1f0a2b3c4d5e"
)

func key(t *testing.T) []byte {
	return []byte(testutil.ServiceAccountJSON(t, "reader-app", "publira@reader-app.iam.gserviceaccount.com"))
}

func TestGetProductPurchaseReadsTheRecordedPurchase(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.Purchased, accountID)

	got, err := server.Client().GetProductPurchase(context.Background(), key(t), packageName, productID, token)
	if err != nil {
		t.Fatalf("GetProductPurchase: %v", err)
	}
	if got.PurchaseState != googleplay.PurchaseStatePurchased || got.ObfuscatedExternalAccountID != accountID || got.IsTest() {
		t.Fatalf("GetProductPurchase = %+v, want a paid purchase for %s", got, accountID)
	}
}

func TestGetProductPurchaseTellsALicenseTestersPurchase(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.TestPurchase, accountID)

	got, err := server.Client().GetProductPurchase(context.Background(), key(t), packageName, productID, token)
	if err != nil {
		t.Fatalf("GetProductPurchase: %v", err)
	}
	if !got.IsTest() {
		t.Fatalf("GetProductPurchase = %+v, want a test purchase", got)
	}
}

func TestGetProductPurchaseAnswersNotFoundForAnotherProduct(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.Purchased, accountID)

	_, err := server.Client().GetProductPurchase(context.Background(), key(t), packageName, "episode_100", token)
	if !errors.Is(err, googleplay.ErrPurchaseNotFound) {
		t.Fatalf("error = %v, want ErrPurchaseNotFound", err)
	}
}

func TestGetProductPurchaseV2NamesTheProductTheTokenBought(t *testing.T) {
	server := googleplaytest.NewServer(t)
	paidAt := time.Date(2026, 3, 10, 9, 30, 15, 123_000_000, time.UTC)
	server.PutPurchasedAt(t, packageName, productID, token, googleplaytest.Purchased, accountID, paidAt)

	got, err := server.Client().GetProductPurchaseV2(context.Background(), key(t), packageName, token)
	if err != nil {
		t.Fatalf("GetProductPurchaseV2: %v", err)
	}
	if got.PurchaseStateContext.PurchaseState != googleplay.PurchaseStateV2Purchased || got.ObfuscatedExternalAccountID != accountID || got.IsTest() {
		t.Fatalf("GetProductPurchaseV2 = %+v, want a paid purchase for %s", got, accountID)
	}
	if len(got.ProductLineItems) != 1 || got.ProductLineItems[0].ProductID != productID {
		t.Fatalf("line items = %+v, want one of %s", got.ProductLineItems, productID)
	}
	if !got.PurchaseCompletionTime.Equal(paidAt) {
		t.Fatalf("purchaseCompletionTime = %s, want %s", got.PurchaseCompletionTime, paidAt)
	}
}

func TestGetProductPurchaseV2TellsALicenseTestersAndAPendingPurchase(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.TestPurchase, accountID)
	server.Put(t, packageName, productID, "pending-token", googleplaytest.Pending, accountID)
	client := server.Client()

	tester, err := client.GetProductPurchaseV2(context.Background(), key(t), packageName, token)
	if err != nil {
		t.Fatalf("GetProductPurchaseV2: %v", err)
	}
	if !tester.IsTest() {
		t.Fatalf("GetProductPurchaseV2 = %+v, want a test purchase", tester)
	}
	pending, err := client.GetProductPurchaseV2(context.Background(), key(t), packageName, "pending-token")
	if err != nil {
		t.Fatalf("GetProductPurchaseV2: %v", err)
	}
	if pending.PurchaseStateContext.PurchaseState != googleplay.PurchaseStateV2Pending || !pending.PurchaseCompletionTime.IsZero() {
		t.Fatalf("GetProductPurchaseV2 = %+v, want a pending purchase not paid for yet", pending)
	}
}

func TestGetProductPurchaseV2AnswersNotFoundInAnotherApp(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.Purchased, accountID)

	_, err := server.Client().GetProductPurchaseV2(context.Background(), key(t), "com.example.another", token)
	if !errors.Is(err, googleplay.ErrPurchaseNotFound) {
		t.Fatalf("error = %v, want ErrPurchaseNotFound", err)
	}
}

func TestConsumeProductPurchaseConsumesThePurchase(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.Purchased, accountID)
	client := server.Client()

	if err := client.ConsumeProductPurchase(context.Background(), key(t), packageName, productID, token); err != nil {
		t.Fatalf("ConsumeProductPurchase: %v", err)
	}
	got, err := client.GetProductPurchase(context.Background(), key(t), packageName, productID, token)
	if err != nil {
		t.Fatalf("GetProductPurchase: %v", err)
	}
	if got.ConsumptionState != googleplay.ConsumptionStateConsumed || server.Consumes(packageName, productID, token) != 1 {
		t.Fatalf("after consuming: %+v, %d consumes", got, server.Consumes(packageName, productID, token))
	}
}

func TestRequestsClassifyTheStoresAnswers(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		want   error
	}{
		{name: "refused service account", status: http.StatusForbidden, want: googleplay.ErrUnauthorized},
		{name: "gone purchase", status: http.StatusGone, want: googleplay.ErrPurchaseNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/token" {
					w.Header().Set("Content-Type", "application/json")
					_, _ = w.Write([]byte(`{"access_token":"t","token_type":"Bearer","expires_in":3600}`))
					return
				}
				w.WriteHeader(tc.status)
			}))
			defer server.Close()
			client := googleplay.NewClient(googleplay.Config{Endpoint: server.URL, TokenURL: server.URL + "/token"})
			if _, err := client.GetProductPurchase(context.Background(), key(t), packageName, productID, token); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestRequestsReportAnOutageAsNeitherRefusal(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/token" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"t","token_type":"Bearer","expires_in":3600}`))
			return
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()
	client := googleplay.NewClient(googleplay.Config{Endpoint: server.URL, TokenURL: server.URL + "/token"})
	_, err := client.GetProductPurchase(context.Background(), key(t), packageName, productID, token)
	if err == nil || errors.Is(err, googleplay.ErrPurchaseNotFound) || errors.Is(err, googleplay.ErrUnauthorized) {
		t.Fatalf("error = %v, want a plain error", err)
	}
}

func TestRequestsRefuseAKeyThatIsNoServiceAccount(t *testing.T) {
	_, err := googleplay.NewClient(googleplay.Config{}).GetProductPurchase(context.Background(), []byte("{}"), packageName, productID, token)
	if !errors.Is(err, googleplay.ErrInvalidCredentials) {
		t.Fatalf("error = %v, want ErrInvalidCredentials", err)
	}
}

func TestListVoidedPurchasesFollowsEveryPage(t *testing.T) {
	server := googleplaytest.NewServer(t)
	now := time.Now()
	server.Void(t, packageName, "voided-1", now.Add(-2*time.Hour))
	server.Void(t, packageName, "voided-2", now.Add(-time.Hour))
	server.Void(t, packageName, "too-old", now.Add(-40*24*time.Hour))
	server.Void(t, "com.example.another", "another-app", now.Add(-time.Hour))

	got, err := server.Client().ListVoidedPurchases(context.Background(), key(t), packageName, now.Add(-googleplay.MaxVoidedPurchaseAge), now)
	if err != nil {
		t.Fatalf("ListVoidedPurchases: %v", err)
	}
	var tokens []string
	for _, voided := range got {
		tokens = append(tokens, voided.PurchaseToken)
	}
	if strings.Join(tokens, ",") != "voided-1,voided-2" {
		t.Fatalf("voided tokens = %v, want voided-1 and voided-2", tokens)
	}
	if query := server.VoidedRequests[0]; query.Get("type") != "0" {
		t.Fatalf("type = %q, want one-time products (0)", query.Get("type"))
	}
}

func TestGetOrderReadsWhatTheOrderChargedAndRefunded(t *testing.T) {
	server := googleplaytest.NewServer(t)
	server.Put(t, packageName, productID, token, googleplaytest.Purchased, accountID)
	purchasedAt := time.Date(2026, 3, 1, 9, 0, 0, 0, time.UTC)
	server.PutOrder(t, packageName, productID, token, purchasedAt, "USD", 2, 299, 100, googleplay.OrderStatePartiallyRefunded)

	purchase, err := server.Client().GetProductPurchase(context.Background(), key(t), packageName, productID, token)
	if err != nil {
		t.Fatalf("GetProductPurchase: %v", err)
	}
	if purchase.PurchaseTimeMillis != "1772355600000" {
		t.Fatalf("purchaseTimeMillis = %q, want the order's time", purchase.PurchaseTimeMillis)
	}
	order, err := server.Client().GetOrder(context.Background(), key(t), packageName, purchase.OrderID)
	if err != nil {
		t.Fatalf("GetOrder: %v", err)
	}
	if order.State != googleplay.OrderStatePartiallyRefunded || order.Total == nil || *order.Total != (googleplay.Money{CurrencyCode: "USD", Units: "2", Nanos: 990_000_000}) {
		t.Fatalf("order = %+v, want 2.99 USD partially refunded", order)
	}
	if refunds := order.Refunds(); len(refunds) != 1 || refunds[0] != (googleplay.Money{CurrencyCode: "USD", Units: "1", Nanos: 0}) {
		t.Fatalf("refunds = %+v, want 1.00 USD", refunds)
	}
	if _, err := server.Client().GetOrder(context.Background(), key(t), packageName, "GPA.unknown"); !errors.Is(err, googleplay.ErrPurchaseNotFound) {
		t.Fatalf("GetOrder of an unknown order error = %v, want ErrPurchaseNotFound", err)
	}
}
