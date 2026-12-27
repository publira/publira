package publicapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentsettings"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/tenantorigin"
)

// checkoutSurface resolves the surface a checkout is started from. New
// callers name it directly; older callers are mapped from the deprecated
// client field for the duration of the compatibility window.
func checkoutSurface(surface *publiratypesv1.ClientSurface, client publirav1.StartEpisodeCheckoutRequest_Client) (string, error) {
	if surface != nil {
		return callingSurface(*surface)
	}
	if client == publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE {
		return callingSurface(publiratypesv1.ClientSurface_CLIENT_SURFACE_APP)
	}
	return callingSurface(publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB)
}

// checkoutStart is what a checkout RPC has read from its request once it knows
// its session: everything the checkouts share, whatever they sell. The RPC
// checks the fields that name the sale itself, so that a request it cannot
// read spends none of the reader's allowance.
type checkoutStart struct {
	tenant dbmodels.Tenant
	user   dbmodels.User
	// action is the allowance the checkout spends.
	action  readerAction
	surface string
	// promotionCode is empty for a checkout that carries no code, or takes
	// none.
	promotionCode string
	// provider and locale are as the request names them, empty for neither.
	provider string
	locale   string
}

// preparedCheckout is what a checkout is started with, whatever it sells.
type preparedCheckout struct {
	tenant   dbmodels.Tenant
	readerID uuid.UUID
	client   checkoutClient
	provider paymentprovider.Provider
	// currency is the tenant's, which the provider charges in.
	currency    string
	credentials paymentprovider.Credentials
	// readerLocale is the language the checkout page names the sale in.
	readerLocale string
}

// prepareCheckout spends the reader's allowance and answers what a checkout is
// started with, or refuses one the tenant cannot sell from the surface,
// whatever it is of. Every checkout goes through it before it reads what it
// sells, so a rule about starting one holds for all of them.
func (s *apiServer) prepareCheckout(ctx context.Context, start checkoutStart) (preparedCheckout, error) {
	tenant := start.tenant
	if err := s.chargeReaderAction(ctx, start.action, tenant.ID, start.user.ID); err != nil {
		return preparedCheckout{}, err
	}
	if err := s.chargePromotionCodeAttempt(ctx, tenant.ID, start.user.ID, start.promotionCode); err != nil {
		return preparedCheckout{}, err
	}
	if start.surface == "app" {
		if err := s.refuseCheckoutForStoreRoute(ctx, tenant.ID); err != nil {
			return preparedCheckout{}, err
		}
	}
	origin, err := s.checkoutOrigin(ctx, tenant)
	if err != nil {
		return preparedCheckout{}, err
	}
	provider, currency, credentials, err := s.loadCheckoutProvider(ctx, tenant.ID, start.provider)
	if err != nil {
		return preparedCheckout{}, err
	}
	readerLocale, err := readerLocaleOf(start.locale, tenant)
	if err != nil {
		return preparedCheckout{}, err
	}
	client := checkoutClient{origin: origin}
	if start.surface == "app" {
		client.appLocale, err = locale.Resolve(tenant.DefaultLocale)
		if err != nil {
			return preparedCheckout{}, s.internalError(ctx, "tenant default locale is not a supported locale", err, "tenant_id", tenant.ID.String())
		}
	}
	return preparedCheckout{
		tenant:       tenant,
		readerID:     start.user.ID,
		client:       client,
		provider:     provider,
		currency:     currency,
		credentials:  credentials,
		readerLocale: readerLocale,
	}, nil
}

// checkoutOrigin answers the origin of the tenant's site, which a checkout
// returns the reader to, or failed_precondition for a tenant with no domain.
func (s *apiServer) checkoutOrigin(ctx context.Context, tenant dbmodels.Tenant) (*url.URL, error) {
	origin, err := s.tenantURLScheme.Site(tenant)
	if errors.Is(err, tenantorigin.ErrDomainNotConfigured) {
		s.logger.WarnContext(ctx, "checkout refused because tenant domain is not configured", "tenant_id", tenant.ID.String())
		return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}
	if err != nil {
		return nil, s.internalError(ctx, "failed to build the tenant site origin", err, "tenant_id", tenant.ID.String())
	}
	return origin, nil
}

