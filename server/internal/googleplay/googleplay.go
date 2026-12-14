// Package googleplay asks the Google Play Developer API about a tenant's
// one-time product purchases and subscriptions, as the service account the
// tenant granted access to its app in the Play Console.
package googleplay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

const (
	androidPublisherScope = "https://www.googleapis.com/auth/androidpublisher"
	defaultEndpoint       = "https://androidpublisher.googleapis.com"
	defaultTimeout        = 15 * time.Second
)

// Purchase states of a one-time product purchase.
const (
	PurchaseStatePurchased = 0
	PurchaseStateCanceled  = 1
	PurchaseStatePending   = 2
)

// ConsumptionStateConsumed is a purchase that has been consumed.
const ConsumptionStateConsumed = 1

// PurchaseTypeTest is a license tester's purchase, which charged nobody.
const PurchaseTypeTest = 0

var (
	// ErrPurchaseNotFound reports a token Google Play knows no purchase of the
	// product by, in the tenant's app.
	ErrPurchaseNotFound = errors.New("googleplay: purchase not found")
	// ErrUnauthorized reports a service account Google Play refused, which is
	// the tenant's credentials rather than anything a retry changes.
	ErrUnauthorized = errors.New("googleplay: the service account was refused")
	// ErrInvalidCredentials reports a service account key that cannot sign a
	// request.
	ErrInvalidCredentials = errors.New("googleplay: service account key cannot sign a request")
)

// ProductPurchase is the part of a ProductPurchase resource a purchase is
// decided on.
type ProductPurchase struct {
	PurchaseState    int    `json:"purchaseState"`
	ConsumptionState int    `json:"consumptionState"`
	OrderID          string `json:"orderId"`
	// PurchaseTimeMillis is when the purchase was made, in milliseconds since
	// the epoch, as a decimal string.
	PurchaseTimeMillis string `json:"purchaseTimeMillis"`
	// PurchaseType is absent for a purchase someone paid for.
	PurchaseType *int `json:"purchaseType"`
	// ObfuscatedExternalAccountID is the value the app set on the purchase,
	// which is the intent the purchase was opened with.
	ObfuscatedExternalAccountID string `json:"obfuscatedExternalAccountId"`
}

// IsTest reports a license tester's purchase.
func (p ProductPurchase) IsTest() bool {
	return p.PurchaseType != nil && *p.PurchaseType == PurchaseTypeTest
}

// Config builds a [Client].
type Config struct {
	// Endpoint and TokenURL replace Google's hosts, which is how the tests
	// point a client at a local server. Empty uses Google's; the token URL a
	// key file names is never used, so a key cannot aim the signed assertion
	// elsewhere.
	Endpoint string
	TokenURL string
}

// Client calls the Google Play Developer API.
type Client struct {
	endpoint string
	tokenURL string
}

func NewClient(cfg Config) *Client {
	endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
	if endpoint == "" {
		endpoint = defaultEndpoint
	}
	tokenURL := strings.TrimSpace(cfg.TokenURL)
	if tokenURL == "" {
		tokenURL = google.JWTTokenURL
	}
	return &Client{endpoint: endpoint, tokenURL: tokenURL}
}

// GetProductPurchase answers the purchase token was bought by, of productID
// in the app packageName.
func (c *Client) GetProductPurchase(ctx context.Context, serviceAccountKey []byte, packageName, productID, token string) (ProductPurchase, error) {
	body, err := c.do(ctx, serviceAccountKey, http.MethodGet, c.purchaseURL(packageName, productID, token))
	if err != nil {
		return ProductPurchase{}, err
	}
	var purchase ProductPurchase
	if err := json.Unmarshal(body, &purchase); err != nil {
		return ProductPurchase{}, fmt.Errorf("googleplay: decode product purchase: %w", err)
	}
	return purchase, nil
}

