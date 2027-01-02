// Package paymentprovider is the contract between the purchase flow and a web
// payment provider: starting a checkout, and turning the provider's signed
// notifications into purchase events. A provider is a package that implements
// [Provider]; the purchase handlers know nothing else about it.
package paymentprovider

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"time"

	"github.com/google/uuid"
)

// ErrInvalidSignature reports a notification whose signature does not verify
// against the tenant's credentials.
var ErrInvalidSignature = errors.New("payment notification signature is invalid")

// ErrMalformedNotification reports a notification that verifies but cannot be
// read as the event its type names.
var ErrMalformedNotification = errors.New("payment notification is malformed")

// ErrRefundRefused reports a refund the provider will not make for a reason
// another attempt does not change, such as a payment the tenant's account does
// not hold or one the reader has disputed.
var ErrRefundRefused = errors.New("the payment provider refused the refund")

// RefundRefusal answers what [Provider.Refund] reports when the provider's
// API answered a request of the refund with the HTTP status code status, and
// credentialsRefused tells whether the answer refuses the credentials in the
// provider's own terms. A 401 or 403, or such an answer, is
// [ErrCredentialsRefused]: the refund is refused only until the tenant's
// credentials are ones the provider accepts. Any other 4xx but a 408 or a 429
// is [ErrRefundRefused], since the same request sent again is answered alike.
// Anything else is nil: an answer a later attempt can change.
func RefundRefusal(status int, credentialsRefused bool) error {
	switch {
	case credentialsRefused || status == http.StatusUnauthorized || status == http.StatusForbidden:
		return ErrCredentialsRefused
	case status >= http.StatusBadRequest && status < http.StatusInternalServerError &&
		status != http.StatusRequestTimeout && status != http.StatusTooManyRequests:
		return ErrRefundRefused
	default:
		return nil
	}
}

// ErrCheckoutExpired reports, from [Provider.StartCheckout] of a provider that
// declares [Declaration.StoredCheckouts], that the checkout it was handed
// under [CheckoutRequest.CheckoutID] is one it made before and that can no
// longer be paid, as a provider whose checkouts run out on a clock of its own
// and with no notification of it tells from the checkout it answers the id
// with. The server takes the checkout for one the provider reported as
// [CheckoutExpired] and starts the reader's checkout again under a new id.
var ErrCheckoutExpired = errors.New("the checkout has expired")

// ErrPaymentMismatch reports, from [BrowserCheckout.CompleteCheckout], a
// payment the checkout it was handed cannot be completed with: one the
// account does not hold under the credentials, one the provider's script did
// not authorize, or one whose amount, currency, or checkout differs from the
// stored checkout's. Nothing is captured for it.
var ErrPaymentMismatch = errors.New("the payment is not one of the checkout's")

// ErrPaymentNotCaptured reports, from [BrowserCheckout.CapturedCheckout], a
// payment of the checkout that the provider's script authorized and nothing
// has captured.
var ErrPaymentNotCaptured = errors.New("the payment is not captured")

// ErrRefundPending reports that a refund of a payment has been neither made
// nor failed yet, so what [Provider.ReadRefunds] would answer is not settled.
var ErrRefundPending = errors.New("a refund of the payment is still pending")

// ErrPaymentNotHeld reports, from [Provider.ReadRefunds], a payment the
// provider does not hold under the credentials.
var ErrPaymentNotHeld = errors.New("the provider holds no such payment")

// Field is one credential a provider needs from a tenant.
type Field struct {
	// Name is the key the value is stored and passed under.
	Name string
	// Secret fields are stored encrypted and never shown back in full.
	Secret bool
	// Public fields are handed to the reader's browser, as a publishable key
	// is, so no field is both secret and public.
	// [BrowserCheckout.CheckoutScript] answers them to the storefront page
	// that runs the provider's script.
	Public bool
	// Required fields must be stored before the provider can take payments.
	Required bool
}

