// Package payjp is the PAY.JP payment provider on its API v2: a hosted
// Checkout Session per purchase, confirmed by reading back the session its
// notification names and the payment flow that paid for it.
package payjp

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	payjpv2 "github.com/payjp/payjpv2-go"

	"github.com/publira/publira/server/internal/paymentprovider"
)

const (
	// ID is the provider id stored in a tenant's payment settings.
	ID = "payjp"

	// FieldSecretKey and FieldWebhookToken are the credential fields PAY.JP
	// declares.
	FieldSecretKey    = "secret_key"
	FieldWebhookToken = "webhook_token"

	// WebhookTokenHeader is the header PAY.JP sends the account's webhook
	// token in. PAY.JP does not sign the payload itself.
	WebhookTokenHeader = "X-Payjp-Webhook-Token"

	// The metadata keys a Checkout Session carries its purchase in.
	MetadataTenantID  = "tenant_id"
	MetadataUserID    = "user_id"
	MetadataEpisodeID = "episode_id"
	// MetadataVolumeID is present, in place of MetadataEpisodeID, on a
	// checkout of a volume.
	MetadataVolumeID = "volume_id"
	// MetadataSeriesBundleID is present, in place of MetadataEpisodeID, on a
	// checkout of the rest of a series.
	MetadataSeriesBundleID = "series_bundle_id"
	// MetadataCoinPackID is present, in place of MetadataEpisodeID, on a
	// checkout of a pack of coins, and so are MetadataCoins,
	// MetadataBonusCoins, and MetadataCoinExpiryDays, what the pack grants.
	MetadataCoinPackID         = "coin_pack_id"
	MetadataCoins              = "coins"
	MetadataBonusCoins         = "bonus_coins"
	MetadataCoinExpiryDays     = "coin_expiry_days"
	MetadataPrice              = "price"
	MetadataReadingPeriodHours = "reading_period_hours"
	// MetadataKind is absent on a checkout started before an episode had
	// two sales, which sold the permanent copy.
	MetadataKind = "kind"
	// MetadataListPrice and MetadataPromotionCodeID are present together on a
	// checkout the tenant's own promotion code discounted: the price before
	// the discount, and the code. MetadataPrice is the discounted price the
	// session charges, PAY.JP taking no discount of its own.
	MetadataListPrice       = "list_price"
	MetadataPromotionCodeID = "promotion_code_id"

	// MetadataRefundKey is the metadata key a refund of an amount carries the
	// idempotency key it was requested under in.
	MetadataRefundKey = "publira_refund_key"

	// The notification types the purchase flow reads.
	EventCheckoutSessionCompleted = "checkout.session.completed"
	EventRefundCreated            = "refund.created"
	EventRefundUpdated            = "refund.updated"

	// currency is the one currency PAY.JP charges in.
	currency = "JPY"

	// refundPageSize is the most refunds one list request answers.
	refundPageSize = 100
)

// Provider is PAY.JP Checkout on API v2.
type Provider struct {
	baseURL    string
	httpClient payjpv2.HttpRequestDoer
}

// Option configures a [Provider].
type Option func(*Provider)

// WithBaseURL points the provider at another PAY.JP API origin, as a test's
// fake of it.
func WithBaseURL(baseURL string) Option {
	return func(p *Provider) {
		p.baseURL = baseURL
	}
}

// New answers the PAY.JP provider.
func New(options ...Option) *Provider {
	p := &Provider{
		baseURL: payjpv2.DEFAULT_BASE_URL,
		// PAY.JP gives up on a notification after ten seconds, so a read of
		// its API that takes longer has already failed the delivery.
		httpClient: &http.Client{Timeout: 10 * time.Second},
	}
	for _, option := range options {
		option(p)
	}
	return p
}

func (*Provider) Declaration() paymentprovider.Declaration {
	return paymentprovider.Declaration{
		ID:          ID,
		DisplayName: "PAY.JP",
		Fields: []paymentprovider.Field{
			{Name: FieldSecretKey, Secret: true, Required: true},
			{Name: FieldWebhookToken, Secret: true, Required: true},
		},
		SignatureHeader: WebhookTokenHeader,
		Currencies:      []string{currency},
	}
}

