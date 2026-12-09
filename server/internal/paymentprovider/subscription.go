package paymentprovider

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

// ErrPriceNotFound reports a price id the tenant's account holds no price a
// plan can bill at under: none at all, or one that is not a single fixed
// amount billed every period.
var ErrPriceNotFound = errors.New("the payment provider holds no such recurring price")

// ErrSubscriptionNotFound reports a subscription id the tenant's account holds
// no subscription under.
var ErrSubscriptionNotFound = errors.New("the payment provider holds no such subscription")

// ErrCredentialsRefused reports credentials the provider refuses outright: a
// key revoked or rolled, or one without the permission the call needs. Another
// attempt with the same credentials is refused again.
var ErrCredentialsRefused = errors.New("the payment provider refused the credentials")

// ErrCheckoutNotOpen reports a checkout that could not be expired because it
// had already completed or expired.
var ErrCheckoutNotOpen = errors.New("the checkout is no longer open")

// ErrCheckoutNotFound reports a checkout id the tenant's account holds no
// checkout under: one started before the tenant's credentials were replaced
// with those of another account, or of the other mode of the same one.
var ErrCheckoutNotFound = errors.New("the payment provider holds no such checkout")

// ErrCustomerNotFound reports a customer id the tenant's account holds no
// customer under, for the same reasons as [ErrCheckoutNotFound].
var ErrCustomerNotFound = errors.New("the payment provider holds no such customer")

// Subscriptions is what a provider that sells subscription plans implements
// beside [Provider]. A provider that does not is one a tenant cannot sell a
// plan through.
type Subscriptions interface {
	// DescribePrice answers the recurring price priceID names on the tenant's
	// account, or [ErrPriceNotFound] when there is none.
	DescribePrice(ctx context.Context, credentials Credentials, priceID string) (Price, error)
	// StartSubscriptionCheckout starts the checkout the reader is sent to in
	// order to subscribe, or answers [ErrCustomerNotFound] for a
	// [SubscriptionCheckoutRequest.CustomerID] the account does not hold.
	StartSubscriptionCheckout(ctx context.Context, credentials Credentials, req SubscriptionCheckoutRequest) (SubscriptionCheckout, error)
	// GetSubscriptionCheckout answers a checkout StartSubscriptionCheckout
	// started, as it stands now, or [ErrCheckoutNotFound] for one the account
	// does not hold.
	GetSubscriptionCheckout(ctx context.Context, credentials Credentials, checkoutID string) (SubscriptionCheckout, error)
	// ExpireSubscriptionCheckout closes an open checkout, so the reader can no
	// longer pay it. A checkout that has already completed or expired answers
	// [ErrCheckoutNotOpen].
	ExpireSubscriptionCheckout(ctx context.Context, credentials Credentials, checkoutID string) error
	// RetrieveSubscription answers a subscription as the provider holds it now,
	// or [ErrSubscriptionNotFound].
	RetrieveSubscription(ctx context.Context, credentials Credentials, subscriptionID string) (Subscription, error)
	// StartBillingPortal answers the URL of the provider's own page where the
	// reader manages the subscriptions of one customer.
	StartBillingPortal(ctx context.Context, credentials Credentials, req BillingPortalRequest) (string, error)
	// CancelSubscription ends a subscription now rather than at the end of the
	// period paid for, and refunds nothing of that period. A subscription the
	// account does not hold answers [ErrSubscriptionNotFound].
	CancelSubscription(ctx context.Context, credentials Credentials, subscriptionID string) error
	// PaidInvoice reports whether the payment paymentID, as
	// [Transaction.PaymentID] names it, paid a subscription's invoice rather
	// than a purchase, read from the provider's records, so that a payment
	// whose notification never arrived is still told apart.
	PaidInvoice(ctx context.Context, credentials Credentials, paymentID string) (bool, error)
}

// Interval is the unit a recurring price is billed every so many of, spelled
// as subscription_plans.recurring_interval stores it.
type Interval string

const (
	IntervalDay   Interval = "day"
	IntervalWeek  Interval = "week"
	IntervalMonth Interval = "month"
	IntervalYear  Interval = "year"
)