// Declaration is what a provider tells the rest of the server about itself.
type Declaration struct {
	// ID names the provider in stored settings and in the webhook route.
	ID          string
	DisplayName string
	Fields      []Field
	// SignatureHeader is the request header the provider signs or
	// authenticates its notifications with, and empty for a provider that does
	// neither. Such a provider takes nothing from a notification but which of
	// its objects the notification is about, reads that object from its API
	// under the tenant's credentials, and answers [ErrInvalidSignature] for one
	// the API does not hold under them, so a notification anyone could have
	// sent says nothing the provider's API does not. Such a provider is an
	// [UnsignedNotifier], so that a notification is held to the tenant's
	// checkouts before that read is made.
	SignatureHeader string
	// StoredCheckouts is set by a provider that cannot carry a checkout's
	// [Purchase] to the notification that confirms it, as one whose payments
	// take no metadata cannot. The server writes the purchase down under
	// [CheckoutRequest.CheckoutID] before the checkout starts, and finds it
	// again by the id [PurchaseCompleted.CheckoutID] and
	// [CheckoutExpired.CheckoutID] name, so the provider answers those events
	// with a Purchase that holds nothing but the Currency the payment names.
	// A [BrowserCheckout] declares it, since its storefront page reads the
	// checkout back by that id.
	StoredCheckouts bool
	// PaymentsByCheckout is set by a provider that declares StoredCheckouts
	// and names each payment by the [CheckoutRequest.CheckoutID] its checkout
	// was started under, as one whose API reads a payment by nothing else
	// must, however it names the payment itself. [PurchaseCompleted.PaymentID]
	// is then the same id as [PurchaseCompleted.CheckoutID], and so is every
	// payment id the provider reports or is handed: in [Transaction], in the
	// refund events, in [RefundRequest], and in [Provider.RefundMade],
	// [Provider.ReadRefunds], and [RefundFollower.RefundNotification]. The
	// provider reads its own id of
	// the payment from the payment whenever a call of its API needs that one.
	PaymentsByCheckout bool
	// CheckoutLifetime is how long after it starts a checkout of a provider
	// that declares StoredCheckouts can still be paid at the longest, which
	// bounds the checkouts [Provider.ListTransactions] is handed. Once it has
	// passed since a checkout was first started, the reader's next checkout
	// of the same sale is started under a new [CheckoutRequest.CheckoutID],
	// as it is once the provider reports the checkout as [CheckoutExpired]. A
	// provider whose checkouts may run out sooner, on a clock it sets and may
	// change, answers [ErrCheckoutExpired] when it is handed one that has, so
	// that a provider that reports no [CheckoutExpired] never answers the
	// reader with a checkout that ran out. It is zero for every other
	// provider.
	CheckoutLifetime time.Duration
	// Currencies are the ISO 4217 codes, in capitals, of the currencies the
	// provider can charge in, each in the unit ISO 4217 gives as its minor
	// unit, which is the unit a price is stored in. A tenant may sell only in
	// one of them.
	Currencies []string
}

// Credentials are a tenant's credential values keyed by [Field.Name].
type Credentials map[string]string

func (Credentials) String() string {
	return "paymentprovider.Credentials{redacted}"
}

func (c Credentials) GoString() string {
	return c.String()
}

func (Credentials) LogValue() slog.Value {
	return slog.StringValue("redacted")
}

// Field answers the field of d named name.
func (d Declaration) Field(name string) (Field, bool) {
	for _, field := range d.Fields {
		if field.Name == name {
			return field, true
		}
	}
	return Field{}, false
}

// Charges reports whether d can charge in currency.
func (d Declaration) Charges(currency string) bool {
	return slices.Contains(d.Currencies, currency)
}

// WebhookPath answers the path on a tenant's storefront that receives the
// notifications of the provider id names. apps/web-storefront serves it.
func WebhookPath(id string) string {
	return "/api/v1/webhook/payment/" + id
}

// Missing names the required fields of d that have no value in c.
func (d Declaration) Missing(c Credentials) []string {
	var missing []string
	for _, field := range d.Fields {
		if field.Required && c[field.Name] == "" {
			missing = append(missing, field.Name)
		}
	}
	return missing
}

// Kind is which of an episode's two sales a purchase is, or a tip to its
// Authors, spelled as purchases.kind stores it.
type Kind string

const (
	// KindPurchase is the permanent copy, which a checkout that names no kind
	// sells.
	KindPurchase Kind = "purchase"
	// KindRental is the rental, which always expires.
	KindRental Kind = "rental"
	// KindTip is a tip to the Authors of an episode, which opens nothing and
	// so has no reading period.
	KindTip Kind = "tip"
)

// ParseKind answers the kind a checkout's metadata names, beside the reading
// period the same metadata names. Empty is [KindPurchase], what a checkout
// started before kinds existed sold; anything else it does not know is an
// error. So is a rental without a positive period: recorded, it would be a
// purchase that never expires, sold at the rental's price. A tip with a
// period is one too, since it opens nothing for the period to bound. A tip
// is of an episode, which the checks of the other things a checkout sells
// refuse it for.
func ParseKind(value string, readingPeriodHours int64) (Kind, error) {
	switch Kind(value) {
	case "", KindPurchase:
		return KindPurchase, nil
	case KindRental:
		if readingPeriodHours <= 0 {
			return "", errors.New("a rental names no reading period")
		}
		return KindRental, nil
	case KindTip:
		if readingPeriodHours != 0 {
			return "", errors.New("a tip names no reading period")
		}
		return KindTip, nil
	}
	return "", fmt.Errorf("unknown purchase kind %q", value)
}

// CheckVolumeSale refuses the terms a checkout of a volume cannot carry. A
// volume is sold once and for good, so a rental or a reading period beside one
// would record a purchase its buyer never made.
func CheckVolumeSale(kind Kind, readingPeriodHours int64) error {
	if kind != KindPurchase {
		return errors.New("a volume is never rented")
	}
	if readingPeriodHours != 0 {
		return errors.New("a volume names no reading period")
	}
	return nil
}

// CheckSeriesBundleSale refuses the terms a checkout of a series bundle cannot
// carry, as [CheckVolumeSale] does for a volume. A bundle is the permanent copy
// of each of its episodes, and the reading period of each is written down
// with the bundle rather than carried by the checkout.
func CheckSeriesBundleSale(kind Kind, readingPeriodHours int64) error {
	if kind != KindPurchase {
		return errors.New("a series bundle is never rented")
	}
	if readingPeriodHours != 0 {
		return errors.New("a series bundle names no reading period")
	}
	return nil
}