func (p *Provider) client(credentials paymentprovider.Credentials) (*payjpv2.ClientWithResponses, error) {
	secretKey := strings.TrimSpace(credentials[FieldSecretKey])
	if secretKey == "" {
		return nil, errors.New("payjp secret key is not configured")
	}
	return payjpv2.NewPayjpClientWithResponses(secretKey, payjpv2.WithBaseURL(p.baseURL), payjpv2.WithHTTPClient(p.httpClient))
}

func (p *Provider) StartCheckout(ctx context.Context, credentials paymentprovider.Credentials, req paymentprovider.CheckoutRequest) (string, error) {
	client, err := p.client(credentials)
	if err != nil {
		return "", err
	}
	metadata, err := sessionMetadata(req.Purchase)
	if err != nil {
		return "", err
	}
	successURL, err := withReturnKey(req.SuccessURL, req.IdempotencyKey)
	if err != nil {
		return "", err
	}
	// PAY.JP Checkout takes no discount, so a checkout that has one charges
	// each line the part of the price it accounts for once the discount is
	// spread over them.
	lines := req.LineItems
	if len(lines) == 0 {
		lines = []paymentprovider.LineItem{{Name: req.LineItemName, DiscountedPrice: req.Purchase.Price}}
	}
	lineItems := make([]payjpv2.LineItemRequest, 0, len(lines))
	for _, line := range lines {
		lineItems = append(lineItems, payjpv2.LineItemRequest{
			PriceData: &payjpv2.PriceDataRequest{
				Currency:    payjpv2.Currency(strings.ToLower(req.Purchase.Currency)),
				ProductData: &payjpv2.ProductDataRequest{Name: line.Name},
				UnitAmount:  int(line.DiscountedPrice),
			},
			Quantity: 1,
		})
	}
	threeDSecure := payjpv2.RequestThreeDSecureAny
	body := payjpv2.CheckoutSessionCreateRequest{
		Mode:       payjpv2.CheckoutSessionModePayment,
		SuccessUrl: &successURL,
		CancelUrl:  &req.CancelURL,
		LineItems:  &lineItems,
		Metadata:   &metadata,
		// Cards are the method the Japanese card industry's guideline
		// requires 3-D Secure on, and the only one this checkout offers.
		PaymentMethodTypes: &[]payjpv2.PaymentMethodTypes{payjpv2.PaymentMethodTypesCard},
		PaymentMethodOptions: &payjpv2.CheckoutSessionPaymentMethodOptionsRequest{
			Card: &payjpv2.CheckoutSessionPaymentMethodOptionsCardRequest{RequestThreeDSecure: &threeDSecure},
		},
	}
	res, err := payjpv2.Extract(client.CreateCheckoutSessionWithResponse(ctx, body, payjpv2.WithIdempotencyKey(req.IdempotencyKey)))
	if err != nil {
		return "", err
	}
	if res.Result == nil || strings.TrimSpace(res.Result.Url) == "" {
		return "", errors.New("payjp returned an empty Checkout URL")
	}
	return res.Result.Url, nil
}

// withReturnKey names the checkout in the URL the reader returns to, which the
// storefront reads as `session_id` to key its first read after payment apart
// from the locked one cached before checkout. PAY.JP has no placeholder for the
// session's id, so the value comes from the idempotency key, which keeps a
// retried request identical.
func withReturnKey(successURL, idempotencyKey string) (string, error) {
	parsed, err := url.Parse(successURL)
	if err != nil {
		return "", fmt.Errorf("parse success URL: %w", err)
	}
	sum := sha256.Sum256([]byte(idempotencyKey))
	query := parsed.Query()
	query.Set("session_id", hex.EncodeToString(sum[:16]))
	parsed.RawQuery = query.Encode()
	return parsed.String(), nil
}

