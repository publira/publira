package publicapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentrecord"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantorigin"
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
		expiresAt = apitime.Format(row.expiresAt.Time)
		isActive = isActive && row.expiresAt.Time.After(now)
	}
	refundedAt := ""
	if row.refundedAt.Valid {
		refundedAt = apitime.Format(row.refundedAt.Time)
	}
	revokedAt := ""
	if row.revokedAt.Valid {
		revokedAt = apitime.Format(row.revokedAt.Time)
	}

	item := &publirav1.MyPurchase{
		Id:                    row.id.String(),
		Currency:              row.currency,
		ExpiresAt:             expiresAt,
		IsActive:              isActive,
		Kind:                  kind,
		PriceAtPurchase:       row.priceAtPurchase,
		PurchasedAt:           apitime.Format(row.purchasedAt),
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
		if err := s.payments(ctx).RecordRefund(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.RefundFailed:
		if err := s.payments(ctx).RecordFailedRefund(ctx, tenant.ID, provider.Declaration().ID, event); err != nil {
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
		if err := s.payments(ctx).RecordCheckoutExpiry(ctx, tenant.ID, provider, event); err != nil {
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
		if err := s.payments(ctx).RecordCompletedCheckout(ctx, tenant.ID, provider, credentials, event); err != nil {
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
		return s.payments(ctx).WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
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
	return s.payments(ctx).RevokeCoinPackGrant(ctx, purchase)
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
		return s.payments(ctx).WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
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
	return s.payments(ctx).RevokeCoinPackGrant(ctx, purchase)
}

func paymentsNotConfiguredError() error {
	return connect.NewError(connect.CodeFailedPrecondition, "payments are not configured")
}

func (s *apiServer) paymentStore(ctx context.Context) *paymentsettings.Store {
	return paymentsettings.New(s.queriesFor(ctx), s.encryptor, s.paymentProviders, nil, s.logger)
}

// payments answers the recorder of what a payment provider reports, on the
// request's tenant-scoped connection.
func (s *apiServer) payments(ctx context.Context) *paymentrecord.Recorder {
	return paymentrecord.New(s.queriesFor(ctx), s.beginTenantTx, s.logger)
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