// CheckCoinPackSale refuses the terms a checkout of a pack of coins cannot
// carry, as [CheckVolumeSale] does for a volume. A pack is bought once and for
// good, and what it grants, coins and bonus coins that expire expiryDays after
// the purchase, has to be a grant the ledger can hold.
func CheckCoinPackSale(kind Kind, readingPeriodHours int64, coins, bonusCoins, expiryDays int64) error {
	if kind != KindPurchase {
		return errors.New("a coin pack is never rented")
	}
	if readingPeriodHours != 0 {
		return errors.New("a coin pack names no reading period")
	}
	if coins < 1 || bonusCoins < 0 || coins+bonusCoins > math.MaxInt32 {
		return errors.New("a coin pack grants at least one coin and no more than an int32 holds")
	}
	if expiryDays < 1 || expiryDays > MaxCoinExpiryDays {
		return fmt.Errorf("a coin pack's coins expire 1 to %d days after the purchase", MaxCoinExpiryDays)
	}
	return nil
}

// MaxCoinExpiryDays is the longest a tenant's coins may last, which
// tenant_coin_config caps expiry_days at.
const MaxCoinExpiryDays = 36500

// Purchase names what a completed checkout sells: one episode, one volume,
// one series bundle, or one pack of coins, so exactly one of EpisodeID,
// VolumeID, SeriesBundleID, and CoinPackID is set and the others are
// [uuid.Nil]. The provider carries it from [CheckoutRequest] to the
// notification that confirms it.
type Purchase struct {
	TenantID  uuid.UUID
	ReaderID  uuid.UUID
	EpisodeID uuid.UUID
	VolumeID  uuid.UUID
	// SeriesBundleID names the series_bundles row a checkout of the rest of a
	// series wrote down before it started. It is left out of the encoding an
	// idempotency key is made from while it is zero, so a checkout of an
	// episode or a volume keeps the key it had before bundles existed.
	SeriesBundleID uuid.UUID `json:",omitzero"`
	// CoinPackID names the pack a checkout of coins sells, and Coins,
	// BonusCoins, and CoinExpiryDays what it grants: the pack's coins and bonus
	// coins and the tenant's expiry_days as the checkout was started on them.
	// Each is left out of the encoding an idempotency key is made from while it
	// is zero, as SeriesBundleID is.
	CoinPackID     uuid.UUID `json:",omitzero"`
	Coins          int32     `json:",omitzero"`
	BonusCoins     int32     `json:",omitzero"`
	CoinExpiryDays int32     `json:",omitzero"`
	// Kind is which of the episode's sales the checkout is for, or [KindTip]
	// for a tip to its Authors, and always [KindPurchase] for a volume, a
	// series bundle, and a pack.
	Kind Kind
	// Price is the episode's, the volume's, or the pack's price at the time of
	// checkout, or what a series bundle charges once its discount is taken
	// off, in the minor unit of Currency. It is what the provider charges, so
	// on a checkout a promotion code of the tenant's discounted it is the
	// price once that discount is taken off.
	Price int32
	// ListPrice is the price before the tenant's promotion code PromotionCodeID
	// names took its discount off, and zero on a checkout no such code
	// discounted. PromotionCodeID names the code, and is [uuid.Nil] alongside
	// a zero ListPrice. Both are left out of the encoding an idempotency key is
	// made from while they are zero, so a checkout without a code keeps the
	// key it had before codes existed.
	ListPrice       int32     `json:",omitzero"`
	PromotionCodeID uuid.UUID `json:",omitzero"`
	// Currency is the ISO 4217 code, in capitals, of the tenant currency the
	// checkout charges in. A provider reads it back from the payment it
	// confirms rather than from anything the checkout carried, so it names the
	// currency the reader actually paid in.
	Currency string
	// ReadingPeriodHours limits how long the purchase opens the episode; zero
	// means it does not expire. A rental carries its rental period here, and
	// a volume, a series bundle, and a pack always zero.
	ReadingPeriodHours int32
}

// LineItem is one of the lines a checkout of a series bundle lists, one per
// episode.
type LineItem struct {
	// Name is the episode's title.
	Name string
	// Price is what the line costs before the checkout's discount, in the
	// minor unit of [Purchase.Currency].
	Price int32
	// DiscountedPrice is the part of [Purchase.Price] the line accounts for
	// once the discount is spread over every line, which a provider that takes
	// no discount of its own charges for the line instead of Price.
	DiscountedPrice int32
}

// Discount is an amount a checkout takes off the sum of its lines.
type Discount struct {
	// Name is what the checkout page calls the discount.
	Name string
	// Amount is in the minor unit of [Purchase.Currency].
	Amount int32
}

