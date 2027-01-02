package stripe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	stripego "github.com/stripe/stripe-go/v87"

	"github.com/publira/publira/server/internal/paymentprovider"
)

// MetadataPlanID is the metadata key a subscription checkout carries its plan
// in, beside [paymentprovider.MetadataTenantID] and
// [paymentprovider.MetadataUserID]. The session and the subscription it starts
// carry the same three, so every notification about the subscription names
// whose it is.
const MetadataPlanID = "subscription_plan_id"

// MetadataPriceID is the metadata key a subscription checkout carries the
// Price it was started at in, beside MetadataPlanID: the plan billed at that
// Price then, which staff may since have handed to another plan.
const MetadataPriceID = "subscription_price_id"

// DescribePrice reads a Price. Only a Price that bills one fixed amount every
// period describes a plan, so one that bills once, by tiers, by usage, or at an
// amount the customer chooses is answered as
// [paymentprovider.ErrPriceNotFound], as one the account does not hold is.
func (p *Provider) DescribePrice(ctx context.Context, credentials paymentprovider.Credentials, priceID string) (paymentprovider.Price, error) {
	client, err := p.client(credentials)
	if err != nil {
		return paymentprovider.Price{}, err
	}
	price, err := client.V1Prices.Retrieve(ctx, priceID, &stripego.PriceRetrieveParams{})
	if err != nil {
		var stripeErr *stripego.Error
		if errors.As(err, &stripeErr) && stripeErr.Code == stripego.ErrorCodeResourceMissing {
			return paymentprovider.Price{}, paymentprovider.ErrPriceNotFound
		}
		return paymentprovider.Price{}, fmt.Errorf("read price: %w", err)
	}
	if price.Type != stripego.PriceTypeRecurring || price.Recurring == nil ||
		price.Recurring.UsageType == stripego.PriceRecurringUsageTypeMetered ||
		price.BillingScheme == stripego.PriceBillingSchemeTiered ||
		price.CustomUnitAmount != nil {
		return paymentprovider.Price{}, fmt.Errorf("%w: the price is not one fixed amount every period", paymentprovider.ErrPriceNotFound)
	}
	interval := paymentprovider.Interval(price.Recurring.Interval)
	switch interval {
	case paymentprovider.IntervalDay, paymentprovider.IntervalWeek, paymentprovider.IntervalMonth, paymentprovider.IntervalYear:
	default:
		return paymentprovider.Price{}, fmt.Errorf("price bills every %q, which is no interval this provider knows", price.Recurring.Interval)
	}
	return paymentprovider.Price{
		ID:            price.ID,
		Active:        price.Active,
		Amount:        price.UnitAmount,
		Currency:      strings.ToUpper(string(price.Currency)),
		Interval:      interval,
		IntervalCount: price.Recurring.IntervalCount,
	}, nil
}

// StartSubscriptionCheckout starts a Checkout Session in subscription mode.
// The reader may enter one of the tenant's promotion codes, as on a checkout
// of an episode. A [paymentprovider.SubscriptionCheckoutRequest.CustomerID] the
// account does not hold is answered as [paymentprovider.ErrCustomerNotFound].
func (p *Provider) StartSubscriptionCheckout(ctx context.Context, credentials paymentprovider.Credentials, req paymentprovider.SubscriptionCheckoutRequest) (paymentprovider.SubscriptionCheckout, error) {
	client, err := p.client(credentials)
	if err != nil {
		return paymentprovider.SubscriptionCheckout{}, err
	}
	successURL, err := withSessionID(req.SuccessURL)
	if err != nil {
		return paymentprovider.SubscriptionCheckout{}, err
	}
	metadata := map[string]string{
		paymentprovider.MetadataTenantID: req.TenantID.String(),
		paymentprovider.MetadataUserID:   req.ReaderID.String(),
		MetadataPlanID:                   req.PlanID.String(),
		MetadataPriceID:                  req.PriceID,
	}
	params := &stripego.CheckoutSessionCreateParams{
		AllowPromotionCodes: stripego.Bool(true),
		CancelURL:           stripego.String(req.CancelURL),
		LineItems: []*stripego.CheckoutSessionCreateLineItemParams{{
			Price:    stripego.String(req.PriceID),
			Quantity: stripego.Int64(1),
		}},
		Metadata:         metadata,
		Mode:             stripego.String(string(stripego.CheckoutSessionModeSubscription)),
		SubscriptionData: &stripego.CheckoutSessionCreateSubscriptionDataParams{Metadata: metadata},
		SuccessURL:       stripego.String(successURL),
	}
	if req.CustomerID != "" {
		params.Customer = stripego.String(req.CustomerID)
	}
	params.SetIdempotencyKey(req.IdempotencyKey)
	session, err := client.V1CheckoutSessions.Create(ctx, params)
	if err != nil {
		var stripeErr *stripego.Error
		if req.CustomerID != "" && errors.As(err, &stripeErr) &&
			stripeErr.Code == stripego.ErrorCodeResourceMissing && stripeErr.Param == "customer" {
			return paymentprovider.SubscriptionCheckout{}, fmt.Errorf("%w: %s", paymentprovider.ErrCustomerNotFound, stripeErr.Msg)
		}
		return paymentprovider.SubscriptionCheckout{}, err
	}
	if strings.TrimSpace(session.ID) == "" || strings.TrimSpace(session.URL) == "" {
		return paymentprovider.SubscriptionCheckout{}, errors.New("stripe returned a Checkout Session with no id or URL")
	}
	return subscriptionCheckout(session), nil
}