// checkoutItem is what a checkout sells: one of an episode, a volume, a coin
// pack, or the rest of a series. The reader's earlier checkouts of it decide
// which checkout the next one is.
type checkoutItem struct {
	episodeID  uuid.UUID
	volumeID   uuid.UUID
	coinPackID uuid.UUID
	seriesID   uuid.UUID
}

// logAttrs names the item in a log line.
func (i checkoutItem) logAttrs() []any {
	switch {
	case i.volumeID != uuid.Nil:
		return []any{"volume_id", i.volumeID.String()}
	case i.coinPackID != uuid.Nil:
		return []any{"coin_pack_id", i.coinPackID.String()}
	case i.seriesID != uuid.Nil:
		return []any{"series_id", i.seriesID.String()}
	default:
		return []any{"episode_id", i.episodeID.String()}
	}
}

// lastCheckoutIDs answers the reader's last checkout of item the provider
// reported expired, and the one that made their latest purchase of it, each
// empty for none.
func (s *apiServer) lastCheckoutIDs(ctx context.Context, tenantID, readerID uuid.UUID, item checkoutItem) (expired, paid string, err error) {
	queries := s.queriesFor(ctx)
	var readExpired, readPaid func() (string, error)
	switch {
	case item.volumeID != uuid.Nil:
		params := dbmodels.GetExpiredVolumeCheckoutIDParams{TenantID: tenantID, UserID: readerID, VolumeID: item.volumeID}
		readExpired = func() (string, error) { return queries.GetExpiredVolumeCheckoutID(ctx, params) }
		readPaid = func() (string, error) {
			return queries.GetLastPaidVolumeCheckoutID(ctx, dbmodels.GetLastPaidVolumeCheckoutIDParams(params))
		}
	case item.coinPackID != uuid.Nil:
		params := dbmodels.GetExpiredCoinPackCheckoutIDParams{TenantID: tenantID, UserID: readerID, CoinPackID: item.coinPackID}
		readExpired = func() (string, error) { return queries.GetExpiredCoinPackCheckoutID(ctx, params) }
		readPaid = func() (string, error) {
			return queries.GetLastPaidCoinPackCheckoutID(ctx, dbmodels.GetLastPaidCoinPackCheckoutIDParams(params))
		}
	case item.seriesID != uuid.Nil:
		params := dbmodels.GetExpiredSeriesBundleCheckoutIDParams{TenantID: tenantID, UserID: readerID, SeriesID: item.seriesID}
		readExpired = func() (string, error) { return queries.GetExpiredSeriesBundleCheckoutID(ctx, params) }
		readPaid = func() (string, error) {
			return queries.GetLastPaidSeriesBundleCheckoutID(ctx, dbmodels.GetLastPaidSeriesBundleCheckoutIDParams(params))
		}
	default:
		params := dbmodels.GetExpiredCheckoutIDParams{TenantID: tenantID, UserID: readerID, EpisodeID: item.episodeID}
		readExpired = func() (string, error) { return queries.GetExpiredCheckoutID(ctx, params) }
		readPaid = func() (string, error) {
			return queries.GetLastPaidCheckoutID(ctx, dbmodels.GetLastPaidCheckoutIDParams(params))
		}
	}
	keyvals := append([]any{"tenant_id", tenantID.String()}, item.logAttrs()...)
	if expired, err = readExpired(); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", "", s.internalDBError(ctx, "failed to read the reader's expired checkout", err, keyvals...)
	}
	if paid, err = readPaid(); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", "", s.internalDBError(ctx, "failed to read the reader's last paid checkout", err, keyvals...)
	}
	return expired, paid, nil
}

// checkoutKey builds the idempotency key of a checkout from the reader's last
// checkout of the same item that expired and the last they paid.
type checkoutKey func(expiredCheckoutID, paidCheckoutID string) (string, error)

// checkoutKeyOf is the key of a checkout whose request carries everything
// about its sale, which is every one but the rest of a series.
func checkoutKeyOf(checkout paymentprovider.CheckoutRequest) checkoutKey {
	return func(expiredCheckoutID, paidCheckoutID string) (string, error) {
		return checkoutIdempotencyKey(checkout, expiredCheckoutID, paidCheckoutID)
	}
}

