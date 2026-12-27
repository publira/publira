package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"slices"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/paymentprovider"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantorigin"
)

const (
	defaultPurchasePageSize = int32(20)
	maxPurchasePageSize     = int32(100)
)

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

func purchasePageRowOf(row dbmodels.ListMyPurchasesDescRow) purchasePageRow {
	return purchasePageRow{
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
	}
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
		page := make([]purchasePageRow, 0, len(rows))
		for _, row := range rows {
			page = append(page, purchasePageRowOf(dbmodels.ListMyPurchasesDescRow(row)))
		}
		return page, nil
	}

	rows, err := queries.ListMyPurchasesDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	page := make([]purchasePageRow, 0, len(rows))
	for _, row := range rows {
		page = append(page, purchasePageRowOf(row))
	}
	return page, nil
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
	isActive := !row.revokedAt.Valid && kind != publiratypesv1.PurchaseKind_PURCHASE_KIND_TIP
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
		item.Series, err = protomapper.Series(protomapper.SeriesRow{
			ID:       row.seriesID.UUID,
			PublicID: row.seriesPublicID,
			Title:    row.seriesTitle,
			Locale:   row.seriesLocale,
		})
		if err != nil {
			return nil, err
		}
	}
	if namesCoins(row) {
		item.CoinName = coinName
	}
	// A purchase is of an episode, a volume, the rest of a series, or a pack
	// of coins, and the library names whichever it bought.
	switch {
	case row.coinPackID.Valid:
		item.CoinPack = &publiratypesv1.PurchasedCoinPack{
			Id:         row.coinPackID.UUID.String(),
			PublicId:   row.coinPackPublicID,
			Coins:      row.coinPackCoins,
			BonusCoins: row.coinPackBonusCoins,
		}
	case row.volumeID.Valid:
		item.Volume = &publiratypesv1.Volume{
			Id:         row.volumeID.UUID.String(),
			PublicId:   row.volumePublicID,
			Title:      row.volumeTitle,
			OrderIndex: row.volumeOrderIndex,
		}
	case row.seriesBundleID.Valid:
		item.SeriesBundle = &publiratypesv1.SeriesBundle{
			Id:              row.seriesBundleID.UUID.String(),
			EpisodeCount:    row.seriesBundleEpisodeCount,
			DiscountPercent: row.seriesBundleDiscountPercent,
		}
	default:
		item.Episode = protomapper.Episode(protomapper.EpisodeRow{
			ID:         row.episodeID.UUID,
			PublicID:   row.episodePublicID,
			Title:      row.episodeTitle,
			Locale:     row.episodeLocale,
			OrderIndex: row.episodeOrderIndex,
		})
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
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, pagination.DecodeTimeUUID)
	if err != nil {
		return nil, err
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
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(pagination.ListKey{}, cursor, keys, rows, hasMore, func(row purchasePageRow) (time.Time, uuid.UUID) {
		return row.purchasedAt, row.id
	})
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