// GetSubscriptionCheckout reads a Checkout Session. Stripe answers one of
// another account, or of the other mode, as missing, as it answers an id it
// never issued, and each is answered as [paymentprovider.ErrCheckoutNotFound].
func (p *Provider) GetSubscriptionCheckout(ctx context.Context, credentials paymentprovider.Credentials, checkoutID string) (paymentprovider.SubscriptionCheckout, error) {
	client, err := p.client(credentials)
	if err != nil {
		return paymentprovider.SubscriptionCheckout{}, err
	}
	session, err := client.V1CheckoutSessions.Retrieve(ctx, checkoutID, &stripego.CheckoutSessionRetrieveParams{})
	if err != nil {
		var stripeErr *stripego.Error
		if errors.As(err, &stripeErr) && stripeErr.Code == stripego.ErrorCodeResourceMissing {
			return paymentprovider.SubscriptionCheckout{}, fmt.Errorf("%w: %s", paymentprovider.ErrCheckoutNotFound, stripeErr.Msg)
		}
		return paymentprovider.SubscriptionCheckout{}, fmt.Errorf("read checkout session: %w", err)
	}
	return subscriptionCheckout(session), nil
}

// ExpireSubscriptionCheckout expires an open Checkout Session. Stripe refuses
// one that is not open any more, which is answered as
// [paymentprovider.ErrCheckoutNotOpen] for the caller to read it again.
func (p *Provider) ExpireSubscriptionCheckout(ctx context.Context, credentials paymentprovider.Credentials, checkoutID string) error {
	client, err := p.client(credentials)
	if err != nil {
		return err
	}
	_, err = client.V1CheckoutSessions.Expire(ctx, checkoutID, &stripego.CheckoutSessionExpireParams{})
	var stripeErr *stripego.Error
	if errors.As(err, &stripeErr) && stripeErr.Type == stripego.ErrorTypeInvalidRequest &&
		stripeErr.HTTPStatusCode == http.StatusBadRequest {
		return fmt.Errorf("%w: %s", paymentprovider.ErrCheckoutNotOpen, stripeErr.Msg)
	}
	if err != nil {
		return fmt.Errorf("expire checkout session: %w", err)
	}
	return nil
}

func subscriptionCheckout(session *stripego.CheckoutSession) paymentprovider.SubscriptionCheckout {
	checkout := paymentprovider.SubscriptionCheckout{ID: session.ID}
	switch session.Status {
	case stripego.CheckoutSessionStatusComplete:
		checkout.Status = paymentprovider.SubscriptionCheckoutComplete
	case stripego.CheckoutSessionStatusExpired:
		checkout.Status = paymentprovider.SubscriptionCheckoutExpired
	default:
		checkout.Status = paymentprovider.SubscriptionCheckoutOpen
		checkout.URL = session.URL
	}
	if session.Subscription != nil {
		checkout.SubscriptionID = session.Subscription.ID
	}
	return checkout
}