// startPreparedCheckout starts checkout, which sells item, and answers the URL
// the reader pays at. key names it, and prepare is what
// [apiServer.startNextCheckout] runs under each key, nil for nothing.
func (s *apiServer) startPreparedCheckout(
	ctx context.Context,
	prepared preparedCheckout,
	item checkoutItem,
	checkout paymentprovider.CheckoutRequest,
	key checkoutKey,
	prepare func(*paymentprovider.CheckoutRequest) error,
) (string, error) {
	expiredCheckoutID, paidCheckoutID, err := s.lastCheckoutIDs(ctx, prepared.tenant.ID, prepared.readerID, item)
	if err != nil {
		return "", err
	}
	keyvals := append(item.logAttrs(), "kind", string(checkout.Purchase.Kind))
	return s.startNextCheckout(ctx, prepared.provider, prepared.credentials, checkout, expiredCheckoutID, func(expiredCheckoutID string) (string, error) {
		return key(expiredCheckoutID, paidCheckoutID)
	}, prepare, "failed to start a checkout with the payment provider", keyvals...)
}

// startPromotedCheckout starts checkout of sale, an episode's or a volume's,
// with applied taken off its price. The zero applied is no code.
func (s *apiServer) startPromotedCheckout(
	ctx context.Context,
	prepared preparedCheckout,
	code string,
	applied appliedPromotionCode,
	sale promotionSale,
	checkout paymentprovider.CheckoutRequest,
) (string, error) {
	applied.discount(&checkout)
	// The code is held for the sale before the provider is asked, since the
	// reader can pay as soon as it answers, and let go of again if the
	// checkout does not start.
	held := heldPromotionCode{release: func(context.Context) {}}
	if applied.id != uuid.Nil {
		var err error
		if held, err = s.holdPromotionCode(ctx, prepared.tenant.ID, prepared.readerID, code, sale, checkoutHoldLifetime(prepared.provider)); err != nil {
			return "", err
		}
		if _, identified := prepared.provider.(paymentprovider.CheckoutWithIDStarter); identified {
			checkout.PromotionCodeHoldAttemptID = held.attemptID
		}
	}
	item := checkoutItem{episodeID: sale.episodeID, volumeID: sale.volumeID}
	checkoutURL, err := s.startPreparedCheckout(ctx, prepared, item, checkout, checkoutKeyOf(checkout), nil)
	if err != nil {
		held.release(ctx)
		return "", err
	}
	return checkoutURL, nil
}

// refuseCheckoutForStoreRoute answers failed_precondition for a tenant whose
// app sells through the store: that app may not send a reader to the external
// checkout, whatever an out-of-date build asks for.
func (s *apiServer) refuseCheckoutForStoreRoute(ctx context.Context, tenantID uuid.UUID) error {
	route, err := s.appPurchaseRoute(ctx, tenantID)
	if err != nil {
		return err
	}
	if route == paymentsettings.RouteStore {
		return connect.NewError(connect.CodeFailedPrecondition, "the app sells through the store")
	}
	return nil
}

// appPurchaseRoute answers how the tenant's app sells. A tenant that saved no
// settings sells through the external checkout.
func (s *apiServer) appPurchaseRoute(ctx context.Context, tenantID uuid.UUID) (string, error) {
	stored, err := s.queriesFor(ctx).GetTenantAppPurchaseRoute(ctx, tenantID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return paymentsettings.RouteExternalCheckout, nil
		}
		return "", s.internalDBError(ctx, "failed to get tenant app purchase route", err, "tenant_id", tenantID.String())
	}
	route, err := paymentsettings.ResolveAppPurchaseRoute(stored)
	if err != nil {
		return "", s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenantID.String())
	}
	return route, nil
}