// CheckoutRequest starts one reader's checkout of one episode, one volume, one
// series bundle, or one pack of coins.
type CheckoutRequest struct {
	Purchase Purchase
	// LineItemName is what the checkout names the sale: the episode's title,
	// and for a rental the period it is rented for besides, the volume's, or
	// the coins a pack grants under the tenant's word for them.
	// A checkout of a series bundle names its sale by LineItems instead.
	LineItemName string
	// LineItems are the lines of a checkout of a series bundle, in its order.
	// Their prices sum to Purchase.Price once Discount is taken off. Empty on
	// every other checkout, which sells one line at Purchase.Price.
	LineItems []LineItem `json:",omitempty"`
	// Discount is what a checkout of a series bundle takes off its lines, and
	// nil when it takes nothing off.
	Discount *Discount `json:",omitempty"`
	// SuccessURL and CancelURL are where the reader returns to afterwards.
	SuccessURL string
	CancelURL  string
	// DisallowProviderCodes closes the provider's own promotion code input on
	// the checkout, which a checkout the tenant's code already discounted
	// sets so that a reader never takes two discounts. A provider that takes
	// no code of its own has nothing to close. Left out of the encoding an
	// idempotency key is made from while it is false.
	DisallowProviderCodes bool `json:",omitzero"`
	// Omitted from the idempotency key so retrying a reservation reuses the checkout.
	PromotionCodeHoldAttemptID uuid.UUID `json:"-"`
	// IdempotencyKey is the same for every attempt that sends the same request,
	// so a retried request reuses the provider's checkout, and differs between
	// requests whose other fields differ, which the provider would refuse or
	// answer with the checkout of the earlier one.
	IdempotencyKey string
	// CheckoutID is, for a provider that declares
	// [Declaration.StoredCheckouts], the id the provider gives the checkout,
	// which the server wrote the purchase down under: [StoredCheckoutID] of
	// IdempotencyKey, so a retried request names the same checkout. It names
	// a new checkout once the one it named has expired, as the provider
	// reported it, or answered [ErrCheckoutExpired] for it, or as
	// [Declaration.CheckoutLifetime] has passed since it was first started.
	// It is empty for every other provider, which names its checkouts itself,
	// and is left out of the encoding an idempotency key is made from.
	CheckoutID string `json:",omitzero"`
	// PageURL is, for a [BrowserCheckout], the storefront page that runs the
	// provider's script for the checkout CheckoutID names, at
	// [BrowserCheckoutPath] on the tenant's site, which StartCheckout answers.
	// It is empty for every other provider, and is left out of the encoding an
	// idempotency key is made from.
	PageURL string `json:",omitzero"`
}

// CheckoutWithIDStarter returns the provider's checkout ID so the server can
// track a promotion code until that particular checkout settles or closes.
type CheckoutWithIDStarter interface {
	StartCheckoutWithID(context.Context, Credentials, CheckoutRequest) (checkoutURL, checkoutID string, err error)
}

// BrowserCheckoutPath answers the path on a tenant's storefront of the page
// that runs the script of the provider id names for the checkout checkoutID.
func BrowserCheckoutPath(id, checkoutID string) string {
	return "/pay/" + id + "/" + checkoutID
}

// StoredCheckoutID answers the [CheckoutRequest.CheckoutID] of the checkout
// started under idempotencyKey: 32 lower-case hexadecimal digits, which the
// id field of any provider's checkout holds.
func StoredCheckoutID(idempotencyKey string) string {
	sum := sha256.Sum256([]byte(idempotencyKey))
	return hex.EncodeToString(sum[:16])
}

// RefundRequest asks for whatever of one payment has not been refunded yet.
type RefundRequest struct {
	// PaymentID is the provider's id of the payment, as [PurchaseCompleted]
	// named it.
	PaymentID string
	// IdempotencyKey is the same for every attempt to refund the same
	// purchase, so that a retried request refunds nothing twice.
	//
	// The server never has two calls of [Provider.Refund] for one payment in
	// flight at once, across every replica of every process: a call starts
	// only once the one before it has returned or its context has ended. A
	// provider whose API takes no idempotency key honours this one by
	// recording it on the refund it asks for and, before asking for another,
	// reading the payment's refunds for one under the key, which no
	// overlapping call can have asked for in the meantime.
	IdempotencyKey string
	// Amount is what to refund, in the minor unit of the payment's currency,
	// or zero for whatever of the payment has not been refunded yet.
	Amount int64
}

// Event is what a notification means to the purchase flow: one of
// [PurchaseCompleted], [CheckoutAuthorized], [Refunded], [RefundFailed],
// [Disputed], [DisputeLost], [CheckoutExpired], [SubscriptionChanged],
// [SubscriptionPaid], [SubscriptionPaymentFailed], or [Ignored].
type Event interface {
	// NotificationID is the provider's id of the notification, for logs.
	NotificationID() string
	isEvent()
}