// StartBillingPortal opens a session of Stripe's customer portal, configured
// in the tenant's own Stripe Dashboard.
func (p *Provider) StartBillingPortal(ctx context.Context, credentials paymentprovider.Credentials, req paymentprovider.BillingPortalRequest) (string, error) {
	client, err := p.client(credentials)
	if err != nil {
		return "", err
	}
	session, err := client.V1BillingPortalSessions.Create(ctx, &stripego.BillingPortalSessionCreateParams{
		Customer:  stripego.String(req.CustomerID),
		ReturnURL: stripego.String(req.ReturnURL),
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(session.URL) == "" {
		return "", errors.New("stripe returned an empty billing portal URL")
	}
	return session.URL, nil
}

// sessionMode reads which kind of checkout a checkout.session event is about,
// so a subscription's is not read as a purchase.
func sessionMode(event *stripego.Event) (stripego.CheckoutSessionMode, error) {
	var session struct {
		Mode stripego.CheckoutSessionMode `json:"mode"`
	}
	if err := json.Unmarshal(event.Data.Raw, &session); err != nil {
		return "", fmt.Errorf("%w: checkout session: %v", paymentprovider.ErrMalformedNotification, err)
	}
	return session.Mode, nil
}

// subscriptionCheckoutEvent reads the subscription a completed subscription
// checkout started. A session another integration started names no plan, and
// is acknowledged rather than refused into days of retries.
func subscriptionCheckoutEvent(event *stripego.Event) (paymentprovider.Event, error) {
	var session stripego.CheckoutSession
	if err := json.Unmarshal(event.Data.Raw, &session); err != nil {
		return nil, fmt.Errorf("%w: checkout session: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if _, ok := session.Metadata[MetadataPlanID]; !ok {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	if session.Subscription == nil || strings.TrimSpace(session.Subscription.ID) == "" {
		return nil, fmt.Errorf("%w: the checkout session names no subscription", paymentprovider.ErrMalformedNotification)
	}
	return subscriptionChangedEvent(event, session.Subscription.ID), nil
}

// subscriptionUpdatedEvent reads the subscription a customer.subscription
// event is about.
func subscriptionUpdatedEvent(event *stripego.Event) (paymentprovider.Event, error) {
	var subscription stripego.Subscription
	if err := json.Unmarshal(event.Data.Raw, &subscription); err != nil {
		return nil, fmt.Errorf("%w: subscription: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if _, ok := subscription.Metadata[MetadataPlanID]; !ok {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	if strings.TrimSpace(subscription.ID) == "" {
		return nil, fmt.Errorf("%w: the subscription has no id", paymentprovider.ErrMalformedNotification)
	}
	return subscriptionChangedEvent(event, subscription.ID), nil
}

// invoicePaymentFailedEvent reads an attempt to collect an invoice of a plan's
// subscription that did not go through. An invoice no subscription raised is
// no concern of a plan, and one that asks for nothing has nothing to tell the
// reader of, so it only names the subscription to read again.
func invoicePaymentFailedEvent(event *stripego.Event) (paymentprovider.Event, error) {
	var invoice stripego.Invoice
	if err := json.Unmarshal(event.Data.Raw, &invoice); err != nil {
		return nil, fmt.Errorf("%w: invoice: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if invoice.Parent == nil || invoice.Parent.SubscriptionDetails == nil || invoice.Parent.SubscriptionDetails.Subscription == nil {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	if _, ok := invoice.Parent.SubscriptionDetails.Metadata[MetadataPlanID]; !ok {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	subscriptionID := strings.TrimSpace(invoice.Parent.SubscriptionDetails.Subscription.ID)
	if subscriptionID == "" {
		return nil, fmt.Errorf("%w: the invoice names no subscription", paymentprovider.ErrMalformedNotification)
	}
	if invoice.AmountDue <= 0 {
		return subscriptionChangedEvent(event, subscriptionID), nil
	}
	if strings.TrimSpace(invoice.ID) == "" {
		return nil, fmt.Errorf("%w: the invoice has no id", paymentprovider.ErrMalformedNotification)
	}
	var nextAttempt time.Time
	if invoice.NextPaymentAttempt > 0 {
		nextAttempt = time.Unix(invoice.NextPaymentAttempt, 0).UTC()
	}
	return paymentprovider.SubscriptionPaymentFailed{
		ID:             event.ID,
		SubscriptionID: subscriptionID,
		InvoiceID:      invoice.ID,
		Amount:         invoice.AmountDue,
		Currency:       strings.ToUpper(string(invoice.Currency)),
		NextAttempt:    nextAttempt,
		Test:           !invoice.Livemode,
	}, nil
}

// invoicePaidEvent reads an invoice of a plan's subscription that Stripe was
// paid. An invoice no plan's subscription raised is no concern of a plan, and
// one that paid nothing, at the start of a trial or under a coupon that takes
// off the whole price, leaves nothing to record.
//
// The period paid for is read from the invoice's lines, since a subscription
// invoice's own period is the one before it. The invoice that started the
// subscription is the one Stripe bills for the reason subscription_create. The PaymentIntent it was paid
// through is read from Stripe, since a notification leaves the invoice's
// payments out.
func (p *Provider) invoicePaidEvent(ctx context.Context, credentials paymentprovider.Credentials, event *stripego.Event) (paymentprovider.Event, error) {
	var invoice stripego.Invoice
	if err := json.Unmarshal(event.Data.Raw, &invoice); err != nil {
		return nil, fmt.Errorf("%w: invoice: %v", paymentprovider.ErrMalformedNotification, err)
	}
	if invoice.Parent == nil || invoice.Parent.SubscriptionDetails == nil || invoice.Parent.SubscriptionDetails.Subscription == nil {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	if _, ok := invoice.Parent.SubscriptionDetails.Metadata[MetadataPlanID]; !ok {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	if invoice.AmountPaid <= 0 {
		return paymentprovider.Ignored{ID: event.ID, Type: string(event.Type)}, nil
	}
	subscriptionID := strings.TrimSpace(invoice.Parent.SubscriptionDetails.Subscription.ID)
	if subscriptionID == "" {
		return nil, fmt.Errorf("%w: the invoice names no subscription", paymentprovider.ErrMalformedNotification)
	}
	if strings.TrimSpace(invoice.ID) == "" {
		return nil, fmt.Errorf("%w: the invoice has no id", paymentprovider.ErrMalformedNotification)
	}
	periodStart, periodEnd, ok := invoicePeriod(&invoice)
	if !ok {
		return nil, fmt.Errorf("%w: the invoice has no line with a period", paymentprovider.ErrMalformedNotification)
	}
	paidAt := event.Created
	if invoice.StatusTransitions != nil && invoice.StatusTransitions.PaidAt > 0 {
		paidAt = invoice.StatusTransitions.PaidAt
	}
	paymentID, err := p.invoicePaymentIntent(ctx, credentials, invoice.ID)
	if err != nil {
		return nil, err
	}
	return paymentprovider.SubscriptionPaid{
		ID:             event.ID,
		SubscriptionID: subscriptionID,
		InvoiceID:      invoice.ID,
		PaymentID:      paymentID,
		Amount:         invoice.AmountPaid,
		Currency:       strings.ToUpper(string(invoice.Currency)),
		PeriodStart:    time.Unix(periodStart, 0).UTC(),
		PeriodEnd:      time.Unix(periodEnd, 0).UTC(),
		PaidAt:         time.Unix(paidAt, 0).UTC(),
		Test:           !invoice.Livemode,
		Started:        invoice.BillingReason == stripego.InvoiceBillingReasonSubscriptionCreate,
	}, nil
}

// invoicePeriod answers the period an invoice's subscription lines bill for,
// from the earliest start to the latest end, which spans a proration billed
// beside the period itself.
func invoicePeriod(invoice *stripego.Invoice) (start, end int64, ok bool) {
	if invoice.Lines == nil {
		return 0, 0, false
	}
	for _, line := range invoice.Lines.Data {
		if line == nil || line.Period == nil || line.Period.Start >= line.Period.End ||
			line.Parent == nil || line.Parent.SubscriptionItemDetails == nil {
			continue
		}
		if !ok || line.Period.Start < start {
			start = line.Period.Start
		}
		if !ok || line.Period.End > end {
			end = line.Period.End
		}
		ok = true
	}
	return start, end, ok
}

// invoicePaymentIntent answers the PaymentIntent a paid invoice was paid
// through, or empty for one marked paid outside Stripe.
func (p *Provider) invoicePaymentIntent(ctx context.Context, credentials paymentprovider.Credentials, invoiceID string) (string, error) {
	client, err := p.client(credentials)
	if err != nil {
		return "", err
	}
	params := &stripego.InvoicePaymentListParams{
		Invoice: stripego.String(invoiceID),
		Status:  stripego.String("paid"),
	}
	for payment, err := range client.V1InvoicePayments.List(ctx, params).All(ctx) {
		if err != nil {
			return "", fmt.Errorf("list invoice payments: %w", err)
		}
		if payment.Payment != nil && payment.Payment.Type == stripego.InvoicePaymentPaymentTypePaymentIntent &&
			payment.Payment.PaymentIntent != nil && strings.TrimSpace(payment.Payment.PaymentIntent.ID) != "" {
			return payment.Payment.PaymentIntent.ID, nil
		}
	}
	return "", nil
}

// PaidInvoice reports whether paymentID paid a subscription's invoice rather
// than a purchase. It looks the payment intent up among the invoice payments
// Stripe recorded as paid, so that a payment whose notification never arrived
// is still told apart.
func (p *Provider) PaidInvoice(ctx context.Context, credentials paymentprovider.Credentials, paymentID string) (bool, error) {
	client, err := p.client(credentials)
	if err != nil {
		return false, err
	}
	params := &stripego.InvoicePaymentListParams{
		Payment: &stripego.InvoicePaymentListPaymentParams{
			Type:          stripego.String(string(stripego.InvoicePaymentPaymentTypePaymentIntent)),
			PaymentIntent: stripego.String(paymentID),
		},
		Status: stripego.String("paid"),
	}
	params.Limit = stripego.Int64(1)
	for _, err := range client.V1InvoicePayments.List(ctx, params).All(ctx) {
		if err != nil {
			return false, subscriptionError("list invoice payments", err)
		}
		return true, nil
	}
	return false, nil
}

// subscriptionChangedEvent names the subscription a notification is about.
// The subscription itself is read by [Provider.RetrieveSubscription], which
// the purchase flow calls while it holds the subscription's lock.
func subscriptionChangedEvent(event *stripego.Event, subscriptionID string) paymentprovider.Event {
	return paymentprovider.SubscriptionChanged{ID: event.ID, SubscriptionID: subscriptionID}
}

// PastDueGrace is how long a past-due subscription goes on opening its plan's
// episodes after Stripe created the oldest of its invoices still unpaid,
// whatever the plan's billing period. Stripe moves a subscription's period on
// when it raises the renewal invoice, paid or not, so the period it reports
// for a past-due subscription is one nobody has paid for, and retry settings
// that leave the subscription past due once the retries end would have it
// moved on at every renewal. Two weeks is the window of Stripe's default retry
// schedule.
const PastDueGrace = 14 * 24 * time.Hour

// RetrieveSubscription reads a subscription as Stripe holds it now. A past-due
// subscription's current period ends where its grace does, PastDueGrace after
// the oldest of its open invoices was created. The invoice is what dates the
// grace, rather than the period: a proration invoiced in the middle of a
// period can fail as a renewal does, and a renewal paid late and followed by
// another that fails leaves only the later one open. A subscription the
// account does not hold is answered as
// [paymentprovider.ErrSubscriptionNotFound].
func (p *Provider) RetrieveSubscription(ctx context.Context, credentials paymentprovider.Credentials, subscriptionID string) (paymentprovider.Subscription, error) {
	client, err := p.client(credentials)
	if err != nil {
		return paymentprovider.Subscription{}, err
	}
	subscription, err := client.V1Subscriptions.Retrieve(ctx, subscriptionID, &stripego.SubscriptionRetrieveParams{})
	if err != nil {
		return paymentprovider.Subscription{}, subscriptionError("read subscription", err)
	}
	read, err := readSubscription(subscription)
	if err != nil {
		return paymentprovider.Subscription{}, fmt.Errorf("read subscription %s: %w", subscriptionID, err)
	}
	if read.Status == paymentprovider.SubscriptionPastDue {
		unpaidSince, err := oldestOpenInvoice(ctx, client, subscriptionID)
		if err != nil {
			return paymentprovider.Subscription{}, err
		}
		// A past-due subscription with nothing open is one whose invoice was
		// just settled, and the notification of its new status follows.
		if !unpaidSince.IsZero() {
			read.CurrentPeriodEnd = unpaidSince.Add(PastDueGrace)
		}
	}
	return read, nil
}

// oldestOpenInvoice answers when Stripe created the oldest invoice of a
// subscription still open, or zero for a subscription with none.
func oldestOpenInvoice(ctx context.Context, client *stripego.Client, subscriptionID string) (time.Time, error) {
	params := &stripego.InvoiceListParams{
		Subscription: stripego.String(subscriptionID),
		Status:       stripego.String(string(stripego.InvoiceStatusOpen)),
	}
	var oldest int64
	for invoice, err := range client.V1Invoices.List(ctx, params).All(ctx) {
		if err != nil {
			return time.Time{}, subscriptionError("list open invoices", err)
		}
		if invoice.Created > 0 && (oldest == 0 || invoice.Created < oldest) {
			oldest = invoice.Created
		}
	}
	if oldest == 0 {
		return time.Time{}, nil
	}
	return time.Unix(oldest, 0).UTC(), nil
}

// CancelSubscription cancels a subscription at once. Stripe neither prorates
// the period paid for nor invoices it again, so the reader is charged nothing
// further and refunded nothing. A subscription the account does not hold is
// answered as [paymentprovider.ErrSubscriptionNotFound].
func (p *Provider) CancelSubscription(ctx context.Context, credentials paymentprovider.Credentials, subscriptionID string) error {
	client, err := p.client(credentials)
	if err != nil {
		return err
	}
	if _, err := client.V1Subscriptions.Cancel(ctx, subscriptionID, &stripego.SubscriptionCancelParams{}); err != nil {
		return subscriptionError("cancel subscription", err)
	}
	return nil
}

// subscriptionError answers what Stripe said about a call on one subscription:
// that the account holds no such subscription, that the key is refused, or
// else the error itself.
func subscriptionError(call string, err error) error {
	var stripeErr *stripego.Error
	if errors.As(err, &stripeErr) {
		switch {
		case stripeErr.Code == stripego.ErrorCodeResourceMissing:
			return paymentprovider.ErrSubscriptionNotFound
		case stripeErr.HTTPStatusCode == http.StatusUnauthorized || stripeErr.HTTPStatusCode == http.StatusForbidden:
			return fmt.Errorf("%s: %w: %s", call, paymentprovider.ErrCredentialsRefused, stripeErr.Msg)
		}
	}
	return fmt.Errorf("%s: %w", call, err)
}

// readSubscription reads the subscription a subscription checkout started. A
// plan bills one Price, so the subscription's first item is the one it bills.
func readSubscription(subscription *stripego.Subscription) (paymentprovider.Subscription, error) {
	parseID := func(key string) (uuid.UUID, error) {
		id, err := uuid.Parse(subscription.Metadata[key])
		if err != nil {
			return uuid.Nil, fmt.Errorf("invalid %s metadata: %w", key, err)
		}
		return id, nil
	}
	tenantID, err := parseID(paymentprovider.MetadataTenantID)
	if err != nil {
		return paymentprovider.Subscription{}, err
	}
	readerID, err := parseID(paymentprovider.MetadataUserID)
	if err != nil {
		return paymentprovider.Subscription{}, err
	}
	planID, err := parseID(MetadataPlanID)
	if err != nil {
		return paymentprovider.Subscription{}, err
	}
	if strings.TrimSpace(subscription.ID) == "" {
		return paymentprovider.Subscription{}, errors.New("the subscription has no id")
	}
	if subscription.Customer == nil || strings.TrimSpace(subscription.Customer.ID) == "" {
		return paymentprovider.Subscription{}, errors.New("the subscription names no customer")
	}
	status := paymentprovider.SubscriptionStatus(subscription.Status)
	if !status.Known() {
		return paymentprovider.Subscription{}, fmt.Errorf("unknown subscription status %q", subscription.Status)
	}
	if subscription.Items == nil || len(subscription.Items.Data) == 0 || subscription.Items.Data[0] == nil {
		return paymentprovider.Subscription{}, errors.New("the subscription has no item")
	}
	item := subscription.Items.Data[0]
	if item.Price == nil || strings.TrimSpace(item.Price.ID) == "" {
		return paymentprovider.Subscription{}, errors.New("the subscription item names no price")
	}
	var currentPeriodEnd time.Time
	if item.CurrentPeriodEnd > 0 {
		currentPeriodEnd = time.Unix(item.CurrentPeriodEnd, 0).UTC()
	}
	var endedAt time.Time
	if subscription.EndedAt > 0 {
		endedAt = time.Unix(subscription.EndedAt, 0).UTC()
	}
	return paymentprovider.Subscription{
		ID:                subscription.ID,
		CustomerID:        subscription.Customer.ID,
		TenantID:          tenantID,
		ReaderID:          readerID,
		PlanID:            planID,
		CheckoutPriceID:   subscription.Metadata[MetadataPriceID],
		PriceID:           item.Price.ID,
		Status:            status,
		CurrentPeriodEnd:  currentPeriodEnd,
		CancelAtPeriodEnd: subscription.CancelAtPeriodEnd,
		EndedAt:           endedAt,
		Test:              !subscription.Livemode,
	}, nil
}