// Purchase states of a ProductPurchaseV2.
const (
	PurchaseStateV2Purchased = "PURCHASED"
	PurchaseStateV2Cancelled = "CANCELLED"
	PurchaseStateV2Pending   = "PENDING"
)

// ProductPurchaseV2 is the part of a ProductPurchaseV2 resource a purchase is
// decided on. Unlike [ProductPurchase] it is looked up by the token alone, so
// the products it names are the ones Google Play says the token bought rather
// than the one the request asked about.
type ProductPurchaseV2 struct {
	ProductLineItems     []ProductLineItem `json:"productLineItem"`
	PurchaseStateContext struct {
		PurchaseState string `json:"purchaseState"`
	} `json:"purchaseStateContext"`
	// TestPurchaseContext is present on a license tester's purchase, which
	// charged nobody.
	TestPurchaseContext *struct{} `json:"testPurchaseContext"`
	OrderID             string    `json:"orderId"`
	// ObfuscatedExternalAccountID is the value the app set on the purchase,
	// which is the intent the purchase was opened with.
	ObfuscatedExternalAccountID string `json:"obfuscatedExternalAccountId"`
	// PurchaseCompletionTime is when the purchase was paid for, which is
	// after the payment sheet closed for one whose payment was pending. It is
	// absent until the purchase is paid for, and zero then.
	PurchaseCompletionTime time.Time `json:"purchaseCompletionTime"`
}

// ProductLineItem is one product a one-time purchase bought.
type ProductLineItem struct {
	ProductID string `json:"productId"`
}

// IsTest reports a license tester's purchase.
func (p ProductPurchaseV2) IsTest() bool {
	return p.TestPurchaseContext != nil
}

// GetProductPurchaseV2 answers the one-time purchase token was bought as, in
// the app packageName.
func (c *Client) GetProductPurchaseV2(ctx context.Context, serviceAccountKey []byte, packageName, token string) (ProductPurchaseV2, error) {
	target := fmt.Sprintf("%s/androidpublisher/v3/applications/%s/purchases/productsv2/tokens/%s",
		c.endpoint, url.PathEscape(packageName), url.PathEscape(token))
	body, err := c.do(ctx, serviceAccountKey, http.MethodGet, target)
	if err != nil {
		return ProductPurchaseV2{}, err
	}
	var purchase ProductPurchaseV2
	if err := json.Unmarshal(body, &purchase); err != nil {
		return ProductPurchaseV2{}, fmt.Errorf("googleplay: decode product purchase: %w", err)
	}
	return purchase, nil
}

// ConsumeProductPurchase consumes a purchase, which also acknowledges it. A
// consumable left unconsumed cannot be bought again, and one left
// unacknowledged for three days is refunded by Google Play.
func (c *Client) ConsumeProductPurchase(ctx context.Context, serviceAccountKey []byte, packageName, productID, token string) error {
	_, err := c.do(ctx, serviceAccountKey, http.MethodPost, c.purchaseURL(packageName, productID, token)+":consume")
	return err
}

// VoidedPurchase is a purchase Google Play refunded, canceled, or charged
// back.
type VoidedPurchase struct {
	PurchaseToken string `json:"purchaseToken"`
	OrderID       string `json:"orderId"`
	// PurchaseTimeMillis is when the purchase that was voided was made, in
	// milliseconds since the epoch, as a decimal string.
	PurchaseTimeMillis string `json:"purchaseTimeMillis"`
	// VoidedTimeMillis is when the purchase was voided, in milliseconds since
	// the epoch, as a decimal string.
	VoidedTimeMillis string `json:"voidedTimeMillis"`
}

// MaxVoidedPurchaseAge is how far back the Voided Purchases API reads.
const MaxVoidedPurchaseAge = 30 * 24 * time.Hour

// voidedPurchasesPageSize is the most the API answers in one page.
const voidedPurchasesPageSize = 1000