func sessionMetadata(purchase paymentprovider.Purchase) (map[string]payjpv2.CheckoutSessionCreateRequest_Metadata_AdditionalProperties, error) {
	values := map[string]string{
		MetadataTenantID: purchase.TenantID.String(),
		MetadataUserID:   purchase.ReaderID.String(),
		MetadataPrice:    strconv.FormatInt(int64(purchase.Price), 10),
	}
	switch {
	case purchase.VolumeID != uuid.Nil:
		values[MetadataVolumeID] = purchase.VolumeID.String()
	case purchase.SeriesBundleID != uuid.Nil:
		values[MetadataSeriesBundleID] = purchase.SeriesBundleID.String()
	case purchase.CoinPackID != uuid.Nil:
		values[MetadataCoinPackID] = purchase.CoinPackID.String()
		values[MetadataCoins] = strconv.FormatInt(int64(purchase.Coins), 10)
		values[MetadataBonusCoins] = strconv.FormatInt(int64(purchase.BonusCoins), 10)
		values[MetadataCoinExpiryDays] = strconv.FormatInt(int64(purchase.CoinExpiryDays), 10)
	default:
		values[MetadataEpisodeID] = purchase.EpisodeID.String()
	}
	if purchase.ReadingPeriodHours > 0 {
		values[MetadataReadingPeriodHours] = strconv.FormatInt(int64(purchase.ReadingPeriodHours), 10)
	}
	if purchase.Kind != "" {
		values[MetadataKind] = string(purchase.Kind)
	}
	if purchase.PromotionCodeID != uuid.Nil {
		values[MetadataListPrice] = strconv.FormatInt(int64(purchase.ListPrice), 10)
		values[MetadataPromotionCodeID] = purchase.PromotionCodeID.String()
	}
	metadata := make(map[string]payjpv2.CheckoutSessionCreateRequest_Metadata_AdditionalProperties, len(values))
	for key, value := range values {
		var property payjpv2.CheckoutSessionCreateRequest_Metadata_AdditionalProperties
		if err := property.FromCheckoutSessionCreateRequestMetadata0(value); err != nil {
			return nil, fmt.Errorf("encode %s metadata: %w", key, err)
		}
		metadata[key] = property
	}
	return metadata, nil
}

