package publicapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/coinledger"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentrefund"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

const (
	defaultPurchasePageSize = int32(20)
	maxPurchasePageSize     = int32(100)

	maxPaymentWebhookPayload = 64 << 10
)

// checkoutSurface resolves the surface a checkout is started from. New
// callers name it directly; older callers are mapped from the deprecated
// client field for the duration of the compatibility window.
func checkoutSurface(surface *publirattypesv1.ClientSurface, client publirav1.StartEpisodeCheckoutRequest_Client) (string, error) {
	if surface != nil {
		return callingSurface(*surface)
	}
	if client == publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE {
		return callingSurface(publirattypesv1.ClientSurface_CLIENT_SURFACE_APP)
	}
	return callingSurface(publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB)
}

func (s *apiServer) StartEpisodeCheckout(
	ctx context.Context,
	req *publirav1.StartEpisodeCheckoutRequest,
) (*publirav1.StartEpisodeCheckoutResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	episodeID, err := requestRecordID("episode_id", req.EpisodeId)
	if err != nil {
		return nil, err
	}
	surface, err := checkoutSurface(req.Surface, req.Client) //nolint:staticcheck // read the deprecated field for requests from the previous release
	if err != nil {
		return nil, err
	}
	kind, err := protomapper.PurchaseKindFromRequest(req.Kind)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "kind")
	}

	promotionCode := promotionCodeOf(req.PromotionCode)
	if err := s.chargeReaderAction(ctx, actionStartPurchaseCheckout, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.chargePromotionCodeAttempt(ctx, tenant.ID, user.ID, promotionCode); err != nil {
		return nil, err
	}
	if surface == "app" {
		if err := s.refuseCheckoutForStoreRoute(ctx, tenant.ID); err != nil {
			return nil, err
		}
	}
	origin, err := s.tenantURLScheme.Site(tenant)
	if errors.Is(err, tenantorigin.ErrDomainNotConfigured) {
		s.logger.WarnContext(ctx, "checkout refused because tenant domain is not configured", "tenant_id", tenant.ID.String())
		return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}
	if err != nil {
		return nil, s.internalError(ctx, "failed to build the tenant site origin", err, "tenant_id", tenant.ID.String())
	}
	provider, checkoutCurrency, credentials, err := s.loadCheckoutProvider(ctx, tenant.ID, req.Provider)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	// The checkout page names the episode in the reader's language.
	sale, err := s.resolveEpisodeSale(ctx, tenant.ID, user.ID, episodeID, surface, kind, readerLocale)
	if err != nil {
		return nil, err
	}
	episode, price, readingPeriodHours := sale.episode, sale.price, sale.readingPeriodHours
	var applied appliedPromotionCode
	if promotionCode != "" {
		if applied, err = s.applyPromotionCode(ctx, s.queriesFor(ctx), tenant.ID, user.ID, promotionCode, promotionSale{episodeID: episode.ID, kind: kind, price: price}); err != nil {
			return nil, err
		}
	}

	successURL := purchaseReturnURL(origin, episode.SeriesPublicID, episode.PublicID, "success")
	cancelURL := purchaseReturnURL(origin, episode.SeriesPublicID, episode.PublicID, "cancelled")
	if surface == "app" {
		locale, err := locale.Resolve(tenant.DefaultLocale)
		if err != nil {
			return nil, s.internalError(ctx, "tenant default locale is not a supported locale", err, "tenant_id", tenant.ID.String())
		}
		successURL = mobilePurchaseReturnURL(origin, locale, episode.PublicID, "success")
		cancelURL = mobilePurchaseReturnURL(origin, locale, episode.PublicID, "cancelled")
	}
	// A code that takes the whole price off leaves nothing for a provider to
	// charge, so the purchase is recorded here and the reader is sent where a
	// paid checkout would have returned them.
	if applied.id != uuid.Nil && applied.price == 0 {
		if _, err := s.grantPurchaseWithPromotionCode(ctx, tenant.ID, user.ID, promotionCode, grantedSale{
			episodeID:          episode.ID,
			kind:               kind,
			listPrice:          price,
			readingPeriodHours: readingPeriodHours,
			currency:           checkoutCurrency,
		}); err != nil {
			return nil, err
		}
		return &publirav1.StartEpisodeCheckoutResponse{CheckoutUrl: successURL}, nil
	}

	lineItemName := episode.Title
	if kind == paymentprovider.KindRental {
		code, err := locale.Resolve(readerLocale)
		if err != nil {
			return nil, s.internalError(ctx, "reader locale is not a supported locale", err, "tenant_id", tenant.ID.String())
		}
		lineItemName, err = rentalLineItemName(code, episode.Title, readingPeriodHours)
		if err != nil {
			return nil, s.internalError(ctx, "failed to name the rental line item", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
	}
	checkout := paymentprovider.CheckoutRequest{
		Purchase: paymentprovider.Purchase{
			TenantID:           tenant.ID,
			ReaderID:           user.ID,
			EpisodeID:          episode.ID,
			Kind:               kind,
			Price:              price,
			Currency:           checkoutCurrency,
			ReadingPeriodHours: readingPeriodHours,
		},
		LineItemName: lineItemName,
		SuccessURL:   successURL,
		CancelURL:    cancelURL,
	}
	applied.discount(&checkout)
	expiredCheckoutID, err := s.queriesFor(ctx).GetExpiredCheckoutID(ctx, dbmodels.GetExpiredCheckoutIDParams{
		TenantID:  tenant.ID,
		UserID:    user.ID,
		EpisodeID: episode.ID,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the reader's expired checkout", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	paidCheckoutID, err := s.queriesFor(ctx).GetLastPaidCheckoutID(ctx, dbmodels.GetLastPaidCheckoutIDParams{
		TenantID:  tenant.ID,
		UserID:    user.ID,
		EpisodeID: episode.ID,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the reader's last paid checkout", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	// The code is held for the sale before the provider is asked, since the
	// reader can pay as soon as it answers, and let go of again if the
	// checkout does not start.
	held := heldPromotionCode{release: func(context.Context) {}}
	if applied.id != uuid.Nil {
		if held, err = s.holdPromotionCode(ctx, tenant.ID, user.ID, promotionCode, promotionSale{episodeID: episode.ID, kind: kind, price: price}, checkoutHoldLifetime(provider)); err != nil {
			return nil, err
		}
		if _, identified := provider.(paymentprovider.CheckoutWithIDStarter); identified {
			checkout.PromotionCodeHoldAttemptID = held.attemptID
		}
	}
	checkoutURL, err := s.startNextCheckout(ctx, provider, credentials, checkout, expiredCheckoutID, func(expiredCheckoutID string) (string, error) {
		return checkoutIdempotencyKey(checkout, expiredCheckoutID, paidCheckoutID)
	}, nil, "failed to start a checkout with the payment provider", "episode_id", episode.ID.String())
	if err != nil {
		held.release(ctx)
		return nil, err
	}
	return &publirav1.StartEpisodeCheckoutResponse{CheckoutUrl: checkoutURL}, nil
}

// rentalLineItemName is what the checkout of a rental calls the sale: the
// episode's title with the period it is rented for, so the payment page says
// which of the two sales the reader is paying for where the permanent copy's
// says the title alone. It is written in the reader's locale, the language
// the title is given in.
func rentalLineItemName(code, episodeTitle string, rentalPeriodHours int32) (string, error) {
	return locale.Message(code, "checkout.rental_line_item", map[string]any{
		"episode_title": episodeTitle,
		"hours":         int(rentalPeriodHours),
	})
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

type purchasePageRow struct {
	id              uuid.UUID
	kind            string
	priceAtPurchase int32
	currency        string
	expiresAt       sql.NullTime
	revokedAt       sql.NullTime
	refundedAmount  sql.NullInt32
	refundedAt      sql.NullTime
	purchasedAt     time.Time
	taxRateBps      sql.NullInt32
	taxAmount       sql.NullInt32
	// coinsSpent is the coins a purchase paid with coins spent, and zero on
	// any other purchase.
	coinsSpent        int32
	episodeID         uuid.NullUUID
	episodePublicID   string
	episodeTitle      string
	episodeLocale     string
	episodeOrderIndex int32
	volumeID          uuid.NullUUID
	volumePublicID    string
	volumeTitle       string
	volumeOrderIndex  int32
	seriesBundleID    uuid.NullUUID
	// seriesBundleEpisodeCount and seriesBundleDiscountPercent describe the
	// bundle bought, and are zero on any other purchase.
	seriesBundleEpisodeCount    int32
	seriesBundleDiscountPercent int32
	coinPackID                  uuid.NullUUID
	// coinPackPublicID, coinPackCoins, and coinPackBonusCoins describe the
	// pack bought as the reader was shown it, and are zero on any other
	// purchase.
	coinPackPublicID   string
	coinPackCoins      int32
	coinPackBonusCoins int32
	// seriesID is NULL on a purchase of a pack, which is of no series.
	seriesID       uuid.NullUUID
	seriesPublicID string
	seriesTitle    string
	seriesLocale   string
	// listPrice is the price before a promotion code's discount, and
	// promotionCode the tenant's code that took it, empty for none.
	listPrice     int32
	promotionCode string
	// store is the store that charged the reader, NULL for every other
	// purchase.
	store sql.NullString
	// revocationReason is why the purchase was revoked, NULL while it is not,
	// and staffRefundRequestedAmount the refund in part staff asked for that
	// the provider has yet to report, NULL while none waits.
	revocationReason           sql.NullString
	staffRefundRequestedAmount sql.NullInt32
	// disputed is whether a dispute has been reported on the purchase's
	// payment, open, won, or lost.
	disputed bool
}

func mapPurchaseDescRows(rows []dbmodels.ListMyPurchasesDescRow) []purchasePageRow {
	mapped := make([]purchasePageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, purchasePageRow{
			id:                          row.ID,
			kind:                        row.Kind,
			priceAtPurchase:             row.PriceAtPurchase,
			currency:                    row.Currency,
			expiresAt:                   row.ExpiresAt,
			revokedAt:                   row.RevokedAt,
			refundedAmount:              row.RefundedAmount,
			taxRateBps:                  row.TaxRateBps,
			taxAmount:                   row.TaxAmount,
			refundedAt:                  row.RefundedAt,
			purchasedAt:                 row.PurchasedAt,
			coinsSpent:                  row.CoinsSpent,
			episodeID:                   row.EpisodeID,
			episodePublicID:             row.EpisodePublicID.String,
			episodeTitle:                row.EpisodeTitle,
			episodeLocale:               row.EpisodeTitleLocale,
			episodeOrderIndex:           row.EpisodeOrderIndex.Int32,
			volumeID:                    row.VolumeID,
			volumePublicID:              row.VolumePublicID.String,
			volumeTitle:                 row.VolumeTitle.String,
			volumeOrderIndex:            row.VolumeOrderIndex.Int32,
			seriesBundleID:              row.SeriesBundleID,
			seriesBundleEpisodeCount:    row.SeriesBundleEpisodeCount,
			seriesBundleDiscountPercent: row.SeriesBundleDiscountPercent.Int32,
			coinPackID:                  row.CoinPackID,
			coinPackPublicID:            row.CoinPackPublicID.String,
			coinPackCoins:               row.CoinPackCoins.Int32,
			coinPackBonusCoins:          row.CoinPackBonusCoins.Int32,
			seriesID:                    row.SeriesID,
			seriesPublicID:              row.SeriesPublicID.String,
			seriesTitle:                 row.SeriesTitle,
			seriesLocale:                row.SeriesTitleLocale,
			listPrice:                   row.ListPrice,
			promotionCode:               row.PromotionCode,
			store:                       row.Store,
			revocationReason:            row.RevocationReason,
			staffRefundRequestedAmount:  row.StaffRefundRequestedAmount,
			disputed:                    row.Disputed,
		})
	}
	return mapped
}

func mapPurchaseAscRows(rows []dbmodels.ListMyPurchasesAscRow) []purchasePageRow {
	mapped := make([]purchasePageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, purchasePageRow{
			id:                          row.ID,
			kind:                        row.Kind,
			priceAtPurchase:             row.PriceAtPurchase,
			currency:                    row.Currency,
			expiresAt:                   row.ExpiresAt,
			revokedAt:                   row.RevokedAt,
			refundedAmount:              row.RefundedAmount,
			taxRateBps:                  row.TaxRateBps,
			taxAmount:                   row.TaxAmount,
			refundedAt:                  row.RefundedAt,
			purchasedAt:                 row.PurchasedAt,
			coinsSpent:                  row.CoinsSpent,
			episodeID:                   row.EpisodeID,
			episodePublicID:             row.EpisodePublicID.String,
			episodeTitle:                row.EpisodeTitle,
			episodeLocale:               row.EpisodeTitleLocale,
			episodeOrderIndex:           row.EpisodeOrderIndex.Int32,
			volumeID:                    row.VolumeID,
			volumePublicID:              row.VolumePublicID.String,
			volumeTitle:                 row.VolumeTitle.String,
			volumeOrderIndex:            row.VolumeOrderIndex.Int32,
			seriesBundleID:              row.SeriesBundleID,
			seriesBundleEpisodeCount:    row.SeriesBundleEpisodeCount,
			seriesBundleDiscountPercent: row.SeriesBundleDiscountPercent.Int32,
			coinPackID:                  row.CoinPackID,
			coinPackPublicID:            row.CoinPackPublicID.String,
			coinPackCoins:               row.CoinPackCoins.Int32,
			coinPackBonusCoins:          row.CoinPackBonusCoins.Int32,
			seriesID:                    row.SeriesID,
			seriesPublicID:              row.SeriesPublicID.String,
			seriesTitle:                 row.SeriesTitle,
			seriesLocale:                row.SeriesTitleLocale,
			listPrice:                   row.ListPrice,
			promotionCode:               row.PromotionCode,
			store:                       row.Store,
			revocationReason:            row.RevocationReason,
			staffRefundRequestedAmount:  row.StaffRefundRequestedAmount,
			disputed:                    row.Disputed,
		})
	}
	return mapped
}

func (s *apiServer) purchasePage(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface string,
	locale string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]purchasePageRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListMyPurchasesDescParams{
		TenantID:          tenantID,
		UserID:            userID,
		Surface:           surface,
		Locale:            locale,
		Kinds:             protomapper.StoredPurchaseKinds(),
		CursorPurchasedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		CursorID:          uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:             limit,
	}
	if direction == pagination.Backward {
		rows, err := queries.ListMyPurchasesAsc(ctx, dbmodels.ListMyPurchasesAscParams(params))
		if err != nil {
			return nil, err
		}
		return mapPurchaseAscRows(rows), nil
	}

	rows, err := queries.ListMyPurchasesDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	return mapPurchaseDescRows(rows), nil
}

// purchaseItemFromRow maps one purchase of the reader's library. coinName is
// the tenant's word for its coins in the reader's locale, which a purchase
// paid with coins and a purchase of a pack are answered with.
func purchaseItemFromRow(row purchasePageRow, coinName string, now time.Time) (*publirav1.MyPurchase, error) {
	kind, err := protomapper.PurchaseKindFromStored(row.kind)
	if err != nil {
		return nil, err
	}
	expiresAt := ""
	// A revoked purchase opens nothing, so the library must not offer it as
	// one the reader can still open, and neither does a tip.
	isActive := !row.revokedAt.Valid && kind != publirattypesv1.PurchaseKind_PURCHASE_KIND_TIP
	if row.expiresAt.Valid {
		expiresAt = row.expiresAt.Time.UTC().Format(time.RFC3339)
		isActive = isActive && row.expiresAt.Time.After(now)
	}
	refundedAt := ""
	if row.refundedAt.Valid {
		refundedAt = row.refundedAt.Time.UTC().Format(time.RFC3339)
	}
	revokedAt := ""
	if row.revokedAt.Valid {
		revokedAt = row.revokedAt.Time.UTC().Format(time.RFC3339)
	}

	item := &publirav1.MyPurchase{
		Id:                    row.id.String(),
		Currency:              row.currency,
		ExpiresAt:             expiresAt,
		IsActive:              isActive,
		Kind:                  kind,
		PriceAtPurchase:       row.priceAtPurchase,
		PurchasedAt:           row.purchasedAt.UTC().Format(time.RFC3339),
		RefundedAmount:        row.refundedAmount.Int32,
		RefundedAt:            refundedAt,
		RevokedAt:             revokedAt,
		CoinsSpent:            row.coinsSpent,
		ListPrice:             row.listPrice,
		PromotionCode:         row.promotionCode,
		Store:                 row.store.String, //nolint:staticcheck // sent beside in_app_purchase_store until the release that may remove it
		InAppPurchaseStore:    protomapper.InAppPurchaseStoreFromStored(row.store.String),
		RefundRequestedAmount: refundRequestedAmount(row),
	}
	// A purchase paid with coins records what its coins were worth, and what
	// a refund of their pack took back of that, as the tenant's sale. The
	// reader paid coins and was refunded nothing, so neither is theirs to see.
	if row.coinsSpent > 0 {
		item.PriceAtPurchase = 0
		item.RefundedAmount = 0
		item.ListPrice = 0
		item.RefundRequestedAmount = 0
	} else if row.taxAmount.Valid && row.taxRateBps.Valid {
		item.TaxRateBps = new(row.taxRateBps.Int32)
		item.TaxAmount = new(row.taxAmount.Int32)
	}
	if row.seriesID.Valid {
		item.Series = &publirattypesv1.Series{
			Id:       row.seriesID.UUID.String(),
			PublicId: row.seriesPublicID,
			Title:    row.seriesTitle,
			Locale:   row.seriesLocale,
		}
	}
	if namesCoins(row) {
		item.CoinName = coinName
	}
	// A purchase is of an episode, a volume, the rest of a series, or a pack
	// of coins, and the library names whichever it bought.
	switch {
	case row.coinPackID.Valid:
		item.CoinPack = &publirattypesv1.PurchasedCoinPack{
			Id:         row.coinPackID.UUID.String(),
			PublicId:   row.coinPackPublicID,
			Coins:      row.coinPackCoins,
			BonusCoins: row.coinPackBonusCoins,
		}
	case row.volumeID.Valid:
		item.Volume = &publirattypesv1.Volume{
			Id:         row.volumeID.UUID.String(),
			PublicId:   row.volumePublicID,
			Title:      row.volumeTitle,
			OrderIndex: row.volumeOrderIndex,
		}
	case row.seriesBundleID.Valid:
		item.SeriesBundle = &publirattypesv1.SeriesBundle{
			Id:              row.seriesBundleID.UUID.String(),
			EpisodeCount:    row.seriesBundleEpisodeCount,
			DiscountPercent: row.seriesBundleDiscountPercent,
		}
	default:
		item.Episode = &publirattypesv1.Episode{
			Id:         row.episodeID.UUID.String(),
			OrderIndex: row.episodeOrderIndex,
			PublicId:   row.episodePublicID,
			Title:      row.episodeTitle,
			Locale:     row.episodeLocale,
		}
	}
	return item, nil
}

// refundRequestedAmount is what of a refund staff asked the provider for the
// provider has yet to report. Staff's refund of the whole payment revokes the
// purchase before the provider is asked and stays a revocation of staff's
// until the provider reports the refund in full, so it waits for whatever the
// provider has not reported refunded yet; a refund in part records its amount
// instead. A revocation for any other reason has no refund waiting, which is
// why the revocation alone does not tell a pending refund. Neither does staff's
// own once a dispute has been reported on the payment: a refund the provider
// then refuses or fails leaves the revocation in place for the dispute, and
// the reader's bank, not the refund, settles the money.
func refundRequestedAmount(row purchasePageRow) int32 {
	switch {
	case row.disputed:
		return 0
	case row.staffRefundRequestedAmount.Valid:
		return row.staffRefundRequestedAmount.Int32
	case row.revocationReason.String == "staff" && !row.refundedAt.Valid:
		return max(row.priceAtPurchase-row.refundedAmount.Int32, 0)
	default:
		return 0
	}
}

// namesCoins reports whether a purchase is answered with the tenant's word for
// its coins: one paid with coins, or one of a pack.
func namesCoins(row purchasePageRow) bool {
	return row.coinsSpent > 0 || row.coinPackID.Valid
}

func (s *apiServer) ListMyPurchases(
	ctx context.Context,
	req *publirav1.ListMyPurchasesRequest,
) (*publirav1.ListMyPurchasesResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultPurchasePageSize, maxPurchasePageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	rows, err := s.purchasePage(ctx, tenant.ID, user.ID, surface, readerLocale, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list purchases", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)
	// The coins are named only on a page that holds a purchase paid with
	// them or of them, so a library that holds none reads nothing about coins.
	var coinName string
	if slices.ContainsFunc(rows, namesCoins) {
		if coinName, err = s.coinNameFor(ctx, tenant.ID, readerLocale); err != nil {
			return nil, err
		}
	}
	now := time.Now()
	items := make([]*publirav1.MyPurchase, 0, len(rows))
	for _, row := range rows {
		item, err := purchaseItemFromRow(row, coinName, now)
		if err != nil {
			return nil, s.internalError(ctx, "purchase holds a kind this build does not know", err, "tenant_id", tenant.ID.String(), "purchase_id", row.id.String())
		}
		items = append(items, item)
	}

	res := &publirav1.ListMyPurchasesResponse{Purchases: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].purchasedAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.purchasedAt, last.id)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)

	return res, nil
}

func purchaseReturnURL(base *url.URL, seriesPublicID, episodePublicID, checkout string) string {
	result := *base
	result.Path, _ = url.JoinPath("/", "series", seriesPublicID, "episodes", episodePublicID)
	query := result.Query()
	query.Set("checkout", checkout)
	result.RawQuery = query.Encode()
	return result.String()
}

func mobilePurchaseReturnURL(base *url.URL, locale, episodePublicID, status string) string {
	result := *base
	result.Path, _ = url.JoinPath("/", locale, "checkout", "return")
	query := result.Query()
	query.Set("episode", episodePublicID)
	query.Set("status", status)
	result.RawQuery = query.Encode()
	return result.String()
}

func (s *apiServer) ProcessPaymentWebhook(
	ctx context.Context,
	req *publirav1.ProcessPaymentWebhookRequest,
) (*publirav1.ProcessPaymentWebhookResponse, error) {
	providerID := strings.TrimSpace(req.Provider)
	registered, ok := s.paymentProviders.Lookup(providerID)
	if !ok {
		return nil, connect.NewError(connect.CodeNotFound, "payment provider not found")
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	// A notification nothing signs is one anybody could have sent, and the
	// provider reads it back from its API on the tenant's credentials, so
	// the client that sends it spends an allowance first.
	unsigned := registered.Declaration().SignatureHeader == ""
	if unsigned {
		if err := s.chargeTenantClientAction(ctx, actionPaymentWebhookFromClient, tenant.ID); err != nil {
			return nil, err
		}
	}
	// A provider the tenant retired still reports on what it already took.
	provider, credentials, err := s.loadPaymentProvider(ctx, tenant.ID, providerID)
	if err != nil {
		return nil, err
	}
	if len(req.Payload) == 0 || len(req.Payload) > maxPaymentWebhookPayload {
		return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("invalid payment webhook payload"), rpcerrors.ReasonPaymentWebhookInvalidPayload)
	}
	if unsigned {
		if err := s.holdUnsignedNotification(ctx, tenant.ID, provider, req.Payload); err != nil {
			return nil, err
		}
	}
	headers := make(http.Header, len(req.Headers))
	for name, value := range req.Headers {
		headers.Set(name, value)
	}
	event, err := provider.ParseNotification(ctx, req.Payload, headers, credentials)
	switch {
	case errors.Is(err, paymentprovider.ErrInvalidSignature):
		s.logger.WarnContext(ctx, "invalid payment webhook signature", "tenant_id", tenant.ID.String(), "provider", providerID)
		return nil, rpcerrors.NewErrorInfoError(connect.CodeUnauthenticated, errors.New("invalid payment webhook signature"), rpcerrors.ReasonPaymentWebhookInvalidSignature)
	case errors.Is(err, paymentprovider.ErrMalformedNotification):
		s.logger.WarnContext(ctx, "malformed payment webhook", "tenant_id", tenant.ID.String(), "provider", providerID, "error", err)
		return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("invalid payment webhook"), rpcerrors.ReasonPaymentWebhookMalformedNotification)
	case err != nil:
		return nil, s.internalError(ctx, "payment webhook could not be processed", err, "tenant_id", tenant.ID.String(), "provider", providerID)
	}

	switch event := event.(type) {
	case paymentprovider.Refunded:
		if err := s.recordRefund(ctx, s.queriesFor(ctx), tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.RefundFailed:
		if err := s.recordFailedRefund(ctx, s.queriesFor(ctx), tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.Disputed:
		if err := s.recordDispute(ctx, s.queriesFor(ctx), tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.DisputeLost:
		if err := s.recordLostDispute(ctx, s.queriesFor(ctx), tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutExpired:
		if err := s.recordCheckoutExpiry(ctx, tenant.ID, provider, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutPaymentPending:
		if event.Purchase.TenantID != tenant.ID {
			return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
		}
		if err := s.bindPromotionCodeCheckout(ctx, event.CheckoutID, event.Purchase, uuid.Nil); err != nil {
			return nil, s.internalDBError(ctx, "failed to hold a promotion code for a pending payment", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
		}
	case paymentprovider.PurchaseCompleted:
		if err := s.recordCompletedCheckout(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutAuthorized:
		if err := s.recordAuthorizedCheckout(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionChanged:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscription(ctx, tenant.ID, subscriptions, credentials, event, nil); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionPaid:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscriptionPayment(ctx, tenant.ID, subscriptions, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionPaymentFailed:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscriptionPaymentFailure(ctx, tenant.ID, subscriptions, credentials, event); err != nil {
			return nil, err
		}
	}
	return &publirav1.ProcessPaymentWebhookResponse{}, nil
}

// holdUnsignedNotification answers the error the webhook answers for a
// notification of a provider that signs none, before the provider reads
// anything of it from its API, when it names nothing of the tenant's through
// the provider: neither a checkout the tenant started, nor a payment a
// purchase recorded or a checkout kept as its completion, nor, while some
// checkout of the tenant's can still be paid and keeps no payment, any
// payment at all. Such a notification is answered as one whose signature does
// not verify, as the provider answers a payment its API does not hold under
// the tenant's credentials, so the answer says nothing of which of the
// tenant's checkouts exist. A notification the provider reads nothing for,
// one it ignores or cannot read, is left to it.
func (s *apiServer) holdUnsignedNotification(ctx context.Context, tenantID uuid.UUID, provider paymentprovider.Provider, payload []byte) error {
	// NewRegistry admits no provider that signs nothing and is not one.
	subject, reads := provider.(paymentprovider.UnsignedNotifier).NotificationSubject(payload)
	if !reads {
		return nil
	}
	declaration := provider.Declaration()
	queries := s.queriesFor(ctx)
	keyvals := []any{"tenant_id", tenantID.String(), "provider", declaration.ID, "checkout_id", subject.CheckoutID, "payment_id", subject.PaymentID}
	var (
		known bool
		err   error
	)
	switch {
	case subject.CheckoutID != "":
		known, err = queries.PaymentCheckoutStarted(ctx, dbmodels.PaymentCheckoutStartedParams{
			TenantID:   tenantID,
			Provider:   declaration.ID,
			CheckoutID: subject.CheckoutID,
		})
	case subject.PaymentID != "":
		known, err = queries.ProviderPaymentMayBeTenants(ctx, dbmodels.ProviderPaymentMayBeTenantsParams{
			TenantID:        tenantID,
			Provider:        declaration.ID,
			PaymentID:       subject.PaymentID,
			LifetimeSeconds: declaration.CheckoutLifetime.Seconds(),
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to read the checkout an unsigned payment notification names", err, keyvals...)
	}
	if !known {
		s.logger.WarnContext(ctx, "an unsigned payment notification names nothing the tenant knows", keyvals...)
		return connect.NewError(connect.CodeUnauthenticated, "invalid payment webhook signature")
	}
	return nil
}

// recordCheckoutExpiry records the checkout event reports closed unpaid, or
// answers the error the webhook answers, which is
// [connect.CodeInvalidArgument] for a checkout no retry makes the tenant's.
func (s *apiServer) recordCheckoutExpiry(ctx context.Context, tenantID uuid.UUID, provider paymentprovider.Provider, event paymentprovider.CheckoutExpired) error {
	if provider.Declaration().StoredCheckouts {
		purchase, err := s.checkoutStoredFor(ctx, tenantID, provider.Declaration().ID, event.ID, event.CheckoutID, event.Purchase.Currency)
		if err != nil {
			return err
		}
		event.Purchase = purchase
	}
	if event.Purchase.TenantID != tenantID {
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	if err := s.recordExpiredCheckout(ctx, tenantID, provider.Declaration().ID, event); err != nil {
		return s.internalDBError(ctx, "failed to record an expired checkout", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	}
	return nil
}

// recordCompletedCheckout records the purchase of the checkout event reports
// paid, once however many times it is reported, or answers the error the
// webhook answers, which is [connect.CodeInvalidArgument] for a payment no
// retry makes one of the tenant's checkouts.
func (s *apiServer) recordCompletedCheckout(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.PurchaseCompleted,
) error {
	if provider.Declaration().StoredCheckouts {
		purchase, err := s.checkoutStoredFor(ctx, tenantID, provider.Declaration().ID, event.ID, event.CheckoutID, event.Purchase.Currency)
		if err != nil {
			return err
		}
		// The provider took no promotion code of its own, so the payment
		// took the price the checkout charged, or it is not that checkout's.
		if event.AmountPaid != purchase.Price {
			s.logger.WarnContext(ctx, "a stored checkout was paid an amount other than its price",
				"tenant_id", tenantID.String(),
				"provider", provider.Declaration().ID,
				"event_id", event.ID,
				"checkout_id", event.CheckoutID,
				"amount_paid", event.AmountPaid,
				"price", purchase.Price,
			)
			return connect.NewError(connect.CodeInvalidArgument, "the payment does not match its checkout")
		}
		event.Purchase = purchase
	}
	if event.Purchase.TenantID != tenantID {
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	// A checkout started before the tenant changed its currency completes
	// in the one it was started in. The reader has paid, so the purchase is
	// recorded in that currency rather than refused, and is no sale on a
	// royalty statement in the new one.
	currency, err := s.tenantCurrency(ctx, s.queriesFor(ctx), tenantID)
	if err != nil {
		return err
	}
	if event.Purchase.Currency != currency {
		s.logger.WarnContext(ctx, "a completed checkout was paid in a currency other than the tenant's",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"checkout_id", event.CheckoutID,
			"checkout_currency", event.Purchase.Currency,
			"tenant_currency", currency,
		)
	}
	if err := s.createPurchase(ctx, tenantID, provider.Declaration().ID, event); err != nil {
		deleted, ok := deletedCheckoutReferences[dberr.ForeignKeyViolationConstraint(err)]
		if !ok {
			return s.internalDBError(ctx, "failed to create purchase from a completed checkout", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
		}
		if err := s.refundCheckoutOfDeleted(ctx, tenantID, provider, credentials, event, deleted); err != nil {
			return err
		}
		if provider.Declaration().ID == stripe.ID && event.Purchase.PromotionCodeID != uuid.Nil {
			if _, err := s.queriesFor(ctx).RecordPromotionCodeCheckoutHold(ctx, promotionCodeCheckoutHold(event.CheckoutID, event.Purchase, true)); err != nil {
				return s.internalDBError(ctx, "failed to close the refunded promotion code checkout hold", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
			}
		}
	}
	return nil
}

// recordExpiredCheckout records the checkout the provider reports expired as
// the reader's latest on what it would have sold: the episode, the volume, the
// rest of the series, or the pack.
func (s *apiServer) recordExpiredCheckout(ctx context.Context, tenantID uuid.UUID, providerID string, event paymentprovider.CheckoutExpired) error {
	if providerID != stripe.ID || event.Purchase.PromotionCodeID == uuid.Nil {
		return writeExpiredCheckout(ctx, s.queriesFor(ctx), tenantID, providerID, event)
	}
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	q := dbmodels.New(tx)
	closed, err := q.RecordPromotionCodeCheckoutHold(ctx, promotionCodeCheckoutHold(event.CheckoutID, event.Purchase, true))
	if err != nil {
		return err
	}
	// A repeated terminal event must leave a newer checkout's retry key alone.
	if closed != 0 {
		if err := writeExpiredCheckout(ctx, q, tenantID, providerID, event); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func writeExpiredCheckout(ctx context.Context, q Querier, tenantID uuid.UUID, providerID string, event paymentprovider.CheckoutExpired) error {
	if event.Purchase.CoinPackID != uuid.Nil {
		return q.RecordExpiredCoinPackCheckout(ctx, dbmodels.RecordExpiredCoinPackCheckoutParams{
			TenantID:           tenantID,
			UserID:             event.Purchase.ReaderID,
			CoinPackID:         event.Purchase.CoinPackID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
	}
	if event.Purchase.SeriesBundleID != uuid.Nil {
		return q.RecordExpiredSeriesBundleCheckout(ctx, dbmodels.RecordExpiredSeriesBundleCheckoutParams{
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
			TenantID:           tenantID,
			ID:                 event.Purchase.SeriesBundleID,
			UserID:             event.Purchase.ReaderID,
		})
	}
	if event.Purchase.VolumeID != uuid.Nil {
		return q.RecordExpiredVolumeCheckout(ctx, dbmodels.RecordExpiredVolumeCheckoutParams{
			TenantID:           tenantID,
			UserID:             event.Purchase.ReaderID,
			VolumeID:           event.Purchase.VolumeID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
	}
	return q.RecordExpiredCheckout(ctx, dbmodels.RecordExpiredCheckoutParams{
		TenantID:           tenantID,
		UserID:             event.Purchase.ReaderID,
		EpisodeID:          event.Purchase.EpisodeID,
		Provider:           providerID,
		ProviderCheckoutID: event.CheckoutID,
	})
}

func (s *apiServer) recordRefund(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.Refunded,
) error {
	providerID := provider.Declaration().ID
	// A refund of nothing is not a refund, and one that names no currency is
	// comparable to no price. Either way the purchase is recorded as refunded
	// in full, which is what a refund notification means when it says nothing
	// more precise; the queries do the same with an amount in a currency other
	// than the purchase's.
	var (
		refundedAmount sql.NullInt32
		currency       sql.NullString
	)
	if event.Currency != "" && event.AmountRefunded > 0 && event.AmountRefunded <= math.MaxInt32 {
		refundedAmount = sql.NullInt32{Int32: int32(event.AmountRefunded), Valid: true}
		currency = sql.NullString{String: event.Currency, Valid: true}
	} else {
		s.logger.WarnContext(ctx, "refund reported no comparable amount and is recorded as a full refund",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"payment_id", event.PaymentID,
			"currency", event.Currency,
			"amount_refunded", event.AmountRefunded,
		)
	}

	purchase, recorded, err := s.recordRefundOnPurchase(ctx, tenantID, providerID, event, refundedAmount, currency)
	if err != nil {
		return err
	}
	if !recorded {
		// Matched against a subscription payment, or held, under the lock
		// recordSubscriptionPayment takes, so a payment being recorded at the
		// same moment either is seen here or sees what is held.
		return s.withProviderPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries Querier) error {
			// A payment of a subscription plan is refunded through the same
			// notification as a purchase is.
			payment, err := queries.RecordRefundOnSubscriptionPayment(ctx, dbmodels.RecordRefundOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
				RefundedAmount:        refundedAmount,
				Currency:              currency,
			})
			if err == nil {
				s.logger.InfoContext(ctx, "recorded a refund on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"refunded_amount", payment.RefundedAmount.Int32,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to record a refund on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// The sale may simply not exist yet: a provider need order
			// neither its notifications nor its retries, so a refund can
			// overtake the one that creates the sale. Holding it lets that
			// notification apply it, and a refund that belongs to no sale of
			// ours costs one row instead of days of retries.
			if err := queries.HoldUnappliedRefund(ctx, dbmodels.HoldUnappliedRefundParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				RefundedAmount:    refundedAmount,
				Currency:          currency,
			}); err != nil {
				return s.internalDBError(ctx, "failed to hold an unmatched refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "refund matches no purchase yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if currency.Valid && currency.String != purchase.Currency {
		s.logger.WarnContext(ctx, "refund was reported in a currency other than its purchase's and is recorded as a full refund",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"purchase_id", purchase.ID,
			"currency", event.Currency,
			"purchase_currency", purchase.Currency,
		)
	}
	s.logger.InfoContext(ctx, "recorded a refund on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"fully_refunded", purchase.RefundedAt.Valid,
	)
	if purchase.StaffRefundRequestedAmount.Valid {
		if err := s.settleStaffRefundInPart(ctx, queries, tenantID, provider, credentials, event, purchase); err != nil {
			return err
		}
	}
	// A pack refunded in part keeps its coins: they are what the reader still
	// pays for. Refunded in full, it grants nothing more.
	if purchase.RefundedAt.Valid {
		return s.revokeCoinPackGrant(ctx, purchase)
	}
	return nil
}

// recordRefundOnPurchase writes the refund onto the purchase whose payment it
// names, and queues what the refund owes the reader and the tenant's webhook
// endpoints, in one transaction. The reader's mail says how much this refund
// added, which only the write that added it can tell, so a mail that failed
// to be queued takes the write back with it and leaves the redelivery to make
// both again; a redelivery of a refund that committed adds nothing and queues
// no mail. Two notifications of the same payment wait for each other on
// the payment's lock, so the second reads the total the first recorded rather
// than the one both started from. It answers false when no purchase here has
// the payment.
func (s *apiServer) recordRefundOnPurchase(
	ctx context.Context,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.Refunded,
	refundedAmount sql.NullInt32,
	currency sql.NullString,
) (dbmodels.Purchase, bool, error) {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.Purchase{}, false, s.internalDBError(ctx, "failed to begin the refund transaction", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)
	if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	}); err != nil {
		return dbmodels.Purchase{}, false, s.internalDBError(ctx, "failed to lock a payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	row, err := queries.RecordRefundOnPurchase(ctx, dbmodels.RecordRefundOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
		RefundedAmount:    refundedAmount,
		Currency:          currency,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.Purchase{}, false, nil
	}
	if err != nil {
		return dbmodels.Purchase{}, false, s.internalDBError(ctx, "failed to record refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	if err := queueRefundEvents(ctx, queries, row.Purchase, row.PreviousAmount); err != nil {
		return dbmodels.Purchase{}, false, s.internalError(ctx, "failed to queue the events of a refund", err, "tenant_id", tenantID.String(), "purchase_id", row.Purchase.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.Purchase{}, false, s.internalDBError(ctx, "failed to commit the refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	return row.Purchase, true, nil
}

// queueRefundEvents owes the tenant's webhook endpoints the purchase.refunded
// of a refund just recorded on purchase, and the reader its mail. The write
// answered with the total the purchase had before it, and a write that added
// nothing to it is a delivery of a refund already recorded, or one a later
// total overtook, which has nothing new to tell the reader.
func queueRefundEvents(ctx context.Context, queries *dbmodels.Queries, purchase dbmodels.Purchase, previousAmount int32) error {
	if err := tenantwebhooks.QueuePurchaseRefunded(ctx, queries, purchase); err != nil {
		return err
	}
	refunded := purchase.RefundedAmount.Int32 - previousAmount
	if refunded <= 0 {
		return nil
	}
	payload, err := json.Marshal(outbox.PurchaseRefundNoticePayload{
		TenantID:       purchase.TenantID.String(),
		PurchaseID:     purchase.ID.String(),
		RefundedAmount: int64(refunded),
		RefundedTotal:  int64(purchase.RefundedAmount.Int32),
		Currency:       purchase.Currency,
		Closed:         purchase.RefundedAt.Valid,
	})
	if err != nil {
		return fmt.Errorf("marshal purchase refund notice event: %w", err)
	}
	if err := insertPublicOutboxEvent(ctx, queries, purchase.TenantID, outbox.EventTypePurchaseRefundNotice, payload,
		outbox.PurchaseRefundNoticeIdempotencyKey(purchase.ID)); err != nil {
		return fmt.Errorf("enqueue purchase refund notice: %w", err)
	}
	return nil
}

// settleStaffRefundInPart ends the wait of the refund in part staff asked for
// on purchase once the provider has made it. The notification reports the
// total of every refund of the payment, one made in the provider's dashboard
// among them, so the provider is asked whether the refund made under the key
// of the attempt waiting is one of them.
func (s *apiServer) settleStaffRefundInPart(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.Refunded,
	purchase dbmodels.Purchase,
) error {
	made, err := provider.RefundMade(ctx, credentials, event.PaymentID, paymentprovider.StaffRefundKey(purchase.ID, purchase.StaffRefundAttempt))
	if err != nil {
		return s.internalError(ctx, "failed to look up the refund in part a purchase waits for", err, "event_id", event.ID, "purchase_id", purchase.ID.String())
	}
	if !made {
		return nil
	}
	if _, err := queries.SettleStaffRefundInPart(ctx, dbmodels.SettleStaffRefundInPartParams{
		TenantID: tenantID,
		ID:       purchase.ID,
		Attempt:  purchase.StaffRefundAttempt,
	}); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return s.internalDBError(ctx, "failed to settle a refund in part", err, "event_id", event.ID, "purchase_id", purchase.ID.String())
	}
	return nil
}

// withProviderPaymentLock runs fn in a transaction that holds the lock on
// one payment of the provider, which every write that matches a refund or a
// dispute to a subscription payment or holds one for it takes, so the two
// cannot miss each other.
func (s *apiServer) withProviderPaymentLock(ctx context.Context, tenantID uuid.UUID, providerID, paymentID string, fn func(queries Querier) error) error {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin the payment transaction", err, "payment_id", paymentID)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)
	if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return s.internalDBError(ctx, "failed to lock a payment", err, "payment_id", paymentID)
	}
	if err := fn(queries); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the payment transaction", err, "payment_id", paymentID)
	}
	return nil
}

// recordFailedRefund writes down that a refund of a payment failed, which can
// reopen the purchase a refund closed.
func (s *apiServer) recordFailedRefund(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.RefundFailed,
) error {
	if event.Currency == "" || event.AmountRefunded < 0 || event.AmountRefunded > math.MaxInt32 {
		s.logger.WarnContext(ctx, "a failed refund reported no comparable amount that stays refunded and is not recorded",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"payment_id", event.PaymentID,
			"currency", event.Currency,
			"amount_refunded", event.AmountRefunded,
		)
		return nil
	}
	purchase, err := queries.RecordFailedRefundOnPurchase(ctx, dbmodels.RecordFailedRefundOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
		Currency:          event.Currency,
		RefundedAmount:    int32(event.AmountRefunded),
		RefundKey:         event.RefundKey,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recordSubscriptionPayment takes, as a refund that
		// matches no purchase is.
		return s.withProviderPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries Querier) error {
			payment, err := queries.RecordFailedRefundOnSubscriptionPayment(ctx, dbmodels.RecordFailedRefundOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
				RefundedAmount:        int32(event.AmountRefunded),
				Currency:              event.Currency,
			})
			if err == nil {
				s.logger.InfoContext(ctx, "recorded a failed refund on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"refunded_amount", payment.RefundedAmount.Int32,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to record a failed refund on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// A refund held for a purchase that is not here yet is all that
			// remains to correct: it is set to what stays refunded, or released
			// when that is nothing, so the purchase it is applied to later is not
			// refunded by the failed one.
			if event.AmountRefunded == 0 {
				if err := queries.ReleaseUnappliedRefund(ctx, dbmodels.ReleaseUnappliedRefundParams{
					TenantID:          tenantID,
					Provider:          providerID,
					ProviderPaymentID: event.PaymentID,
				}); err != nil {
					return s.internalDBError(ctx, "failed to release a held refund that failed", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
			} else if err := queries.ReplaceUnappliedRefund(ctx, dbmodels.ReplaceUnappliedRefundParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				RefundedAmount:    int32(event.AmountRefunded),
				Currency:          event.Currency,
			}); err != nil {
				return s.internalDBError(ctx, "failed to correct a held refund one of whose refunds failed", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "a failed refund matches no purchase",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
				"currency", event.Currency,
			)
			return nil
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to record a failed refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	s.logger.InfoContext(ctx, "recorded a failed refund on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"revoked", purchase.RevokedAt.Valid,
	)
	// The coins a pack's refund took back stay taken back: the reader may have
	// bought another pack since, which paid the shortfall the refund left, and
	// giving the coins back would count those coins twice. The warning is what
	// tells staff the reader paid for coins they no longer hold.
	if purchase.CoinPackID.Valid && !purchase.RevokedAt.Valid {
		s.logger.WarnContext(ctx, "a failed refund reopened a pack purchase whose coins were taken back",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"purchase_id", purchase.ID,
		)
	}
	return nil
}

func (s *apiServer) recordDispute(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.Disputed,
) error {
	purchase, err := queries.RecordDisputeOnPurchase(ctx, dbmodels.RecordDisputeOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recordSubscriptionPayment takes, as a refund that
		// matches no purchase is. An open dispute of a subscription payment
		// changes the payment not at all: the subscription follows Stripe.
		return s.withProviderPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries Querier) error {
			paymentID, err := queries.GetSubscriptionPaymentIDByPaymentIntent(ctx, dbmodels.GetSubscriptionPaymentIDByPaymentIntentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
			})
			if err == nil {
				lost, err := s.applyHeldDisputeToSubscriptionPayment(ctx, queries, tenantID, providerID, event.PaymentID)
				if err != nil {
					return s.internalDBError(ctx, "failed to apply a held dispute to a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
				if !lost {
					s.logger.InfoContext(ctx, "an open dispute of a subscription payment changes nothing",
						"tenant_id", tenantID.String(),
						"event_id", event.ID,
						"subscription_payment_id", paymentID,
						"payment_id", event.PaymentID,
					)
				}
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to match a dispute to a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// Held for the same reason a refund is: the notification that
			// records the purchase or the subscription payment may still be on
			// its way.
			if err := queries.HoldUnappliedDispute(ctx, dbmodels.HoldUnappliedDisputeParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
			}); err != nil {
				return s.internalDBError(ctx, "failed to hold an unmatched dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "dispute matches no payment yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to record dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	s.logger.InfoContext(ctx, "revoked a disputed purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	// A dispute closes a pack's coins at once, as it closes an episode: the
	// reader's bank holds the money, whatever the dispute later decides.
	return s.revokeCoinPackGrant(ctx, purchase)
}

// recordLostDispute writes down that the reader's bank returned the money of a
// disputed payment to them, which takes the purchase off royalty statements.
func (s *apiServer) recordLostDispute(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.DisputeLost,
) error {
	purchase, err := queries.RecordLostDisputeOnPurchase(ctx, dbmodels.RecordLostDisputeOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recordSubscriptionPayment takes, as an open dispute
		// that matches no purchase is.
		return s.withProviderPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries Querier) error {
			payment, err := queries.RecordLostDisputeOnSubscriptionPayment(ctx, dbmodels.RecordLostDisputeOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
			})
			if err == nil {
				if err := queries.ReleaseUnappliedDispute(ctx, dbmodels.ReleaseUnappliedDisputeParams{
					TenantID:          tenantID,
					Provider:          providerID,
					ProviderPaymentID: event.PaymentID,
				}); err != nil {
					return s.internalDBError(ctx, "failed to release a held dispute of a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
				s.logger.InfoContext(ctx, "recorded a lost dispute on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"payment_id", event.PaymentID,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to record a lost dispute on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// Held as an open dispute is, and for the same reason.
			if err := queries.HoldUnappliedDispute(ctx, dbmodels.HoldUnappliedDisputeParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				Lost:              true,
			}); err != nil {
				return s.internalDBError(ctx, "failed to hold an unmatched lost dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "lost dispute matches no payment yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to record a lost dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	s.logger.InfoContext(ctx, "recorded a lost dispute on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	return s.revokeCoinPackGrant(ctx, purchase)
}

// revokeCoinPackGrant closes the coins a pack purchase granted, in a
// transaction of its own, once a refund in full or a dispute has been recorded
// on the purchase. Any other purchase grants no coins and is left alone. A
// failure leaves the refund or the dispute recorded and the coins in place,
// and the provider's retry of the notification closes them: both writes are
// repeatable.
func (s *apiServer) revokeCoinPackGrant(ctx context.Context, purchase dbmodels.Purchase) error {
	if !purchase.CoinPackID.Valid {
		return nil
	}
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin the revocation of a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	revocation, err := coinledger.RevokePackGrant(ctx, dbmodels.New(tx), purchase.TenantID, purchase.ID)
	if err != nil {
		return s.internalDBError(ctx, "failed to revoke a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the revocation of a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	s.logRevokedCoins(ctx, purchase, revocation)
	return nil
}

func (s *apiServer) logRevokedCoins(ctx context.Context, purchase dbmodels.Purchase, revocation coinledger.Revocation) {
	if !revocation.Closed {
		return
	}
	s.logger.InfoContext(ctx, "revoked the coins of a pack purchase",
		"tenant_id", purchase.TenantID.String(),
		"purchase_id", purchase.ID,
		"revoked_coins", revocation.Revoked,
		"shortfall_coins", revocation.Shortfall,
		"refunded_spend_amount", revocation.RefundedAmount,
	)
}

// createPurchase records the purchase a completed checkout paid for, of an
// episode, a volume, the rest of a series, or a pack of coins, and everything
// that follows from it, in one transaction: the coins of a pack, the refund or
// the dispute that may have overtaken it, its engagement event, and the
// receipt the reader is owed.
// A delivery that fails partway therefore leaves nothing behind, and the
// provider's retry starts again from the purchase.
func (s *apiServer) createPurchase(
	ctx context.Context,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.PurchaseCompleted,
) error {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fmt.Errorf("begin purchase transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)

	purchase := event.Purchase
	var paymentID sql.NullString
	if event.PaymentID != "" {
		paymentID = sql.NullString{String: event.PaymentID, Valid: true}
		// Two deliveries of one payment at once, as the storefront page and
		// the notification of a checkout in the browser make, would otherwise
		// both insert, and the one that does not win the checkout's conflict
		// fails on the payment's unique index instead of inserting nothing.
		if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
			TenantID:          tenantID,
			Provider:          providerID,
			ProviderPaymentID: event.PaymentID,
		}); err != nil {
			return fmt.Errorf("lock the payment of the purchase: %w", err)
		}
	}
	if providerID == stripe.ID && purchase.PromotionCodeID != uuid.Nil {
		if _, err := queries.RecordPromotionCodeCheckoutHold(ctx, promotionCodeCheckoutHold(event.CheckoutID, purchase, true)); err != nil {
			return fmt.Errorf("close the promotion code checkout hold: %w", err)
		}
	}
	// The purchase records what the reader paid rather than the price the
	// checkout was started at, so that a promotion code's discount is what a
	// refund of the whole payment is measured against.
	var promotionCodeID sql.NullString
	if event.PromotionCodeID != "" {
		promotionCodeID = sql.NullString{String: event.PromotionCodeID, Valid: true}
	}
	listPrice, tenantPromotionCodeID := purchaseListPrice(event)
	purchaseID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate purchase id: %w", err)
	}
	// A reader can pay two checkouts of the same episode: one started before an
	// editor changed its price or reading period, and one started after. Both
	// are recorded, because each took a payment. A redelivery of a checkout
	// already recorded inserts nothing here and queues no second receipt.
	var created dbmodels.Purchase
	switch {
	case purchase.CoinPackID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderCoinPackCheckout(ctx, dbmodels.CreatePurchaseFromProviderCoinPackCheckoutParams{
			ID:                 purchaseID,
			TenantID:           tenantID,
			UserID:             purchase.ReaderID,
			CoinPackID:         purchase.CoinPackID,
			PriceAtPurchase:    event.AmountPaid,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
			ProviderPaymentID:  paymentID,
			IsTest:             event.Test,
			Currency:           purchase.Currency,
		})
	case purchase.SeriesBundleID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderSeriesBundleCheckout(ctx, dbmodels.CreatePurchaseFromProviderSeriesBundleCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			SeriesBundleID:          purchase.SeriesBundleID,
			PriceAtPurchase:         event.AmountPaid,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
		})
	case purchase.VolumeID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderVolumeCheckout(ctx, dbmodels.CreatePurchaseFromProviderVolumeCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			VolumeID:                purchase.VolumeID,
			PriceAtPurchase:         event.AmountPaid,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
			PromotionCodeID:         tenantPromotionCodeID,
		})
	default:
		expiresAt := readingPeriodExpiry(purchase.ReadingPeriodHours, time.Now().UTC())
		created, err = queries.CreatePurchaseFromProviderCheckout(ctx, dbmodels.CreatePurchaseFromProviderCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			EpisodeID:               purchase.EpisodeID,
			Kind:                    string(purchase.Kind),
			PriceAtPurchase:         event.AmountPaid,
			ExpiresAt:               expiresAt,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
			PromotionCodeID:         tenantPromotionCodeID,
		})
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return fmt.Errorf("create purchase: %w", err)
	default:
		// The code is redeemed with the purchase it discounted, in place of
		// the hold its checkout took, so a checkout the reader abandoned is
		// never a redemption.
		if err := recordPromotionCodeRedemption(ctx, queries, created); err != nil {
			return fmt.Errorf("record the promotion code redemption: %w", err)
		}
		// What each episode of a volume accounts for is written down as the
		// purchase is, so that what a statement credits for the sale stays put
		// however the volume and its episodes' prices change afterwards.
		if created.VolumeID.Valid {
			if err := queries.CreateVolumePurchaseEpisodes(ctx, dbmodels.CreateVolumePurchaseEpisodesParams{
				TenantID:   tenantID,
				PurchaseID: created.ID,
			}); err != nil {
				return fmt.Errorf("record the episodes of the volume purchase: %w", err)
			}
		}
		// The coins are granted on the terms the checkout was started on, which
		// it carried to here, however the pack or the tenant's expiry has
		// changed since.
		if created.CoinPackID.Valid {
			if err := recordCoinPackSale(ctx, queries, created, coinPackTerms{
				coins:      purchase.Coins,
				bonusCoins: purchase.BonusCoins,
				expiryDays: purchase.CoinExpiryDays,
			}); err != nil {
				return err
			}
		}
		if err := enqueuePurchaseReceipt(ctx, queries, tenantID, created.ID); err != nil {
			return err
		}
		if created.Kind == string(paymentprovider.KindTip) {
			if err := tenantwebhooks.QueueTipReceived(ctx, queries, tenantID, created.ID); err != nil {
				return err
			}
		}
	}

	if paymentID.Valid {
		if err := s.applyHeldRefund(ctx, queries, tenantID, providerID, paymentID.String); err != nil {
			return err
		}
		if err := s.applyHeldDispute(ctx, queries, tenantID, providerID, paymentID.String); err != nil {
			return err
		}
	}

	// The engagement events are an episode's, and a volume or the rest of a
	// series is not one, so a purchase of either projects none. A tip is no
	// purchase of the episode it names, so it projects none either.
	if purchase.EpisodeID != uuid.Nil && purchase.Kind != paymentprovider.KindTip {
		eventID, err := uuid.NewV7()
		if err != nil {
			return fmt.Errorf("generate purchase content event id: %w", err)
		}
		_, err = queries.ProjectPurchaseContentEvent(ctx, dbmodels.ProjectPurchaseContentEventParams{
			ID:                 eventID,
			TenantID:           tenantID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("project purchase content event: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit purchase: %w", err)
	}
	return nil
}

// deletedCheckoutReference is a reference a purchase makes that a deletion can
// take away while a checkout naming it is still unpaid: what the log calls it,
// and the id the checkout named.
type deletedCheckoutReference struct {
	name string
	id   func(paymentprovider.Purchase) uuid.UUID
}

// deletedCheckoutReferences are the foreign keys of purchases whose violation
// means the checkout's reader, or what it sold, was deleted before it was paid.
// A checkout leaves no row behind until it is paid, so none of these deletions
// could wait for it.
//
// A reader's payment is handed back rather than recorded without a buyer, as
// deleting an account leaves the purchases made before it. Those are sales the
// reader had, kept for the figures they are part of; this one would be a sale
// to nobody, with no library to read it in and no balance to hold its coins.
var deletedCheckoutReferences = map[string]deletedCheckoutReference{
	"purchases_tenant_user_id_fkey": {
		name: "reader",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.ReaderID },
	},
	"purchases_tenant_episode_id_fkey": {
		name: "episode",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.EpisodeID },
	},
	"purchases_tenant_volume_id_fkey": {
		name: "volume",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.VolumeID },
	},
	"purchases_tenant_series_bundle_id_fkey": {
		name: "series_bundle",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.SeriesBundleID },
	},
	"purchases_tenant_coin_pack_id_fkey": {
		name: "coin_pack",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.CoinPackID },
	},
}

// refundCheckoutOfDeleted hands back the payment of a checkout whose purchase
// cannot be recorded, because deleted is gone. The refund is asked for under a
// key naming the checkout, so a redelivered notification refunds nothing
// twice, and the notification is acknowledged once the provider has answered.
func (s *apiServer) refundCheckoutOfDeleted(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.PurchaseCompleted,
	deleted deletedCheckoutReference,
) error {
	logArgs := []any{
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"checkout_id", event.CheckoutID,
		"payment_id", event.PaymentID,
		"deleted", deleted.name,
		"deleted_id", deleted.id(event.Purchase),
		"kind", event.Purchase.Kind,
		"amount_paid", event.AmountPaid,
	}
	// A promotion code can take off the whole price, which leaves nothing
	// taken and so nothing to hand back.
	if event.AmountPaid == 0 {
		s.logger.InfoContext(ctx, "a checkout of something deleted took no payment and records nothing", logArgs...)
		return nil
	}
	// Without the payment's id there is nothing to ask a refund of, and asking
	// again on a redelivery would not find one either. The payment stays in
	// the provider's records, where a reconciliation lists it as matching no
	// purchase.
	if event.PaymentID == "" {
		s.logger.ErrorContext(ctx, "a checkout of something deleted names no payment to refund", logArgs...)
		return nil
	}
	// Each redelivery of the notification asks again, and one that arrives
	// while an earlier one is still at the provider waits for its answer.
	refunded, err := paymentrefund.Send(ctx, s.beginTenantTx, tenantID, provider, credentials, paymentprovider.RefundRequest{
		PaymentID:      event.PaymentID,
		IdempotencyKey: paymentprovider.UnrecordedCheckoutRefundKey(event.CheckoutID),
	})
	switch {
	case errors.Is(err, paymentrefund.ErrNotSent):
		return s.internalDBError(ctx, "failed to lock the payment of a checkout of something deleted", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	case errors.Is(err, paymentprovider.ErrRefundRefused):
		// A redelivery would be refused the same way. The payment is left for
		// staff to hand back in the provider's dashboard, and a reconciliation
		// lists it as matching no purchase.
		s.logger.ErrorContext(ctx, "the provider refused to refund a checkout of something deleted",
			append(logArgs, "error", err)...)
		return nil
	case err != nil:
		return s.internalError(ctx, "failed to refund a checkout of something deleted", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	}
	s.logger.WarnContext(ctx, "refunded a checkout of something deleted",
		append(logArgs, "refunded", refunded)...)
	return nil
}

// purchaseListPrice answers what a completed checkout records as the price
// before a promotion code's discount, and the tenant's code that took it.
// A checkout the tenant's own code discounted carries both; one discounted by
// a code entered on the provider's page was started at its list price, which
// it records too, so that its royalties are paid on that price as well. A
// checkout no code discounted records neither.
func purchaseListPrice(event paymentprovider.PurchaseCompleted) (sql.NullInt32, uuid.NullUUID) {
	purchase := event.Purchase
	if purchase.PromotionCodeID != uuid.Nil {
		return sql.NullInt32{Int32: purchase.ListPrice, Valid: true}, uuid.NullUUID{UUID: purchase.PromotionCodeID, Valid: true}
	}
	if event.AmountPaid != purchase.Price {
		return sql.NullInt32{Int32: purchase.Price, Valid: true}, uuid.NullUUID{}
	}
	return sql.NullInt32{}, uuid.NullUUID{}
}

// enqueuePurchaseReceipt queues the receipt of a purchase just recorded, and
// owes the tenant's webhook endpoints its purchase.completed. The keys name the
// purchase, so neither is queued twice.
func enqueuePurchaseReceipt(ctx context.Context, queries *dbmodels.Queries, tenantID, purchaseID uuid.UUID) error {
	if err := tenantwebhooks.QueuePurchaseCompleted(ctx, queries, tenantID, purchaseID); err != nil {
		return err
	}
	payload, err := json.Marshal(outbox.PurchaseReceiptPayload{
		TenantID:   tenantID.String(),
		PurchaseID: purchaseID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal purchase receipt event: %w", err)
	}
	if err := insertPublicOutboxEvent(ctx, queries, tenantID, outbox.EventTypePurchaseReceipt, payload,
		outbox.PurchaseReceiptIdempotencyKey(purchaseID)); err != nil {
		return fmt.Errorf("enqueue purchase receipt: %w", err)
	}
	return nil
}

// applyHeldRefund writes onto the purchase any refund that reached us before it
// existed. Ordinarily nothing is held and this costs one lookup.
func (s *apiServer) applyHeldRefund(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	providerID string,
	paymentID string,
) error {
	row, err := queries.ApplyUnappliedRefundToPurchase(ctx, dbmodels.ApplyUnappliedRefundToPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("apply held refund: %w", err)
	}
	purchase := row.Purchase
	if err := queries.ReleaseUnappliedRefund(ctx, dbmodels.ReleaseUnappliedRefundParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return fmt.Errorf("release held refund: %w", err)
	}
	if purchase.CoinPackID.Valid && purchase.RefundedAt.Valid {
		revocation, err := coinledger.RevokePackGrant(ctx, queries, tenantID, purchase.ID)
		if err != nil {
			return fmt.Errorf("revoke the coins of a refunded pack: %w", err)
		}
		s.logRevokedCoins(ctx, purchase, revocation)
	}
	if err := queueRefundEvents(ctx, queries, purchase, row.PreviousAmount); err != nil {
		return err
	}
	s.logger.InfoContext(ctx, "applied a refund that arrived before its purchase",
		"tenant_id", tenantID.String(),
		"purchase_id", purchase.ID,
		"payment_id", paymentID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"fully_refunded", purchase.RefundedAt.Valid,
	)
	return nil
}

// applyHeldDispute revokes the purchase for any dispute that reached us before
// it existed, and records it lost if it was reported lost by then. Ordinarily nothing is held and this costs one lookup.
func (s *apiServer) applyHeldDispute(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	paymentID string,
) error {
	purchase, err := queries.ApplyUnappliedDisputeToPurchase(ctx, dbmodels.ApplyUnappliedDisputeToPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("apply held dispute: %w", err)
	}
	if err := queries.ReleaseUnappliedDispute(ctx, dbmodels.ReleaseUnappliedDisputeParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return fmt.Errorf("release held dispute: %w", err)
	}
	if purchase.CoinPackID.Valid {
		revocation, err := coinledger.RevokePackGrant(ctx, queries, tenantID, purchase.ID)
		if err != nil {
			return fmt.Errorf("revoke the coins of a disputed pack: %w", err)
		}
		s.logRevokedCoins(ctx, purchase, revocation)
	}
	s.logger.InfoContext(ctx, "revoked a purchase for a dispute that arrived before it",
		"tenant_id", tenantID.String(),
		"purchase_id", purchase.ID,
		"payment_id", paymentID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	return nil
}

func paymentsNotConfiguredError() error {
	return connect.NewError(connect.CodeFailedPrecondition, "payments are not configured")
}

func (s *apiServer) paymentStore(ctx context.Context) *paymentsettings.Store {
	return paymentsettings.New(s.queriesFor(ctx), s.encryptor, s.paymentProviders, nil, s.logger)
}

// tenantCurrency answers the currency the tenant sells in, read through
// queries so that a caller inside a transaction reads it there.
func (s *apiServer) tenantCurrency(ctx context.Context, queries Querier, tenantID uuid.UUID) (string, error) {
	currency, err := paymentsettings.TenantCurrency(ctx, queries, tenantID)
	if err != nil {
		return "", s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenantID.String())
	}
	return currency, nil
}

// loadCheckoutProvider answers the provider a checkout is sent to, with its
// credentials and the tenant currency it charges in: the one requested names,
// or, when the request names none, the one provider the tenant sells through.
// A provider the tenant does not sell through, and an empty request while it
// sells through more than one, are invalid_argument; a tenant that sells
// through none, or a provider whose credentials do not open, is
// failed_precondition.
func (s *apiServer) loadCheckoutProvider(ctx context.Context, tenantID uuid.UUID, requested string) (paymentprovider.Provider, string, paymentprovider.Credentials, error) {
	store := s.paymentStore(ctx)
	held, err := store.Held(ctx, tenantID)
	if err != nil {
		return nil, "", nil, s.internalDBError(ctx, "failed to list the tenant payment providers", err, "tenant_id", tenantID.String())
	}
	var selling, named []string
	for _, config := range held {
		if _, ok := s.paymentProviders.Lookup(config.Provider); !ok || config.Retired {
			continue
		}
		named = append(named, config.Provider)
		if config.Sells() {
			selling = append(selling, config.Provider)
		}
	}
	chosen := strings.TrimSpace(requested)
	switch {
	case chosen == "" && len(selling) == 1:
		chosen = selling[0]
	case chosen == "" && len(selling) == 0:
		s.logger.WarnContext(ctx, "tenant payment settings are unavailable", "tenant_id", tenantID.String())
		return nil, "", nil, paymentsNotConfiguredError()
	case chosen == "":
		return nil, "", nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the tenant takes payments through more than one provider, so a checkout names one"), "provider")
	case !slices.Contains(named, chosen):
		return nil, "", nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the tenant takes no payments through the provider"), "provider")
	case !slices.Contains(selling, chosen):
		s.logger.WarnContext(ctx, "tenant payment settings are unavailable", "tenant_id", tenantID.String(), "provider", chosen)
		return nil, "", nil, paymentsNotConfiguredError()
	}
	provider, credentials, err := s.loadPaymentProvider(ctx, tenantID, chosen)
	if err != nil {
		return nil, "", nil, err
	}
	currency, err := store.Currency(ctx, tenantID)
	if err != nil {
		return nil, "", nil, s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenantID.String())
	}
	return provider, currency, credentials, nil
}

// loadPaymentProvider answers the provider the tenant holds under providerID,
// retired or not, with its credentials, or failed_precondition when the
// tenant does not hold it or it cannot take payments.
func (s *apiServer) loadPaymentProvider(ctx context.Context, tenantID uuid.UUID, providerID string) (paymentprovider.Provider, paymentprovider.Credentials, error) {
	config, credentials, err := s.paymentStore(ctx).LoadProvider(ctx, tenantID, providerID)
	if err != nil {
		if paymentsettings.IsUnavailable(err) {
			s.logger.WarnContext(ctx, "tenant payment settings are unavailable",
				"tenant_id", tenantID.String(),
				"provider", providerID,
				"error", err,
			)
			return nil, nil, paymentsNotConfiguredError()
		}
		return nil, nil, s.internalDBError(ctx, "failed to load tenant payment settings", err, "tenant_id", tenantID.String())
	}
	provider, ok := s.paymentProviders.Lookup(config.Provider)
	if !ok {
		return nil, nil, paymentsNotConfiguredError()
	}
	return provider, credentials, nil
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
		if err := s.recordExpiredCheckout(ctx, tenantID, providerID, paymentprovider.CheckoutExpired{CheckoutID: checkout.CheckoutID, Purchase: checkout.Purchase}); err != nil {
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

// checkoutStoredFor answers the purchase written down for the tenant's
// checkout checkoutID, which the notification eventID reports on, or the
// error the webhook answers when the tenant started no such checkout through
// the provider: one another tenant started, say, which no retry makes the
// tenant's.
func (s *apiServer) checkoutStoredFor(ctx context.Context, tenantID uuid.UUID, providerID, eventID, checkoutID, currency string) (paymentprovider.Purchase, error) {
	purchase, found, err := s.storedCheckoutPurchase(ctx, tenantID, providerID, checkoutID, currency)
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	if !found {
		s.logger.WarnContext(ctx, "a notification names a checkout the tenant did not start",
			"tenant_id", tenantID.String(),
			"provider", providerID,
			"event_id", eventID,
			"checkout_id", checkoutID,
		)
		return paymentprovider.Purchase{}, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	return purchase, nil
}

// storedCheckoutPurchase answers the purchase the checkout checkoutID names
// was started on through a provider that declares
// [paymentprovider.Declaration.StoredCheckouts], with the currency its
// notification reports the payment made in, and false when no checkout of the
// tenant's through the provider is under that id, as one another tenant
// started is not.
func (s *apiServer) storedCheckoutPurchase(ctx context.Context, tenantID uuid.UUID, providerID, checkoutID, currency string) (paymentprovider.Purchase, bool, error) {
	encoded, err := s.queriesFor(ctx).GetPaymentCheckoutPurchase(ctx, dbmodels.GetPaymentCheckoutPurchaseParams{
		TenantID:   tenantID,
		Provider:   providerID,
		CheckoutID: checkoutID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return paymentprovider.Purchase{}, false, nil
	}
	if err != nil {
		return paymentprovider.Purchase{}, false, s.internalDBError(ctx, "failed to read the purchase of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID, "checkout_id", checkoutID)
	}
	// Written by the server, the purchase is read by the rules a provider
	// reads the one it carried by.
	purchase, err := s.decodeStoredPurchase(ctx, encoded, "tenant_id", tenantID.String(), "provider", providerID, "checkout_id", checkoutID)
	if err != nil {
		return paymentprovider.Purchase{}, false, err
	}
	if currency != "" {
		purchase.Currency = currency
	}
	return purchase, true, nil
}