// ListVoidedPurchases answers every one-time product purchase in packageName
// voided between since and until, following the pages the API splits them
// into. since may be at most [MaxVoidedPurchaseAge] ago.
func (c *Client) ListVoidedPurchases(ctx context.Context, serviceAccountKey []byte, packageName string, since, until time.Time) ([]VoidedPurchase, error) {
	var voided []VoidedPurchase
	pageToken := ""
	for {
		query := url.Values{
			"startTime":  {strconv.FormatInt(since.UnixMilli(), 10)},
			"endTime":    {strconv.FormatInt(until.UnixMilli(), 10)},
			"type":       {"0"},
			"maxResults": {strconv.Itoa(voidedPurchasesPageSize)},
		}
		if pageToken != "" {
			query.Set("token", pageToken)
		}
		target := fmt.Sprintf("%s/androidpublisher/v3/applications/%s/purchases/voidedpurchases?%s",
			c.endpoint, url.PathEscape(packageName), query.Encode())
		body, err := c.do(ctx, serviceAccountKey, http.MethodGet, target)
		if err != nil {
			return nil, err
		}
		var page struct {
			VoidedPurchases []VoidedPurchase `json:"voidedPurchases"`
			TokenPagination struct {
				NextPageToken string `json:"nextPageToken"`
			} `json:"tokenPagination"`
		}
		if err := json.Unmarshal(body, &page); err != nil {
			return nil, fmt.Errorf("googleplay: decode voided purchases: %w", err)
		}
		voided = append(voided, page.VoidedPurchases...)
		pageToken = page.TokenPagination.NextPageToken
		if pageToken == "" {
			return voided, nil
		}
	}
}

// The states of an Order that matter to what it charged.
const (
	OrderStateRefunded          = "REFUNDED"
	OrderStatePartiallyRefunded = "PARTIALLY_REFUNDED"
)

// partialRefundProcessed is a partial refund Google Play has paid out.
const partialRefundProcessed = "PROCESSED_SUCCESSFULLY"

// Money is an amount of a currency, as google.type.Money spells one: Units
// whole units and Nanos billionths of one, both of the same sign.
type Money struct {
	CurrencyCode string `json:"currencyCode"`
	// Units is an int64, which the JSON encoding carries as a decimal string.
	Units string `json:"units"`
	Nanos int32  `json:"nanos"`
}

// Order is the part of an Order resource what a purchase charged is read
// from.
type Order struct {
	OrderID       string `json:"orderId"`
	PurchaseToken string `json:"purchaseToken"`
	State         string `json:"state"`
	// Total is what the buyer paid, tax included, in the buyer's currency.
	Total        *Money `json:"total"`
	OrderHistory struct {
		RefundEvent *struct {
			RefundDetails struct {
				Total *Money `json:"total"`
			} `json:"refundDetails"`
		} `json:"refundEvent"`
		PartialRefundEvents []struct {
			State         string `json:"state"`
			RefundDetails struct {
				Total *Money `json:"total"`
			} `json:"refundDetails"`
		} `json:"partialRefundEvents"`
	} `json:"orderHistory"`
}

// Refunds answers the refunds Google Play has paid out on the order: the
// refund in full once there is one, and else every partial refund it has
// processed.
func (o Order) Refunds() []Money {
	if refund := o.OrderHistory.RefundEvent; refund != nil && refund.RefundDetails.Total != nil {
		return []Money{*refund.RefundDetails.Total}
	}
	var refunds []Money
	for _, refund := range o.OrderHistory.PartialRefundEvents {
		if refund.State == partialRefundProcessed && refund.RefundDetails.Total != nil {
			refunds = append(refunds, *refund.RefundDetails.Total)
		}
	}
	return refunds
}