// checkoutIdempotencyKey names one reader's checkout of one episode, of one
// volume, or of one pack, by everything the request sends, so a retried request reuses the provider's
// checkout. A provider refuses a key it has seen sent with other parameters, or
// answers with the checkout it made for them, and any of those parameters can
// change between two attempts of the same reader: an editor can change the
// episode's price, reading period, or title, and the return URLs differ
// between the storefront and the app. The key therefore covers the whole
// request rather than a list of its fields, which a field added later would
// not be on.
//
// A provider also keeps answering a key with its checkout after that checkout
// has expired, for as long as it remembers the key, which would send a reader
// who comes back later to a checkout they can no longer pay. The key therefore
// names expiredCheckoutID too, the reader's last checkout of the episode the
// provider reported expired, so each expiry moves the next attempt onto a new
// checkout. Empty is a reader who has let none expire.
//
// The same holds for a checkout the reader paid: once the purchase it made
// stops opening the episode — a rental or a reading period running out — the
// reader may buy again with the very request they paid with before, and the
// provider would answer it with the completed checkout. The key therefore
// names paidCheckoutID as well, the checkout of the reader's latest purchase
// of the episode, so each payment moves the next attempt onto a new checkout.
// Empty is a reader who has paid for none.
//
// A provider that declares [paymentprovider.Declaration.StoredCheckouts] need
// report no expiry, so the key of its checkout is the one
// [apiServer.nextCheckoutKey] arrives at from this one, which takes a checkout
// past its lifetime for one that expired, and [apiServer.startNextCheckout]
// moves on from one the provider answers as expired when it is started.
func checkoutIdempotencyKey(req paymentprovider.CheckoutRequest, expiredCheckoutID, paidCheckoutID string) (string, error) {
	sum, err := checkoutRequestDigest(req, expiredCheckoutID, paidCheckoutID, nil)
	if err != nil {
		return "", err
	}
	purchase := req.Purchase
	if purchase.CoinPackID != uuid.Nil {
		return fmt.Sprintf("coin-pack-checkout:%s:%s:%s:%x", purchase.TenantID, purchase.ReaderID, purchase.CoinPackID, sum), nil
	}
	if purchase.VolumeID != uuid.Nil {
		return fmt.Sprintf("volume-checkout:%s:%s:%s:%x", purchase.TenantID, purchase.ReaderID, purchase.VolumeID, sum), nil
	}
	return fmt.Sprintf("episode-checkout:%s:%s:%s:%x", purchase.TenantID, purchase.ReaderID, purchase.EpisodeID, sum), nil
}

// checkoutRequestDigest is the part of an idempotency key that names the
// request, the expired checkout, and the paid one, and terms, which a caller
// that writes down more about the sale than the request carries passes. A nil
// terms leaves the encoding as it was before terms existed, so the key of an
// episode's or a volume's checkout does not change.
func checkoutRequestDigest(req paymentprovider.CheckoutRequest, expiredCheckoutID, paidCheckoutID string, terms any) ([]byte, error) {
	req.IdempotencyKey = ""
	encoded, err := json.Marshal(struct {
		Request           paymentprovider.CheckoutRequest
		ExpiredCheckoutID string
		PaidCheckoutID    string
		Terms             any `json:",omitempty"`
	}{req, expiredCheckoutID, paidCheckoutID, terms})
	if err != nil {
		return nil, fmt.Errorf("encode checkout request: %w", err)
	}
	sum := sha256.Sum256(encoded)
	return sum[:16], nil
}

// nextCheckoutKey answers the idempotency key of the reader's next checkout
// through provider, which key builds from the reader's last checkout that can
// no longer be paid, starting from expiredCheckoutID, the last one the
// provider reported expired, or the error the RPC answers, logged with
// keyvals.
//
// A provider that declares [paymentprovider.Declaration.StoredCheckouts] may
// report no expiry, and answers a checkout id it has seen with the checkout it
// made for it, expired or not, so the key would keep naming a checkout the
// reader can no longer pay. Such a checkout is taken for expired once
// [paymentprovider.Declaration.CheckoutLifetime] has passed since it was
// first started, the earliest the provider could have made it. A retry may be
// what made it, so it may still be payable for a while, but bounding it by
// its last start instead would let a reader who keeps retrying a checkout
// that ran out be sent back to it every time. The key is then built again
// from that checkout, and from the next one in turn, until it names one not
// yet started or still within its lifetime. A provider's report of the expiry
// leads to the same key, so a report arriving after the reader has moved on
// sends them nowhere else. Every other provider reports its expiries, and its
// key is the one key builds first.
func (s *apiServer) nextCheckoutKey(
	ctx context.Context,
	provider paymentprovider.Provider,
	tenantID uuid.UUID,
	expiredCheckoutID string,
	key func(expiredCheckoutID string) (string, error),
	keyvals ...any,
) (string, error) {
	declaration := provider.Declaration()
	for {
		idempotencyKey, err := key(expiredCheckoutID)
		if err != nil {
			args := append([]any{"tenant_id", tenantID.String()}, keyvals...)
			return "", s.internalError(ctx, "failed to build the checkout idempotency key", err, args...)
		}
		if !declaration.StoredCheckouts {
			return idempotencyKey, nil
		}
		checkoutID := paymentprovider.StoredCheckoutID(idempotencyKey)
		lapsed, err := s.queriesFor(ctx).IsPaymentCheckoutLapsed(ctx, dbmodels.IsPaymentCheckoutLapsedParams{
			LifetimeSeconds: declaration.CheckoutLifetime.Seconds(),
			TenantID:        tenantID,
			Provider:        declaration.ID,
			CheckoutID:      checkoutID,
		})
		if errors.Is(err, sql.ErrNoRows) || (err == nil && !lapsed) {
			return idempotencyKey, nil
		}
		if err != nil {
			args := append([]any{"tenant_id", tenantID.String(), "provider", declaration.ID, "checkout_id", checkoutID}, keyvals...)
			return "", s.internalDBError(ctx, "failed to read whether a checkout has lapsed", err, args...)
		}
		expiredCheckoutID = checkoutID
	}
}