// PurchaseCompleted reports a checkout the reader has paid for.
type PurchaseCompleted struct {
	ID string
	// CheckoutID is the provider's id of the checkout. A purchase is created
	// once per checkout however many times the notification is delivered.
	// For a provider that declares [Declaration.StoredCheckouts] it is the
	// [CheckoutRequest.CheckoutID] the checkout was started under.
	CheckoutID string
	// PaymentID is the provider's id of the payment its refunds name. It may
	// be empty when the provider reports none. For a provider that declares
	// [Declaration.PaymentsByCheckout] it is CheckoutID.
	PaymentID string
	Purchase  Purchase
	// AmountPaid is what the reader paid, in the minor unit of
	// Purchase.Currency: Purchase.Price, less the discount of the provider's
	// promotion code PromotionCodeID names when the reader entered one. A
	// checkout the tenant's own code discounted (Purchase.PromotionCodeID)
	// offered no provider code, and its Purchase.Price is already the
	// discounted price. It is what the
	// purchase records, since a refund of the payment returns this much and no
	// more. A code may take off the whole price, which leaves it zero and the
	// checkout with no payment, and so no PaymentID. A provider that declares
	// [Declaration.StoredCheckouts] answers what the payment took, which the
	// server holds against the price it wrote down.
	AmountPaid int32
	// PromotionCodeID is the provider's id of the promotion code the reader
	// entered at the checkout, and empty when they entered none. The tenant's
	// own code is Purchase.PromotionCodeID.
	PromotionCodeID string
	// Test reports a payment made in the provider's test mode, which for a
	// [TestModeByCredentials] is every payment read under the credentials of
	// that mode. Such a purchase opens the episode, but no money reached the
	// tenant, so royalty statements and the daily stats leave it out.
	Test bool
}

// CheckoutAuthorized reports a payment the script of a [BrowserCheckout]
// authorized for a checkout, captured or not. The server completes the
// checkout with it through [BrowserCheckout.CompleteCheckout], as it
// completes the one the storefront page hands it, so a reader who closed the
// page before it reported the payment still has it recorded, and a payment
// both report is captured and recorded once.
type CheckoutAuthorized struct {
	ID string
	// CheckoutID is the [CheckoutRequest.CheckoutID] the payment names, as the
	// page handed it to the script. It is the provider's word for it, which
	// CompleteCheckout holds against the stored checkout.
	CheckoutID string
	// PaymentID is the provider's id of the payment.
	PaymentID string
}

// Refunded reports the amount refunded so far on one payment.
type Refunded struct {
	ID        string
	PaymentID string
	// AmountRefunded is the total refunded so far in the minor unit of
	// Currency.
	AmountRefunded int64
	// Currency is the ISO 4217 code of AmountRefunded, in capitals.
	Currency string
}

// RefundFailed reports a refund of one payment that failed or was canceled
// after the provider had accepted it, so the money it promised never went back
// to the reader.
type RefundFailed struct {
	ID        string
	PaymentID string
	// AmountRefunded is the total that stays refunded on the payment once the
	// failed refund no longer counts, in the minor unit of Currency, as the
	// provider's API reports it.
	AmountRefunded int64
	// Currency is the ISO 4217 code of AmountRefunded, in capitals.
	Currency string
	// RefundKey is the idempotency key a refund of an amount was made under,
	// which the failed refund carries, and empty for any other refund.
	RefundKey string
}

// Disputed reports that the reader has disputed one payment with their bank.
type Disputed struct {
	ID        string
	PaymentID string
}

// DisputeLost reports that the reader's bank decided the dispute of one payment
// against the tenant and returned the money to the reader for good. A dispute
// decided for the tenant is no event: the payment stands, and the purchase
// stays revoked as [Disputed] left it.
type DisputeLost struct {
	ID        string
	PaymentID string
}

// CheckoutExpired reports a checkout that closed without being paid. It
// revokes nothing, since nothing was bought, but the reader's next checkout of
// the same episode has to be a new one.
type CheckoutExpired struct {
	ID string
	// CheckoutID is the provider's id of the checkout, which for a provider
	// that declares [Declaration.StoredCheckouts] is the
	// [CheckoutRequest.CheckoutID] it was started under.
	CheckoutID string
	Purchase   Purchase
}

// CheckoutPaymentPending reports an unpaid completion that can still settle.
type CheckoutPaymentPending struct {
	ID         string
	CheckoutID string
	Purchase   Purchase
}

// Ignored is a notification the purchase flow has no use for.
type Ignored struct {
	ID   string
	Type string
}

func (e PurchaseCompleted) NotificationID() string      { return e.ID }
func (e CheckoutAuthorized) NotificationID() string     { return e.ID }
func (e Refunded) NotificationID() string               { return e.ID }
func (e RefundFailed) NotificationID() string           { return e.ID }
func (e Disputed) NotificationID() string               { return e.ID }
func (e DisputeLost) NotificationID() string            { return e.ID }
func (e CheckoutExpired) NotificationID() string        { return e.ID }
func (e CheckoutPaymentPending) NotificationID() string { return e.ID }
func (e Ignored) NotificationID() string                { return e.ID }

func (PurchaseCompleted) isEvent()      {}
func (CheckoutAuthorized) isEvent()     {}
func (Refunded) isEvent()               {}
func (RefundFailed) isEvent()           {}
func (Disputed) isEvent()               {}
func (DisputeLost) isEvent()            {}
func (CheckoutExpired) isEvent()        {}
func (CheckoutPaymentPending) isEvent() {}
func (Ignored) isEvent()                {}