// GetOrder answers the order orderID names in packageName, as
// purchases.products.get names it, or [ErrPurchaseNotFound].
func (c *Client) GetOrder(ctx context.Context, serviceAccountKey []byte, packageName, orderID string) (Order, error) {
	target := fmt.Sprintf("%s/androidpublisher/v3/applications/%s/orders/%s",
		c.endpoint, url.PathEscape(packageName), url.PathEscape(orderID))
	body, err := c.do(ctx, serviceAccountKey, http.MethodGet, target)
	if err != nil {
		return Order{}, err
	}
	var order Order
	if err := json.Unmarshal(body, &order); err != nil {
		return Order{}, fmt.Errorf("googleplay: decode order: %w", err)
	}
	return order, nil
}

// Subscription states of a SubscriptionPurchaseV2.
const (
	SubscriptionStatePending                 = "SUBSCRIPTION_STATE_PENDING"
	SubscriptionStateActive                  = "SUBSCRIPTION_STATE_ACTIVE"
	SubscriptionStatePaused                  = "SUBSCRIPTION_STATE_PAUSED"
	SubscriptionStateInGracePeriod           = "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"
	SubscriptionStateOnHold                  = "SUBSCRIPTION_STATE_ON_HOLD"
	SubscriptionStateCanceled                = "SUBSCRIPTION_STATE_CANCELED"
	SubscriptionStateExpired                 = "SUBSCRIPTION_STATE_EXPIRED"
	SubscriptionStatePendingPurchaseCanceled = "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED"
)

// AcknowledgementStateAcknowledged is a purchase someone has acknowledged.
const AcknowledgementStateAcknowledged = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"

// SubscriptionPurchase is the part of a SubscriptionPurchaseV2 resource a
// subscription's state is decided on.
type SubscriptionPurchase struct {
	SubscriptionState    string `json:"subscriptionState"`
	AcknowledgementState string `json:"acknowledgementState"`
	// LineItems are the products the token subscribes to: one for a plain
	// subscription.
	LineItems []SubscriptionLineItem `json:"lineItems"`
	// TestPurchase is present on a license tester's subscription, which
	// charged nobody.
	TestPurchase *struct{} `json:"testPurchase"`
	// ExternalAccountIdentifiers carries the value the app set on the
	// purchase, which is the intent the subscription was opened with.
	ExternalAccountIdentifiers struct {
		ObfuscatedExternalAccountID string `json:"obfuscatedExternalAccountId"`
	} `json:"externalAccountIdentifiers"`
	// LinkedPurchaseToken is the token of the subscription this one replaced,
	// as a change of plan does; empty for a subscription bought afresh.
	LinkedPurchaseToken string `json:"linkedPurchaseToken"`
}

// SubscriptionLineItem is one product of a subscription purchase.
type SubscriptionLineItem struct {
	ProductID string `json:"productId"`
	// ExpiryTime is when the period paid for ends, in RFC 3339.
	ExpiryTime string `json:"expiryTime"`
	// AutoRenewingPlan is present on a subscription that renews, as opposed to
	// a prepaid one.
	AutoRenewingPlan *AutoRenewingPlan `json:"autoRenewingPlan"`
}

// AutoRenewingPlan is how a renewing subscription renews.
type AutoRenewingPlan struct {
	// AutoRenewEnabled is false once the reader has canceled, which ends the
	// subscription with the period paid for.
	AutoRenewEnabled bool `json:"autoRenewEnabled"`
}

// IsTest reports a license tester's subscription.
func (p SubscriptionPurchase) IsTest() bool {
	return p.TestPurchase != nil
}

// LineItem answers the line item of productID, if the purchase has one.
func (p SubscriptionPurchase) LineItem(productID string) (SubscriptionLineItem, bool) {
	for _, item := range p.LineItems {
		if item.ProductID == productID {
			return item, true
		}
	}
	return SubscriptionLineItem{}, false
}