// Price is one recurring price on a tenant's account.
type Price struct {
	ID string
	// Active is false for a price the tenant has archived, which no new
	// subscription may be started at.
	Active bool
	// Amount is in the minor unit of Currency.
	Amount int64
	// Currency is the ISO 4217 code, in capitals.
	Currency string
	// Interval and IntervalCount say how often the price bills: every
	// IntervalCount Intervals.
	Interval      Interval
	IntervalCount int64
}

// SubscriptionCheckoutRequest starts one reader's checkout of one plan.
type SubscriptionCheckoutRequest struct {
	TenantID uuid.UUID
	ReaderID uuid.UUID
	PlanID   uuid.UUID
	// PriceID is the provider's id of the plan's recurring price.
	PriceID string
	// CustomerID is the provider's customer the reader subscribed as before,
	// and empty for a reader who never has, whom the provider makes one for.
	CustomerID string
	// SuccessURL and CancelURL are where the reader returns to afterwards.
	SuccessURL string
	CancelURL  string
	// IdempotencyKey is the same for every attempt that sends the same request,
	// as [CheckoutRequest.IdempotencyKey] is.
	IdempotencyKey string
}

// SubscriptionCheckoutStatus is where a subscription checkout stands.
type SubscriptionCheckoutStatus string

const (
	// SubscriptionCheckoutOpen is a checkout the reader may still pay.
	SubscriptionCheckoutOpen SubscriptionCheckoutStatus = "open"
	// SubscriptionCheckoutComplete is one the reader paid, which started a
	// subscription.
	SubscriptionCheckoutComplete SubscriptionCheckoutStatus = "complete"
	// SubscriptionCheckoutExpired is one that closed unpaid.
	SubscriptionCheckoutExpired SubscriptionCheckoutStatus = "expired"
)

// SubscriptionCheckout is one checkout of a plan.
type SubscriptionCheckout struct {
	// ID is the provider's id of the checkout.
	ID     string
	Status SubscriptionCheckoutStatus
	// URL is where the reader pays, set while the checkout is open.
	URL string
	// SubscriptionID is the subscription a completed checkout started.
	SubscriptionID string
}

// BillingPortalRequest opens the provider's billing page for one customer.
type BillingPortalRequest struct {
	CustomerID string
	// ReturnURL is where the page sends the reader back to.
	ReturnURL string
}

// SubscriptionStatus is a subscription's state, spelled as
// subscriptions.status stores it. Each value is Stripe's own status of the
// same name.
type SubscriptionStatus string

const (
	SubscriptionIncomplete        SubscriptionStatus = "incomplete"
	SubscriptionIncompleteExpired SubscriptionStatus = "incomplete_expired"
	SubscriptionTrialing          SubscriptionStatus = "trialing"
	SubscriptionActive            SubscriptionStatus = "active"
	SubscriptionPastDue           SubscriptionStatus = "past_due"
	SubscriptionCanceled          SubscriptionStatus = "canceled"
	SubscriptionUnpaid            SubscriptionStatus = "unpaid"
	SubscriptionPaused            SubscriptionStatus = "paused"
)

// Known reports whether s is one of the statuses subscriptions.status holds.
func (s SubscriptionStatus) Known() bool {
	switch s {
	case SubscriptionIncomplete, SubscriptionIncompleteExpired, SubscriptionTrialing, SubscriptionActive,
		SubscriptionPastDue, SubscriptionCanceled, SubscriptionUnpaid, SubscriptionPaused:
		return true
	}
	return false
}

// Billed reports whether the provider goes on billing a subscription in status
// s, the statuses the billed_subscriptions view selects. An incomplete one is
// not among them, since the provider drops it unless its first payment goes
// through, and it becomes active if that payment does.
func (s SubscriptionStatus) Billed() bool {
	switch s {
	case SubscriptionTrialing, SubscriptionActive, SubscriptionPastDue, SubscriptionUnpaid, SubscriptionPaused:
		return true
	}
	return false
}

// Opens reports whether a subscription in status s opens its plan's episodes
// while its current period runs: the statuses the queries that decide what a
// reader may read select. A subscription the provider still bills while
// unpaid or paused opens nothing.
func (s SubscriptionStatus) Opens() bool {
	switch s {
	case SubscriptionTrialing, SubscriptionActive, SubscriptionPastDue:
		return true
	}
	return false
}

