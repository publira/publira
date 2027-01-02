package publicapi

import (
	"context"
	"database/sql"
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
	prepared, err := s.prepareCheckout(ctx, checkoutStart{
		tenant:        tenant,
		user:          user,
		action:        actionStartPurchaseCheckout,
		surface:       surface,
		promotionCode: promotionCode,
		provider:      req.Provider,
		locale:        req.Locale,
	})
	if err != nil {
		return nil, err
	}

	// The checkout page names the episode in the reader's language.
	sale, err := s.resolveEpisodeSale(ctx, tenant.ID, user.ID, episodeID, surface, kind, prepared.readerLocale)
	if err != nil {
		return nil, err
	}
	if err := s.refuseHeldEpisode(ctx, s.queriesFor(ctx), tenant.ID, user.ID, episodeID, kind); err != nil {
		return nil, err
	}
	episode, price, readingPeriodHours := sale.episode, sale.price, sale.readingPeriodHours
	promoted := promotionSale{episodeID: episode.ID, kind: kind, price: price}
	var applied appliedPromotionCode
	if promotionCode != "" {
		if applied, err = s.applyPromotionCode(ctx, s.queriesFor(ctx), tenant.ID, user.ID, promotionCode, promoted); err != nil {
			return nil, err
		}
	}

	sold := checkoutReturn{kind: returnFromEpisode, seriesPublicID: episode.SeriesPublicID, episodePublicID: episode.PublicID}
	successURL := checkoutReturnURL(prepared.client, sold, checkoutStatusSuccess)
	// A code that takes the whole price off leaves nothing for a provider to
	// charge, so the purchase is recorded here and the reader is sent where a
	// paid checkout would have returned them.
	if applied.id != uuid.Nil && applied.price == 0 {
		if _, err := s.grantPurchaseWithPromotionCode(ctx, tenant.ID, user.ID, promotionCode, grantedSale{
			episodeID:          episode.ID,
			kind:               kind,
			listPrice:          price,
			readingPeriodHours: readingPeriodHours,
			currency:           prepared.currency,
		}); err != nil {
			return nil, err
		}
		return &publirav1.StartEpisodeCheckoutResponse{CheckoutUrl: successURL}, nil
	}

	lineItemName := episode.Title
	if kind == paymentprovider.KindRental {
		code, err := locale.Resolve(prepared.readerLocale)
		if err != nil {
			return nil, s.internalError(ctx, "reader locale is not a supported locale", err, "tenant_id", tenant.ID.String())
		}
		lineItemName, err = rentalLineItemName(code, episode.Title, readingPeriodHours)
		if err != nil {
			return nil, s.internalError(ctx, "failed to name the rental line item", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
	}
	checkoutURL, err := s.startPromotedCheckout(ctx, prepared, promotionCode, applied, promoted, paymentprovider.CheckoutRequest{
		Purchase: paymentprovider.Purchase{
			TenantID:           tenant.ID,
			ReaderID:           user.ID,
			EpisodeID:          episode.ID,
			Kind:               kind,
			Price:              price,
			Currency:           prepared.currency,
			ReadingPeriodHours: readingPeriodHours,
		},
		LineItemName: lineItemName,
		SuccessURL:   successURL,
		CancelURL:    checkoutReturnURL(prepared.client, sold, checkoutStatusCancelled),
	})
	if err != nil {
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

// seriesBundleEpisodes reads the episodes of the bundles bought in rows, by
// bundle. A page that holds no bundle reads nothing.
func (s *apiServer) seriesBundleEpisodes(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	rows []purchasePageRow,
) (map[uuid.UUID][]*publiratypesv1.Episode, error) {
	var bundleIDs []uuid.UUID
	for _, row := range rows {
		if row.seriesBundleID.Valid {
			bundleIDs = append(bundleIDs, row.seriesBundleID.UUID)
		}
	}
	if len(bundleIDs) == 0 {
		return nil, nil
	}
	episodes, err := s.queriesFor(ctx).ListSeriesBundleEpisodes(ctx, dbmodels.ListSeriesBundleEpisodesParams{
		TenantID:        tenantID,
		SeriesBundleIds: bundleIDs,
		Locale:          locale,
		Surface:         sql.NullString{String: surface, Valid: true},
	})
	if err != nil {
		return nil, err
	}
	return protomapper.SeriesBundleEpisodes(episodes), nil
}

// purchaseItemFromRow maps one purchase of the reader's library. coinName is
// the tenant's word for its coins in the reader's locale, which a purchase
// paid with coins and a purchase of a pack are answered with, and
// bundleEpisodes the episodes of each bundle on the page.
func purchaseItemFromRow(
	row purchasePageRow,
	coinName string,
	bundleEpisodes map[uuid.UUID][]*publiratypesv1.Episode,
	now time.Time,
) (*publirav1.MyPurchase, error) {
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
			Episodes:        bundleEpisodes[row.seriesBundleID.UUID],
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
	bundleEpisodes, err := s.seriesBundleEpisodes(ctx, tenant.ID, surface, readerLocale, rows)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the episodes of purchased series bundles", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	now := time.Now()
	items := make([]*publirav1.MyPurchase, 0, len(rows))
	for _, row := range rows {
		item, err := purchaseItemFromRow(row, coinName, bundleEpisodes, now)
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