// GetSubscriptionPurchase answers the subscription token was bought as, in the
// app packageName.
func (c *Client) GetSubscriptionPurchase(ctx context.Context, serviceAccountKey []byte, packageName, token string) (SubscriptionPurchase, error) {
	target := fmt.Sprintf("%s/androidpublisher/v3/applications/%s/purchases/subscriptionsv2/tokens/%s",
		c.endpoint, url.PathEscape(packageName), url.PathEscape(token))
	body, err := c.do(ctx, serviceAccountKey, http.MethodGet, target)
	if err != nil {
		return SubscriptionPurchase{}, err
	}
	var purchase SubscriptionPurchase
	if err := json.Unmarshal(body, &purchase); err != nil {
		return SubscriptionPurchase{}, fmt.Errorf("googleplay: decode subscription purchase: %w", err)
	}
	return purchase, nil
}

// AcknowledgeSubscriptionPurchase acknowledges the subscription token bought
// as productID. Google Play refunds and ends a subscription nobody
// acknowledged within three days of its purchase.
func (c *Client) AcknowledgeSubscriptionPurchase(ctx context.Context, serviceAccountKey []byte, packageName, productID, token string) error {
	target := fmt.Sprintf("%s/androidpublisher/v3/applications/%s/purchases/subscriptions/%s/tokens/%s:acknowledge",
		c.endpoint, url.PathEscape(packageName), url.PathEscape(productID), url.PathEscape(token))
	_, err := c.do(ctx, serviceAccountKey, http.MethodPost, target)
	return err
}

func (c *Client) purchaseURL(packageName, productID, token string) string {
	return fmt.Sprintf("%s/androidpublisher/v3/applications/%s/purchases/products/%s/tokens/%s",
		c.endpoint, url.PathEscape(packageName), url.PathEscape(productID), url.PathEscape(token))
}

func (c *Client) do(ctx context.Context, serviceAccountKey []byte, method, target string) ([]byte, error) {
	httpClient, err := c.httpClient(ctx, serviceAccountKey)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(nil))
	if err != nil {
		return nil, fmt.Errorf("googleplay: build request: %w", err)
	}
	res, err := httpClient.Do(req)
	if err != nil {
		var retrieve *oauth2.RetrieveError
		if errors.As(err, &retrieve) && retrieve.Response != nil &&
			(retrieve.Response.StatusCode == http.StatusBadRequest || retrieve.Response.StatusCode == http.StatusUnauthorized) {
			return nil, ErrUnauthorized
		}
		return nil, fmt.Errorf("googleplay: %s: %w", method, err)
	}
	defer res.Body.Close() //nolint:errcheck
	// Bounded so a misrouted response cannot pull an unbounded body in; a
	// purchase resource is under a kilobyte.
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("googleplay: read response: %w", err)
	}
	switch {
	case res.StatusCode >= 200 && res.StatusCode < 300:
		return body, nil
	// Google Play answers a token it has no purchase for with 400 as readily as
	// with 404, and with 410 once the purchase is gone.
	case res.StatusCode == http.StatusBadRequest, res.StatusCode == http.StatusNotFound, res.StatusCode == http.StatusGone:
		return nil, ErrPurchaseNotFound
	case res.StatusCode == http.StatusUnauthorized, res.StatusCode == http.StatusForbidden:
		return nil, ErrUnauthorized
	default:
		return nil, fmt.Errorf("googleplay: %s answered %d: %s", method, res.StatusCode, strings.TrimSpace(string(body)))
	}
}

func (c *Client) httpClient(ctx context.Context, serviceAccountKey []byte) (*http.Client, error) {
	jwtConfig, err := google.JWTConfigFromJSON(serviceAccountKey, androidPublisherScope)
	if err != nil {
		return nil, ErrInvalidCredentials
	}
	jwtConfig.TokenURL = c.tokenURL
	tokenCtx := context.WithValue(context.WithoutCancel(ctx), oauth2.HTTPClient, &http.Client{Timeout: defaultTimeout})
	httpClient := oauth2.NewClient(tokenCtx, jwtConfig.TokenSource(tokenCtx))
	httpClient.Timeout = defaultTimeout
	return httpClient, nil
}