// Transaction is one payment the provider took, as [Provider.ListTransactions]
// reads it from the provider's own records.
type Transaction struct {
	// PaymentID is the provider's id of the payment, the one
	// [PurchaseCompleted.PaymentID] names, which for a provider that declares
	// [Declaration.PaymentsByCheckout] is the id of the payment's checkout.
	PaymentID string
	// Amount is what the payment took, and AmountRefunded the total refunded
	// on it so far, each in the minor unit of Currency.
	Amount         int64
	AmountRefunded int64
	// Currency is the ISO 4217 code of the payment, in capitals.
	Currency string
	// Test reports a payment of the provider's test mode, which for a
	// [TestModeByCredentials] is every payment listed under the credentials
	// of that mode.
	Test bool
	// Created is when the provider took the payment.
	Created time.Time
}

// StartedCheckout is one checkout the server started through a provider that
// declares [Declaration.StoredCheckouts], as [Provider.ListTransactions] is
// handed it.
type StartedCheckout struct {
	// CheckoutID is the [CheckoutRequest.CheckoutID] it was started under.
	CheckoutID string
	// PaymentID is, for a [BrowserCheckout], the provider's id of the payment
	// that completed the checkout, which the server keeps beside it once
	// [BrowserCheckout.CompleteCheckout] has answered it, and empty until
	// then. It is empty for every other provider.
	PaymentID string
}

// Provider is one web payment provider.
type Provider interface {
	Declaration() Declaration
	// StartCheckout answers the URL the reader is sent to in order to pay,
	// which for a [BrowserCheckout] is [CheckoutRequest.PageURL].
	// A provider that declares [Declaration.StoredCheckouts] answers
	// [ErrCheckoutExpired] instead for a [CheckoutRequest.CheckoutID] whose
	// checkout it made before and can no longer be paid.
	StartCheckout(ctx context.Context, credentials Credentials, req CheckoutRequest) (string, error)
	// ParseNotification verifies a notification against the tenant's
	// credentials and reads it, consulting the provider's API when the
	// notification alone does not say what the purchase flow needs. It
	// answers [ErrInvalidSignature] for a notification that does not verify
	// and [ErrMalformedNotification] for one that verifies but cannot be read.
	ParseNotification(ctx context.Context, payload []byte, headers http.Header, credentials Credentials) (Event, error)
	// Refund returns to the reader req.Amount of a payment, or whatever of it
	// has not been refunded yet when that is zero, and reports whether it
	// refunded anything. An amount above what is left is [ErrRefundRefused]. A payment already
	// refunded in full, in the provider's dashboard or by an earlier request,
	// is false and no error, so a request made again succeeds without
	// refunding anything; one the provider answers from its idempotency key
	// reports the refund that key made. It answers [ErrRefundRefused] for a
	// refund the provider will not make, and for one it answers as failed or
	// canceled at once, but [ErrCredentialsRefused] for credentials the
	// provider will not answer, as [RefundRefusal] tells the two apart. What
	// it refunded reaches the purchase flow as the
	// provider's [Refunded] notification, as a refund made in the provider's
	// own dashboard does, and a refund that fails later as [RefundFailed]. The
	// server also reads the payment's refunds back through ReadRefunds once it
	// has asked for one, so a notification that never arrives loses neither.
	Refund(ctx context.Context, credentials Credentials, req RefundRequest) (bool, error)
	// RefundMade reports whether the refund of an amount made under
	// refundKey, the idempotency key of the [RefundRequest] that asked for
	// it, is on the payment and has not failed or been canceled. A
	// notification reports the total of every refund of a payment, so this
	// is what tells whether one of them is that refund.
	RefundMade(ctx context.Context, credentials Credentials, paymentID, refundKey string) (bool, error)
	// ReadRefunds reads what became of the refunds of the payment from the
	// provider's API, and answers it as the provider's notifications would
	// report it: [Refunded] with the total refunded on the payment,
	// [RefundFailed] when the latest of its refunds failed or was canceled, or
	// [Ignored] when nothing is refunded. It answers [ErrRefundPending] while
	// a refund of the payment has been neither made nor failed,
	// [ErrPaymentNotHeld] for a payment the provider does not hold under the
	// credentials, and [ErrCredentialsRefused] for credentials the provider
	// will not answer.
	ReadRefunds(ctx context.Context, credentials Credentials, paymentID string) (Event, error)
	// ListTransactions answers every payment the provider took under the
	// credentials from from up to but not including to, oldest first, each
	// with what has been refunded on it by now. It reads the provider's
	// records and changes none of them. It answers [ErrCredentialsRefused] for
	// credentials the provider will not answer.
	//
	// checkouts are, for a provider that declares
	// [Declaration.StoredCheckouts], every checkout the server started, or
	// started again for a retried request, through it under the credentials
	// from [Declaration.CheckoutLifetime] before from up to to, so that a
	// provider whose API lists no payments reads the payment of each: by its
	// [StartedCheckout.CheckoutID], or for a [BrowserCheckout] by its
	// [StartedCheckout.PaymentID], skipping one that names none. Every other
	// provider is handed none.
	ListTransactions(ctx context.Context, credentials Credentials, from, to time.Time, checkouts []StartedCheckout) ([]Transaction, error)
}