// notification is the envelope every PAY.JP notification arrives in; data is
// the object the event is about.
type notification struct {
	ID   string          `json:"id"`
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

func (p *Provider) ParseNotification(ctx context.Context, payload []byte, headers http.Header, credentials paymentprovider.Credentials) (paymentprovider.Event, error) {
	token := credentials[FieldWebhookToken]
	if token == "" || subtle.ConstantTimeCompare([]byte(headers.Get(WebhookTokenHeader)), []byte(token)) != 1 {
		return nil, paymentprovider.ErrInvalidSignature
	}
	var event notification
	if err := json.Unmarshal(payload, &event); err != nil {
		return nil, fmt.Errorf("%w: event: %v", paymentprovider.ErrMalformedNotification, err)
	}
	switch event.Type {
	case EventCheckoutSessionCompleted:
		return p.purchaseCompletedEvent(ctx, credentials, event)
	case EventRefundCreated, EventRefundUpdated:
		return p.refundedEvent(ctx, credentials, event)
	default:
		return paymentprovider.Ignored{ID: event.ID, Type: event.Type}, nil
	}
}

func (p *Provider) purchaseCompletedEvent(ctx context.Context, credentials paymentprovider.Credentials, event notification) (paymentprovider.Event, error) {
	var notified struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(event.Data, &notified); err != nil {
		return nil, fmt.Errorf("%w: checkout session: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if strings.TrimSpace(notified.ID) == "" {
		return nil, fmt.Errorf("%w: the checkout session names no id", paymentprovider.ErrMalformedNotification)
	}

	// The notification is authenticated by a token alone, so it is trusted
	// for the id of the session it reports and nothing else: the session's
	// purchase, the payment flow that paid for it, and whether it was made in
	// test mode are all read back from the API.
	client, err := p.client(credentials)
	if err != nil {
		return nil, err
	}
	sessionRes, err := payjpv2.Extract(client.GetCheckoutSessionWithResponse(ctx, notified.ID))
	if err != nil {
		return nil, apiError("checkout session", err)
	}
	session := sessionRes.Result
	if session == nil {
		return nil, errors.New("payjp returned no checkout session")
	}
	metadata := make(map[string]json.RawMessage, len(session.Metadata))
	for key, value := range session.Metadata {
		raw, err := value.MarshalJSON()
		if err != nil {
			return nil, fmt.Errorf("%w: %s metadata: %v", paymentprovider.ErrMalformedNotification, key, err)
		}
		metadata[key] = raw
	}
	// A session something else on the tenant's account started names no
	// tenant, and is acknowledged rather than refused into retries. One that
	// names a tenant is this integration's, and metadata of it that does not
	// read is refused.
	if _, ok := metadata[MetadataTenantID]; !ok {
		return paymentprovider.Ignored{ID: event.ID, Type: event.Type}, nil
	}
	purchase, err := parsePurchaseMetadata(metadata)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if session.PaymentFlowId == nil || strings.TrimSpace(*session.PaymentFlowId) == "" {
		return nil, fmt.Errorf("%w: the checkout session names no payment flow", paymentprovider.ErrMalformedNotification)
	}

	res, err := payjpv2.Extract(client.GetPaymentFlowWithResponse(ctx, *session.PaymentFlowId))
	if err != nil {
		return nil, apiError("payment flow", err)
	}
	flow := res.Result
	if flow == nil {
		return nil, errors.New("payjp returned no payment flow")
	}
	switch flow.Status {
	case payjpv2.PaymentFlowStatusSucceeded:
	case payjpv2.PaymentFlowStatusProcessing, payjpv2.PaymentFlowStatusRequiresCapture:
		// Failing the delivery has PAY.JP retry it once the payment settles.
		return nil, fmt.Errorf("payment flow %s has not settled: %s", flow.Id, flow.Status)
	default:
		return paymentprovider.Ignored{ID: event.ID, Type: event.Type}, nil
	}
	if flow.AmountReceived == nil || *flow.AmountReceived != int(purchase.Price) {
		return nil, fmt.Errorf("%w: the payment flow was not paid the purchase's price", paymentprovider.ErrMalformedNotification)
	}
	purchase.Currency = strings.ToUpper(string(flow.Currency))
	// A PAY.JP checkout takes no promotion code, so the reader paid the price
	// the flow was just checked against.
	return paymentprovider.PurchaseCompleted{
		ID:         event.ID,
		CheckoutID: session.Id,
		PaymentID:  flow.Id,
		Purchase:   purchase,
		AmountPaid: purchase.Price,
		Test:       !flow.Livemode,
	}, nil
}

func (p *Provider) refundedEvent(ctx context.Context, credentials paymentprovider.Credentials, event notification) (paymentprovider.Event, error) {
	var refund struct {
		ID            string `json:"id"`
		PaymentFlowID string `json:"payment_flow_id"`
		Status        string `json:"status"`
	}
	if err := json.Unmarshal(event.Data, &refund); err != nil {
		return nil, fmt.Errorf("%w: refund: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if strings.TrimSpace(refund.PaymentFlowID) == "" {
		return nil, fmt.Errorf("%w: the refund names no payment flow", paymentprovider.ErrMalformedNotification)
	}
	// A refund the notification says failed is confirmed with the API, as
	// everything else the notification says is, before it reopens anything.
	failed := false
	refundKey := ""
	if refundFailed(payjpv2.PaymentRefundStatus(refund.Status)) {
		client, err := p.client(credentials)
		if err != nil {
			return nil, err
		}
		res, err := payjpv2.Extract(client.GetPaymentRefundWithResponse(ctx, refund.ID))
		if err != nil {
			return nil, apiError("refund", err)
		}
		if res.Result == nil {
			return nil, errors.New("payjp returned no refund")
		}
		failed = res.Result.PaymentFlowId == refund.PaymentFlowID && refundFailed(res.Result.Status)
		refundKey = refundKeyOf(*res.Result)
	}

	// A refund notification carries that refund's amount alone, and the
	// purchase flow records the total refunded on the payment.
	total, _, err := p.refundedTotal(ctx, credentials, refund.PaymentFlowID, "")
	if err != nil {
		return nil, apiError("payment flow refunds", err)
	}
	if failed {
		return paymentprovider.RefundFailed{
			ID:             event.ID,
			PaymentID:      refund.PaymentFlowID,
			AmountRefunded: total,
			Currency:       currency,
			RefundKey:      refundKey,
		}, nil
	}
	if total == 0 {
		return paymentprovider.Ignored{ID: event.ID, Type: event.Type}, nil
	}
	return paymentprovider.Refunded{
		ID:             event.ID,
		PaymentID:      refund.PaymentFlowID,
		AmountRefunded: total,
		// A refund names no currency, and is in the payment's, which is the
		// one PAY.JP charges in.
		Currency: currency,
	}, nil
}

// refundedTotal answers what has been refunded on the payment flow, and the
// refund of it that carries refundKey under MetadataRefundKey, or nil when
// none does or refundKey is empty.
func (p *Provider) refundedTotal(ctx context.Context, credentials paymentprovider.Credentials, paymentFlowID, refundKey string) (int64, *payjpv2.PaymentRefundResponse, error) {
	client, err := p.client(credentials)
	if err != nil {
		return 0, nil, err
	}
	var total int64
	var made *payjpv2.PaymentRefundResponse
	params := &payjpv2.GetPaymentFlowRefundsParams{Limit: new(refundPageSize)}
	for {
		res, err := payjpv2.Extract(client.GetPaymentFlowRefundsWithResponse(ctx, paymentFlowID, params))
		if err != nil {
			return 0, nil, err
		}
		if res.Result == nil {
			return 0, nil, errors.New("payjp returned no refund list")
		}
		for _, refund := range res.Result.Data {
			if refund.Status == payjpv2.PaymentRefundStatusSucceeded {
				total += int64(refund.Amount)
			}
			if refundKey != "" && made == nil && refundCarriesKey(refund, refundKey) {
				made = &refund
			}
		}
		if !res.Result.HasMore || len(res.Result.Data) == 0 {
			return total, made, nil
		}
		last := res.Result.Data[len(res.Result.Data)-1].Id
		params.StartingAfter = &last
	}
}

// refundCarriesKey reports whether refund was made under refundKey.
func refundCarriesKey(refund payjpv2.PaymentRefundResponse, refundKey string) bool {
	return refundKeyOf(refund) == refundKey
}

// refundKeyOf answers the key refund carries under MetadataRefundKey, or an
// empty one when it carries none.
func refundKeyOf(refund payjpv2.PaymentRefundResponse) string {
	value, ok := refund.Metadata[MetadataRefundKey]
	if !ok {
		return ""
	}
	key, err := value.AsPaymentRefundResponseMetadata0()
	if err != nil {
		return ""
	}
	return key
}

// Refund refunds what the payment flow has received and not yet refunded.
// PAY.JP refunds the whole amount received when none is named, which a flow
// refunded in part already would refuse, so the remainder is named instead.
func (p *Provider) Refund(ctx context.Context, credentials paymentprovider.Credentials, req paymentprovider.RefundRequest) (bool, error) {
	client, err := p.client(credentials)
	if err != nil {
		return false, err
	}
	res, err := payjpv2.Extract(client.GetPaymentFlowWithResponse(ctx, req.PaymentID))
	if err != nil {
		return false, refundError("payment flow", err)
	}
	if res.Result == nil {
		return false, errors.New("payjp returned no payment flow")
	}
	if res.Result.AmountReceived == nil {
		return false, fmt.Errorf("%w: the payment flow has received nothing", paymentprovider.ErrRefundRefused)
	}
	refunded, made, err := p.refundedTotal(ctx, credentials, req.PaymentID, refundKeyFor(req))
	if err != nil {
		return false, refundError("payment flow refunds", err)
	}
	// PAY.JP forgets an idempotency key in time. A refund of the rest sent
	// again after that finds nothing left to refund, but an amount would be
	// refunded a second time, so the refund the key made is looked up by the
	// key it carries before one is made.
	if made != nil {
		if refundFailed(made.Status) {
			return false, fmt.Errorf("%w: the refund is %s", paymentprovider.ErrRefundRefused, made.Status)
		}
		return true, nil
	}
	remaining := *res.Result.AmountReceived - int(refunded)
	if remaining <= 0 {
		return false, nil
	}
	// The amount is part of the key: a retry that finds the same remainder
	// is the same request, and one that finds a refund made in between asks
	// for less, which PAY.JP would refuse under a key it has seen. An amount
	// staff named stays the same however much a retry finds left, so its
	// retry is the same request even after the first has gone through, and
	// one above what is left is PAY.JP's to refuse.
	amount := remaining
	if req.Amount > 0 {
		amount = int(req.Amount)
	}
	idempotencyKey := req.IdempotencyKey + ":" + strconv.Itoa(amount)
	body := payjpv2.PaymentRefundCreateRequest{PaymentFlowId: req.PaymentID, Amount: &amount}
	if key := refundKeyFor(req); key != "" {
		var value payjpv2.PaymentRefundCreateRequest_Metadata_AdditionalProperties
		if err := value.FromPaymentRefundCreateRequestMetadata0(key); err != nil {
			return false, err
		}
		body.Metadata = &map[string]payjpv2.PaymentRefundCreateRequest_Metadata_AdditionalProperties{MetadataRefundKey: value}
	}
	created, err := payjpv2.Extract(client.CreatePaymentRefundWithResponse(ctx, body, payjpv2.WithIdempotencyKey(idempotencyKey)))
	if err != nil {
		return false, refundError("payment refund", err)
	}
	if created.Result != nil && refundFailed(created.Result.Status) {
		return false, fmt.Errorf("%w: the refund is %s", paymentprovider.ErrRefundRefused, created.Result.Status)
	}
	return true, nil
}

func (p *Provider) RefundMade(ctx context.Context, credentials paymentprovider.Credentials, paymentID, refundKey string) (bool, error) {
	_, made, err := p.refundedTotal(ctx, credentials, paymentID, refundKey)
	if err != nil {
		return false, fmt.Errorf("list payment flow refunds: %w", err)
	}
	return made != nil && !refundFailed(made.Status), nil
}

// refundKeyFor answers the key a refund of req carries under
// MetadataRefundKey: its idempotency key for a refund of an amount, and none
// for a refund of the rest.
func refundKeyFor(req paymentprovider.RefundRequest) string {
	if req.Amount > 0 {
		return req.IdempotencyKey
	}
	return ""
}

// refundFailed reports a refund status that returns nothing to the reader.
func refundFailed(status payjpv2.PaymentRefundStatus) bool {
	return status == payjpv2.PaymentRefundStatusFailed || status == payjpv2.PaymentRefundStatusCanceled
}

// listPageSize is how many payment flows or refunds ListTransactions reads
// at a time, the most the API answers.
const listPageSize = 100

// ListTransactions reads the account's payment flows of the period, and the
// refunds made since it began, which are every refund those flows can have.
// Both lists come newest first, so each is read until it reaches what was
// made before the period.
func (p *Provider) ListTransactions(ctx context.Context, credentials paymentprovider.Credentials, from, to time.Time, _ []paymentprovider.StartedCheckout) ([]paymentprovider.Transaction, error) {
	client, err := p.client(credentials)
	if err != nil {
		return nil, err
	}
	var transactions []paymentprovider.Transaction
	flows := &payjpv2.GetAllPaymentFlowsParams{Limit: new(listPageSize)}
	for {
		res, err := payjpv2.Extract(client.GetAllPaymentFlowsWithResponse(ctx, flows))
		if err != nil {
			return nil, listError("payment flows", err)
		}
		if res.Result == nil {
			return nil, errors.New("payjp returned no payment flow list")
		}
		older := false
		for _, flow := range res.Result.Data {
			if flow.CreatedAt.Before(from) {
				older = true
				continue
			}
			if !flow.CreatedAt.Before(to) || flow.Status != payjpv2.PaymentFlowStatusSucceeded || flow.AmountReceived == nil {
				continue
			}
			transactions = append(transactions, paymentprovider.Transaction{
				PaymentID: flow.Id,
				Amount:    int64(*flow.AmountReceived),
				Currency:  strings.ToUpper(string(flow.Currency)),
				Test:      !flow.Livemode,
				Created:   flow.CreatedAt.UTC(),
			})
		}
		if older || !res.Result.HasMore || len(res.Result.Data) == 0 {
			break
		}
		last := res.Result.Data[len(res.Result.Data)-1].Id
		flows.StartingAfter = &last
	}

	refunded := map[string]int64{}
	refunds := &payjpv2.GetAllPaymentRefundsParams{Limit: new(listPageSize)}
	for {
		res, err := payjpv2.Extract(client.GetAllPaymentRefundsWithResponse(ctx, refunds))
		if err != nil {
			return nil, listError("refunds", err)
		}
		if res.Result == nil {
			return nil, errors.New("payjp returned no refund list")
		}
		older := false
		for _, refund := range res.Result.Data {
			if refund.CreatedAt.Before(from) {
				older = true
				continue
			}
			if refund.Status == payjpv2.PaymentRefundStatusSucceeded {
				refunded[refund.PaymentFlowId] += int64(refund.Amount)
			}
		}
		if older || !res.Result.HasMore || len(res.Result.Data) == 0 {
			break
		}
		last := res.Result.Data[len(res.Result.Data)-1].Id
		refunds.StartingAfter = &last
	}
	for i := range transactions {
		transactions[i].AmountRefunded = refunded[transactions[i].PaymentID]
	}
	slices.SortStableFunc(transactions, func(a, b paymentprovider.Transaction) int {
		return a.Created.Compare(b.Created)
	})
	return transactions, nil
}

// listError reads an error the API answered a list with as what
// ListTransactions reports.
func listError(object string, err error) error {
	var apiErr *payjpv2.APIError
	if errors.As(err, &apiErr) && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
		return fmt.Errorf("%w: %s: %v", paymentprovider.ErrCredentialsRefused, object, err)
	}
	return fmt.Errorf("list %s: %w", object, err)
}

// refundError reads an error the API answered a request of a refund with as
// what Refund reports.
func refundError(object string, err error) error {
	var apiErr *payjpv2.APIError
	if errors.As(err, &apiErr) {
		if refusal := paymentprovider.RefundRefusal(apiErr.StatusCode, false); refusal != nil {
			return fmt.Errorf("%w: %s: %v", refusal, object, err)
		}
	}
	return fmt.Errorf("%s: %w", object, err)
}

// apiError reads an object the API does not have under the tenant's key as a
// notification that is not the tenant's, which no retry can change.
func apiError(object string, err error) error {
	var apiErr *payjpv2.APIError
	if errors.As(err, &apiErr) && apiErr.IsNotFound() {
		return fmt.Errorf("%w: the %s is not found", paymentprovider.ErrMalformedNotification, object)
	}
	return fmt.Errorf("read %s: %w", object, err)
}

func parsePurchaseMetadata(metadata map[string]json.RawMessage) (paymentprovider.Purchase, error) {
	value := func(key string) (string, bool) {
		raw, ok := metadata[key]
		if !ok {
			return "", false
		}
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return "", false
		}
		return s, true
	}
	parseID := func(key string) (uuid.UUID, error) {
		s, _ := value(key)
		id, err := uuid.Parse(s)
		if err != nil {
			return uuid.Nil, fmt.Errorf("invalid %s metadata: %w", key, err)
		}
		return id, nil
	}
	tenantID, err := parseID(MetadataTenantID)
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	userID, err := parseID(MetadataUserID)
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	// A checkout sells one of an episode, a volume, a series bundle, and a
	// pack of coins, and one started before volumes existed names an episode.
	var episodeID, volumeID, seriesBundleID, coinPackID uuid.UUID
	_, sellsVolume := metadata[MetadataVolumeID]
	_, sellsSeriesBundle := metadata[MetadataSeriesBundleID]
	_, sellsCoinPack := metadata[MetadataCoinPackID]
	_, sellsEpisode := metadata[MetadataEpisodeID]
	switch {
	case countTrue(sellsVolume, sellsSeriesBundle, sellsCoinPack, sellsEpisode) > 1:
		return paymentprovider.Purchase{}, errors.New("metadata names more than one of an episode, a volume, a series bundle, and a coin pack")
	case sellsVolume:
		volumeID, err = parseID(MetadataVolumeID)
	case sellsSeriesBundle:
		seriesBundleID, err = parseID(MetadataSeriesBundleID)
	case sellsCoinPack:
		coinPackID, err = parseID(MetadataCoinPackID)
	default:
		episodeID, err = parseID(MetadataEpisodeID)
	}
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	priceValue, _ := value(MetadataPrice)
	price, err := strconv.ParseInt(priceValue, 10, 32)
	if err != nil || price <= 0 {
		return paymentprovider.Purchase{}, errors.New("invalid price metadata")
	}
	readingPeriodHours := int64(0)
	if hours, ok := value(MetadataReadingPeriodHours); ok {
		readingPeriodHours, err = strconv.ParseInt(hours, 10, 32)
		if err != nil || readingPeriodHours < 0 {
			return paymentprovider.Purchase{}, errors.New("invalid reading period metadata")
		}
	} else if _, present := metadata[MetadataReadingPeriodHours]; present {
		return paymentprovider.Purchase{}, errors.New("invalid reading period metadata")
	}
	kindValue, ok := value(MetadataKind)
	if _, present := metadata[MetadataKind]; present && !ok {
		return paymentprovider.Purchase{}, errors.New("invalid kind metadata")
	}
	kind, err := paymentprovider.ParseKind(kindValue, readingPeriodHours)
	if err != nil {
		return paymentprovider.Purchase{}, fmt.Errorf("invalid kind metadata: %w", err)
	}
	if sellsVolume {
		if err := paymentprovider.CheckVolumeSale(kind, readingPeriodHours); err != nil {
			return paymentprovider.Purchase{}, fmt.Errorf("invalid volume metadata: %w", err)
		}
	}
	if sellsSeriesBundle {
		if err := paymentprovider.CheckSeriesBundleSale(kind, readingPeriodHours); err != nil {
			return paymentprovider.Purchase{}, fmt.Errorf("invalid series bundle metadata: %w", err)
		}
	}
	listPrice, promotionCodeID, err := parsePromotionCodeMetadata(metadata, value, price, (sellsVolume || sellsEpisode) && kind != paymentprovider.KindTip)
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	var coins, bonusCoins, expiryDays int64
	if sellsCoinPack {
		parseCount := func(key string) (int64, error) {
			s, _ := value(key)
			n, err := strconv.ParseInt(s, 10, 32)
			if err != nil {
				return 0, fmt.Errorf("invalid %s metadata: %w", key, err)
			}
			return n, nil
		}
		if coins, err = parseCount(MetadataCoins); err != nil {
			return paymentprovider.Purchase{}, err
		}
		if bonusCoins, err = parseCount(MetadataBonusCoins); err != nil {
			return paymentprovider.Purchase{}, err
		}
		if expiryDays, err = parseCount(MetadataCoinExpiryDays); err != nil {
			return paymentprovider.Purchase{}, err
		}
		if err := paymentprovider.CheckCoinPackSale(kind, readingPeriodHours, coins, bonusCoins, expiryDays); err != nil {
			return paymentprovider.Purchase{}, fmt.Errorf("invalid coin pack metadata: %w", err)
		}
	}
	return paymentprovider.Purchase{
		TenantID:           tenantID,
		ReaderID:           userID,
		EpisodeID:          episodeID,
		VolumeID:           volumeID,
		SeriesBundleID:     seriesBundleID,
		CoinPackID:         coinPackID,
		Coins:              int32(coins),
		BonusCoins:         int32(bonusCoins),
		CoinExpiryDays:     int32(expiryDays),
		Kind:               kind,
		Price:              int32(price),
		ListPrice:          listPrice,
		PromotionCodeID:    promotionCodeID,
		ReadingPeriodHours: int32(readingPeriodHours),
	}, nil
}

// parsePromotionCodeMetadata reads the tenant's promotion code a checkout was
// discounted by, and the price before it, which a checkout carries together
// or not at all, through value, which reads one metadata string. A code
// applies to the sale of an episode or a volume alone, never to a tip, and
// never raises a price.
func parsePromotionCodeMetadata(metadata map[string]json.RawMessage, value func(string) (string, bool), price int64, takesCodes bool) (int32, uuid.UUID, error) {
	_, hasCode := metadata[MetadataPromotionCodeID]
	_, hasList := metadata[MetadataListPrice]
	if !hasCode && !hasList {
		return 0, uuid.Nil, nil
	}
	codeValue, codeOK := value(MetadataPromotionCodeID)
	listValue, listOK := value(MetadataListPrice)
	if !codeOK || !listOK || !takesCodes {
		return 0, uuid.Nil, errors.New("invalid promotion code metadata")
	}
	codeID, err := uuid.Parse(codeValue)
	if err != nil || codeID == uuid.Nil {
		return 0, uuid.Nil, errors.New("invalid promotion code metadata")
	}
	listPrice, err := strconv.ParseInt(listValue, 10, 32)
	if err != nil || listPrice < price {
		return 0, uuid.Nil, errors.New("invalid list price metadata")
	}
	return int32(listPrice), codeID, nil
}

func countTrue(values ...bool) int {
	n := 0
	for _, value := range values {
		if value {
			n++
		}
	}
	return n
}