// errStartedCheckoutExpired is what [apiServer.startCheckout] answers for a
// checkout the provider answered [paymentprovider.ErrCheckoutExpired] for,
// once the expiry is recorded, so that [apiServer.startNextCheckout] starts
// the next one.
var errStartedCheckoutExpired = errors.New("the payment provider answered the checkout as expired")

// startNextCheckout starts the reader's next checkout through provider and
// answers the URL the reader pays at, or the error the RPC answers, logging a
// failure of the provider's as message with keyvals. The checkout is started
// under the idempotency key [apiServer.nextCheckoutKey] arrives at from
// expiredCheckoutID with key, after prepare, when it is not nil, has written
// down under that key what checkout sells beyond what it carries, as a
// checkout of the rest of a series writes down its bundle.
//
// A provider that declares [paymentprovider.Declaration.StoredCheckouts] may
// set how long its checkouts can be paid on a clock of its own, shorter than
// [paymentprovider.Declaration.CheckoutLifetime], and notify no expiry, so the
// key may name a checkout that ran out. The provider answers that one with
// [paymentprovider.ErrCheckoutExpired], which [apiServer.startCheckout]
// records as the provider's [paymentprovider.CheckoutExpired] would be
// recorded, and the checkout is started once more under the key that moves
// on from it, the one the reader's next attempt would arrive at, so the reader
// is sent to a checkout they can pay rather than answered an error. It is
// started once more and no further: a checkout the provider is handed for the
// first time cannot have run out, so a provider that answers the next one as
// expired as well is answering one started before too, and the RPC answers
// unavailable rather than walk on through however many there are. That
// expiry is recorded as well, so the reader's next attempt moves on from it.
func (s *apiServer) startNextCheckout(
	ctx context.Context,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	checkout paymentprovider.CheckoutRequest,
	expiredCheckoutID string,
	key func(expiredCheckoutID string) (string, error),
	prepare func(*paymentprovider.CheckoutRequest) error,
	message string,
	keyvals ...any,
) (string, error) {
	for restarted := false; ; restarted = true {
		idempotencyKey, err := s.nextCheckoutKey(ctx, provider, checkout.Purchase.TenantID, expiredCheckoutID, key, keyvals...)
		if err != nil {
			return "", err
		}
		checkout.IdempotencyKey = idempotencyKey
		if prepare != nil {
			if err := prepare(&checkout); err != nil {
				return "", err
			}
		}
		checkoutURL, err := s.startCheckout(ctx, provider, credentials, checkout, message, keyvals...)
		if !errors.Is(err, errStartedCheckoutExpired) {
			return checkoutURL, err
		}
		if restarted {
			args := append([]any{"error", err, "tenant_id", checkout.Purchase.TenantID.String(), "provider", provider.Declaration().ID}, keyvals...)
			s.logger.ErrorContext(ctx, message, args...)
			return "", connect.NewError(connect.CodeUnavailable, "failed to start checkout")
		}
		expiredCheckoutID = paymentprovider.StoredCheckoutID(idempotencyKey)
	}
}