// BrowserCheckout is implemented, beside [Provider], by a provider whose
// payments only the reader's browser can create, through the provider's own
// script on a page of the merchant's, and whose API answers no page to send
// the reader to. Such a provider declares [Declaration.StoredCheckouts],
// names its payments by ids of its own, which its API reads them by and by
// nothing else, and lists no payments.
//
// Its [Provider.StartCheckout] answers [CheckoutRequest.PageURL], the
// storefront page that runs its script. The page reads what to hand the
// script from the server, which answers it from CheckoutScript, and hands the
// payment the script authorized back to the server, which completes the
// checkout with it through CompleteCheckout while the checkout's
// [Declaration.CheckoutLifetime] has not passed since it was last started,
// and through CapturedCheckout once it has, and keeps the payment's id beside
// the stored checkout, handing it back to [Provider.ListTransactions] as
// [StartedCheckout.PaymentID]. Its [Provider.ParseNotification] answers
// [CheckoutAuthorized] for a payment its script authorized, which the server
// completes the same way, and never [PurchaseCompleted]: that is what
// CompleteCheckout answers once the payment is captured.
//
// A checkout of such a provider is no checkout of the provider's until its
// script makes a payment of it, so there is nothing to read back before the
// page or a notification names the payment, and it is no [CheckoutFollower].
type BrowserCheckout interface {
	// CheckoutScript answers what the storefront page hands the provider's
	// script to start the payment of checkout by the reader buyer describes,
	// under the tenant's credentials. It sends no request to the provider.
	CheckoutScript(credentials Credentials, checkout StoredCheckout, buyer Buyer) (Script, error)
	// CompleteCheckout reads the payment paymentID names under credentials
	// and answers it as the [PurchaseCompleted] of checkout, capturing it
	// first when the script only authorized it, so that the money is
	// committed once it answers. A payment it captured before is answered
	// without being captured again. It answers [ErrPaymentMismatch], having
	// captured nothing, for a payment the account does not hold under the
	// credentials, one the script did not authorize, and one whose amount,
	// currency, or checkout differs from checkout's. The event's ID is left
	// empty, for the server to fill in with whatever reported the payment.
	CompleteCheckout(ctx context.Context, credentials Credentials, checkout StoredCheckout, paymentID string) (PurchaseCompleted, error)
	// CapturedCheckout answers the payment paymentID names as CompleteCheckout
	// does once it is captured, and captures nothing: it answers
	// [ErrPaymentNotCaptured] for a payment of checkout the script authorized
	// and nothing captured, and [ErrPaymentMismatch] for every payment
	// CompleteCheckout answers it for. The server reads a payment this way
	// once the checkout's [Declaration.CheckoutLifetime] has passed, to record
	// a payment that a completion captured before the server could keep it.
	CapturedCheckout(ctx context.Context, credentials Credentials, checkout StoredCheckout, paymentID string) (PurchaseCompleted, error)
}

// StoredCheckout is a checkout the server wrote down before it started it
// through a [BrowserCheckout], as it reads the checkout back.
type StoredCheckout struct {
	// CheckoutID is the [CheckoutRequest.CheckoutID] it was started under.
	CheckoutID string
	// Purchase is what the checkout sells, and Purchase.Price and
	// Purchase.Currency what it charges.
	Purchase Purchase
	// LineItemName, LineItems, and Discount are those of the
	// [CheckoutRequest] it was started with.
	LineItemName string
	LineItems    []LineItem
	Discount     *Discount
}

// Buyer is what the server holds of the reader a [BrowserCheckout]'s
// checkout is for, which a provider that judges a buyer by their history with
// the merchant hands its script.
type Buyer struct {
	// ID is the reader's public id.
	ID string
	// RegisteredAt is when the reader's account was made.
	RegisteredAt time.Time
	// Payments counts the payments the reader has made the tenant in the
	// checkout's currency, and AmountPaid is what they took, less what was
	// refunded of them, in its minor unit. Test payments are left out, and so
	// are those made through the provider the checkout is for, which holds
	// them itself: Paidy, the provider that judges a buyer by this, asks for
	// the history without its own payments.
	Payments   int64
	AmountPaid int64
	// LastPaidAt and LastAmount are when the latest of those payments was made
	// and what it took, and zero when there is none.
	LastPaidAt time.Time
	LastAmount int64
}

// Script is what the storefront page hands a [BrowserCheckout]'s script.
type Script struct {
	// Credentials are the tenant's values of the provider's [Field.Public]
	// fields, keyed by [Field.Name], which configure the script.
	Credentials map[string]string
	// Payload is what the script is launched with: a JSON object in the
	// provider's own shape, which the page passes on as it is beside what it
	// asks the reader for. It names the checkout's id, so that the payment the
	// script makes names it back.
	Payload json.RawMessage
}

// PublicCredentials answers the values of credentials of the [Field.Public]
// fields d declares, which a [BrowserCheckout] answers in [Script.Credentials].
func (d Declaration) PublicCredentials(credentials Credentials) map[string]string {
	public := make(map[string]string)
	for _, field := range d.Fields {
		if value := credentials[field.Name]; field.Public && value != "" {
			public[field.Name] = value
		}
	}
	return public
}