// Subscription is one subscription a plan's checkout started, as the provider
// reports it now.
type Subscription struct {
	// ID is the provider's id of the subscription.
	ID string
	// CustomerID is the provider's customer it bills.
	CustomerID string
	// TenantID, ReaderID, and PlanID are what the checkout that started it
	// named.
	TenantID uuid.UUID
	ReaderID uuid.UUID
	PlanID   uuid.UUID
	// CheckoutPriceID is the price that checkout was started at, which PlanID
	// was billed at then.
	CheckoutPriceID string
	// PriceID is the price it bills at now, which differs from the plan's when
	// the reader changed it on the provider's billing page.
	PriceID string
	Status  SubscriptionStatus
	// CurrentPeriodEnd is where the subscription stops opening its plan's
	// episodes: the end of the period paid for, or for a past-due one the end
	// of the grace it is given to pay, and zero when the provider reports none.
	CurrentPeriodEnd  time.Time
	CancelAtPeriodEnd bool
	// EndedAt is when the provider ended a subscription: the moment it was
	// canceled at once, or the end of the period it was set to be canceled at.
	// It is zero for one that has not ended.
	EndedAt time.Time
}

// SubscriptionChanged reports that a subscription a plan's checkout started
// has changed, whichever change the notification was about. It names the
// subscription rather than carrying it: the copy in a notification can be older
// than one already recorded, since a provider orders neither its notifications
// nor their retries, so the purchase flow reads the subscription with
// [Subscriptions.RetrieveSubscription] while it holds the subscription's lock.
type SubscriptionChanged struct {
	ID             string
	SubscriptionID string
}

func (e SubscriptionChanged) NotificationID() string { return e.ID }

func (SubscriptionChanged) isEvent() {}

// SubscriptionPaid reports an invoice of a subscription a plan's checkout
// started that the provider was paid. A payment is recorded once per invoice
// however many times the notification is delivered.
type SubscriptionPaid struct {
	ID             string
	SubscriptionID string
	// InvoiceID is the provider's id of the invoice.
	InvoiceID string
	// PaymentID is the provider's id of the payment the invoice was paid
	// through, which its refunds name, as [PurchaseCompleted.PaymentID] is,
	// and empty for an invoice marked paid outside the provider.
	PaymentID string
	// Amount is what the subscriber paid, in the minor unit of Currency.
	Amount int64
	// Currency is the ISO 4217 code of Amount, in capitals.
	Currency string
	// PeriodStart and PeriodEnd bound the half-open period of the plan the
	// invoice paid for.
	PeriodStart time.Time
	PeriodEnd   time.Time
	PaidAt      time.Time
	// Test reports a payment made in the provider's test mode, as
	// [PurchaseCompleted.Test] does.
	Test bool
	// Started reports the invoice the subscription was created with, the
	// first a plan's checkout bills, rather than one that renewed or changed
	// it. A subscription whose first invoice paid nothing, at the start of a
	// trial or under a coupon that takes off the whole price, reports no
	// invoice that started it, since that one is not reported at all.
	Started bool
}

func (e SubscriptionPaid) NotificationID() string { return e.ID }

func (SubscriptionPaid) isEvent() {}

// SubscriptionPaymentFailed reports an attempt to collect an invoice of a
// subscription a plan's checkout started that did not go through. Like
// [SubscriptionChanged] it leaves reading the subscription to
// [Subscriptions.RetrieveSubscription]; what it carries is the invoice, which
// nothing else records.
type SubscriptionPaymentFailed struct {
	// ID is the provider's id of the notification, which is one attempt: a
	// later attempt at the same invoice is another notification.
	ID             string
	SubscriptionID string
	// InvoiceID is the provider's id of the invoice.
	InvoiceID string
	// Amount is what the invoice asks the subscriber to pay, in the minor unit
	// of Currency.
	Amount int64
	// Currency is the ISO 4217 code of Amount, in capitals.
	Currency string
	// NextAttempt is when the provider tries to collect the invoice again, and
	// zero when the notification names no such time. That is no promise that
	// none is scheduled: Stripe names none after the last attempt, but none on
	// any attempt either for an account whose retries run through Billing
	// Automations, which names it on the invoice's later update instead.
	NextAttempt time.Time
	// Test reports an invoice of the provider's test mode, as
	// [SubscriptionPaid.Test] does.
	Test bool
}

func (e SubscriptionPaymentFailed) NotificationID() string { return e.ID }

func (SubscriptionPaymentFailed) isEvent() {}