// startCheckout starts checkout through provider and answers the URL the
// reader pays at, or the error the RPC answers, logging a failure of the
// provider's as message with keyvals. A provider that declares
// [paymentprovider.Declaration.StoredCheckouts] cannot carry the purchase to
// its notification, so the purchase is written down first, under the id the
// checkout is started with, for the notification to find it by: before the
// provider is asked, since the reader can pay as soon as it answers. A
// [paymentprovider.CheckoutFollower] may notify the payment only once, so the
// worker is set to read it back as well, at the same point and for the same
// reason. What the checkout shows the reader and where it returns them is
// written down beside the purchase, for the storefront page that runs the
// script of a [paymentprovider.BrowserCheckout], which the checkout is
// started on and which reads it back. A checkout such a provider answers as
// expired is recorded as its [paymentprovider.CheckoutExpired] would be, and
// answered as errStartedCheckoutExpired, which [apiServer.startNextCheckout]
// moves on from.
func (s *apiServer) startCheckout(
	ctx context.Context,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	checkout paymentprovider.CheckoutRequest,
	message string,
	keyvals ...any,
) (string, error) {
	tenantID, providerID := checkout.Purchase.TenantID, provider.Declaration().ID
	if provider.Declaration().StoredCheckouts {
		checkout.CheckoutID = paymentprovider.StoredCheckoutID(checkout.IdempotencyKey)
		if _, browser := provider.(paymentprovider.BrowserCheckout); browser {
			pageURL, err := browserCheckoutPageURL(checkout.SuccessURL, providerID, checkout.CheckoutID)
			if err != nil {
				return "", s.internalError(ctx, "failed to name the page of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
			}
			checkout.PageURL = pageURL
		}
		purchase, err := json.Marshal(checkout.Purchase)
		if err != nil {
			return "", s.internalError(ctx, "failed to encode the purchase of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
		}
		request, err := json.Marshal(storedCheckoutRequest{
			LineItemName: checkout.LineItemName,
			LineItems:    checkout.LineItems,
			Discount:     checkout.Discount,
			SuccessURL:   checkout.SuccessURL,
			CancelURL:    checkout.CancelURL,
		})
		if err != nil {
			return "", s.internalError(ctx, "failed to encode the request of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
		}
		requestJSON := json.RawMessage(request)
		if err := s.queriesFor(ctx).RecordPaymentCheckout(ctx, dbmodels.RecordPaymentCheckoutParams{
			TenantID:   tenantID,
			Provider:   providerID,
			CheckoutID: checkout.CheckoutID,
			Purchase:   purchase,
			Request:    &requestJSON,
		}); err != nil {
			return "", s.internalDBError(ctx, "failed to record the purchase of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
		}
		if _, follows := provider.(paymentprovider.CheckoutFollower); follows {
			if err := outbox.QueuePaymentCheckoutFollow(ctx, s.queriesFor(ctx), tenantID, providerID, checkout.CheckoutID); err != nil {
				return "", s.internalDBError(ctx, "failed to queue the reading back of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
			}
		}
	}
	var checkoutURL string
	var err error
	if starter, identified := provider.(paymentprovider.CheckoutWithIDStarter); providerID == stripe.ID && identified && checkout.PromotionCodeHoldAttemptID != uuid.Nil {
		var checkoutID string
		checkoutURL, checkoutID, err = starter.StartCheckoutWithID(ctx, credentials, checkout)
		if err == nil && checkoutID == "" {
			err = errors.New("payment provider returned a checkout without an ID")
		}
		if err == nil {
			if err := s.bindPromotionCodeCheckout(ctx, checkoutID, checkout.Purchase, checkout.PromotionCodeHoldAttemptID); err != nil {
				return "", s.internalDBError(ctx, "failed to bind a promotion code to its checkout", err, "tenant_id", tenantID.String(), "provider", providerID)
			}
		}
	} else {
		checkoutURL, err = provider.StartCheckout(ctx, credentials, checkout)
	}
	if provider.Declaration().StoredCheckouts && errors.Is(err, paymentprovider.ErrCheckoutExpired) {
		if err := s.payments(ctx).RecordExpiredCheckout(ctx, tenantID, providerID, paymentprovider.CheckoutExpired{CheckoutID: checkout.CheckoutID, Purchase: checkout.Purchase}); err != nil {
			return "", s.internalDBError(ctx, "failed to record an expired checkout", err, "tenant_id", tenantID.String(), "provider", providerID, "checkout_id", checkout.CheckoutID)
		}
		return "", errStartedCheckoutExpired
	}
	if err != nil {
		args := append([]any{"error", err, "tenant_id", tenantID.String(), "provider", providerID}, keyvals...)
		s.logger.ErrorContext(ctx, message, args...)
		return "", connect.NewError(connect.CodeUnavailable, "failed to start checkout")
	}
	return checkoutURL, nil
}