// RefundFollower is implemented, beside [Provider], by a provider that sends
// no notification of a refund. The server reads the refunds of every provider
// back through [Provider.ReadRefunds] after it has asked for one, but those of
// such a provider at once, since it has no notification to wait for. The
// provider's notifications carry no signature, as its own one could not, so
// its [Declaration.SignatureHeader] is empty.
type RefundFollower interface {
	// RefundNotification answers a notification about the refunds of the
	// payment paymentID names, which [Provider.ParseNotification] reads from
	// the provider's API as it reads every notification of the provider, and
	// answers as ReadRefunds does, but with [ErrInvalidSignature] for a payment
	// the provider does not hold.
	RefundNotification(paymentID string) []byte
}

// CheckoutFollower is implemented, beside [Provider], by a provider that
// declares [Declaration.StoredCheckouts], is no [BrowserCheckout], and may
// notify a checkout's payment once and never again, so that a notification
// the server could not take loses the payment. The server reads the payment
// of each checkout it starts through such a provider back itself, by handing
// [Provider.ParseNotification] the notification CheckoutNotification answers,
// until the checkout is paid or [Declaration.CheckoutLifetime] has passed
// since it was last started. The provider's notifications carry no
// signature, as its own one could not, so its [Declaration.SignatureHeader]
// is empty.
type CheckoutFollower interface {
	// CheckoutNotification answers a notification about the payment of the
	// checkout started under the [CheckoutRequest.CheckoutID] checkoutID,
	// which ParseNotification reads from the provider's API as it reads every
	// notification of the provider: as [PurchaseCompleted] once the checkout
	// is paid, as [CheckoutExpired] once it has closed unpaid, and as
	// [Ignored] while it can still be paid. A checkout the API does not hold
	// under the credentials, as one the provider never made does not, is
	// [ErrInvalidSignature], as it is for every notification.
	CheckoutNotification(checkoutID string) []byte
}

// NotificationSubject is what a notification of an [UnsignedNotifier] names,
// read from the notification alone: the checkout or the payment that
// [Provider.ParseNotification] would read from the provider's API.
type NotificationSubject struct {
	// CheckoutID is the [CheckoutRequest.CheckoutID] the notification names,
	// which a provider that declares [Declaration.PaymentsByCheckout] names
	// every payment by. Empty when it names a payment instead.
	CheckoutID string
	// PaymentID is the provider's own id of the payment the notification
	// names, as [PurchaseCompleted.PaymentID] names it, when it names no
	// checkout.
	PaymentID string
}

// UnsignedNotifier is implemented, beside [Provider], by every provider whose
// [Declaration.SignatureHeader] is empty, which declares
// [Declaration.StoredCheckouts] too. Such a provider reads what every
// notification names from its API under the tenant's credentials, so a
// notification anyone could have sent is a request on the tenant's quota with
// the provider. The server reads the subject of a notification first, and
// hands the provider only one that names a checkout the tenant started, or a
// payment it recorded, kept beside a checkout, or could still be paid by a
// checkout the tenant started.
type UnsignedNotifier interface {
	// NotificationSubject answers what payload names, without calling the
	// provider's API, and false for a notification ParseNotification answers
	// without calling it either: one it ignores, and one it cannot read.
	NotificationSubject(payload []byte) (NotificationSubject, bool)
}

// TestModeByCredentials is implemented, beside [Provider], by a provider whose
// test mode is a property of the credentials rather than of each payment, as
// one whose sandbox is a host of its own with keys of its own is, and whose
// payments say nothing of which of the two took them. Every payment it reads
// under credentials TestMode reports is a test, in [PurchaseCompleted.Test]
// and [Transaction.Test], and none it reads under any other credentials is.
// Its payments of one mode are held under that mode's credentials alone, so
// the server reads under a tenant's credentials the payments of the mode they
// name and no others.
type TestModeByCredentials interface {
	// TestMode reports whether credentials are those of the provider's test
	// mode.
	TestMode(credentials Credentials) bool
}

// StaffRefundKey is the idempotency key every request of one attempt of
// staff's to refund a purchase is sent under, so a provider refunds a purchase
// once however many times staff ask, until the provider has made, refused, or
// failed the refund and the purchase has moved on to its next attempt.
// RecordFailedRefundOnPurchase spells it again, to tell the failure of the
// refund in part a purchase waits for from that of any other refund.
func StaffRefundKey(purchaseID uuid.UUID, attempt int32) string {
	return fmt.Sprintf("publira-purchase-refund-%s-%d", purchaseID, attempt)
}

// UnrecordedCheckoutRefundKey is the idempotency key the refund of a paid
// checkout whose purchase cannot be recorded, as one whose reader, or whose
// episode, volume, series bundle, or coin pack, was deleted before the
// checkout was paid cannot, is sent under. It names the checkout,
// so every redelivery of the notification asks for the same refund.
func UnrecordedCheckoutRefundKey(checkoutID string) string {
	return "publira-checkout-refund-" + checkoutID
}
