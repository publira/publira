package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/appstore"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentrecord"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/storeclients"
	"github.com/publira/publira/server/internal/storeproduct"
	"github.com/publira/publira/server/internal/storepurchase"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

const (
	storeAppStore   = storepurchase.StoreAppStore
	storeGooglePlay = storepurchase.StoreGooglePlay
)

// storePurchaseIntentLifetime is how long after an intent took its terms the
// store may charge for them. It bounds how long terms that have ended, such as
// a campaign's price or a pack's bonus, can still be bought on, and is long
// enough for a payment the store holds pending — an App Store purchase
// waiting for a parent's approval, or a Google Play one paid in cash —
// which the store charges for days after the payment sheet closed.
const storePurchaseIntentLifetime = 7 * 24 * time.Hour

// supersedeLapsedStorePurchaseIntent sets aside the reader's open intent for
// the episode or the pack and productID once it has outlived its lifetime, so
// the intent the caller opens next is a new one, with a new id, on the terms
// in force now. The lapsed one is not changed, since a transaction the store
// charged on it while it lived still names it and is recorded on its terms.
func (s *apiServer) supersedeLapsedStorePurchaseIntent(ctx context.Context, queries Querier, tenantID, userID uuid.UUID, episodeID, coinPackID uuid.NullUUID, productID string) error {
	if err := queries.SupersedeLapsedStorePurchaseIntent(ctx, dbmodels.SupersedeLapsedStorePurchaseIntentParams{
		TenantID:     tenantID,
		UserID:       userID,
		ProductID:    productID,
		EpisodeID:    episodeID,
		CoinPackID:   coinPackID,
		LapsedBefore: time.Now().Add(-storePurchaseIntentLifetime),
	}); err != nil {
		return s.internalDBError(ctx, "failed to supersede a lapsed store purchase intent", err, "tenant_id", tenantID.String(), "product_id", productID)
	}
	return nil
}

// appStoreTransactions is the part of the App Store Server API a confirmation
// asks.
type appStoreTransactions interface {
	GetTransactionInfo(ctx context.Context, credentials appstore.Credentials, environment, transactionID string) (string, error)
	GetAllSubscriptionStatuses(ctx context.Context, credentials appstore.Credentials, environment, transactionID string) ([]appstore.SubscriptionStatus, error)
}

// googlePlayPurchases is the part of the Google Play Developer API a
// confirmation asks.
type googlePlayPurchases interface {
	GetProductPurchaseV2(ctx context.Context, serviceAccountKey []byte, packageName, token string) (googleplay.ProductPurchaseV2, error)
	GetSubscriptionPurchase(ctx context.Context, serviceAccountKey []byte, packageName, token string) (googleplay.SubscriptionPurchase, error)
}

// storeClients reach the two stores on a tenant's behalf.
type storeClients struct {
	appStoreVerifier *appstore.Verifier
	appStore         appStoreTransactions
	googlePlay       googlePlayPurchases
	googlePlayPush   googlePlayPushVerifier
}

// newStoreClients answers the clients cfg configures, which reach the stores
// themselves for the zero Config.
func newStoreClients(cfg storeclients.Config) storeClients {
	return storeClients{
		appStoreVerifier: cfg.AppStoreVerifier(),
		appStore:         appstore.NewClient(cfg.AppStore),
		googlePlay:       googleplay.NewClient(cfg.GooglePlay),
		googlePlayPush:   googleplay.NewPushVerifier(cfg.GooglePlayPush),
	}
}

func (s *apiServer) StartStorePurchase(
	ctx context.Context,
	req *publirav1.StartStorePurchaseRequest,
) (*publirav1.StartStorePurchaseResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	// A request names an episode or a pack, and one naming both is refused
	// rather than read as either.
	var episodeID, packID uuid.UUID
	switch {
	case req.EpisodeId != "" && req.CoinPackId != "":
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("name an episode or a coin pack, not both"), "coin_pack_id")
	case req.CoinPackId != "":
		packID, err = requestRecordID("coin_pack_id", req.CoinPackId)
	default:
		episodeID, err = requestRecordID("episode_id", req.EpisodeId)
	}
	if err != nil {
		return nil, err
	}
	store := req.Store
	if store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE && store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY {
		return nil, connect.NewError(connect.CodeInvalidArgument, "store is required")
	}
	promotionCode := promotionCodeOf(req.PromotionCode)
	// A pack's coins are worth what was paid for them, so no code is taken
	// off one.
	if promotionCode != "" && packID != uuid.Nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("a coin pack takes no promotion code"), "promotion_code")
	}
	if err := s.chargeReaderAction(ctx, actionStartPurchaseCheckout, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.chargePromotionCodeAttempt(ctx, tenant.ID, user.ID, promotionCode); err != nil {
		return nil, err
	}
	if err := s.requireStoreSelling(ctx, tenant.ID, store); err != nil {
		return nil, err
	}
	if packID != uuid.Nil {
		return s.startStoreCoinPackPurchase(ctx, tenant.ID, user.ID, packID)
	}

	queries := s.queriesFor(ctx)
	sale, err := s.resolveStoreEpisodeSale(ctx, tenant.ID, user.ID, episodeID)
	if err != nil {
		return nil, err
	}
	episode, price := sale.episode, sale.price
	currency, err := s.tenantCurrency(ctx, queries, tenant.ID)
	if err != nil {
		return nil, err
	}
	// A code is applied to the price in force and the intent opened at the
	// product of the discounted price, which the tenant's store has to sell.
	var listPrice sql.NullInt32
	var promotionCodeID uuid.NullUUID
	if promotionCode != "" {
		applied, err := s.applyPromotionCode(ctx, queries, tenant.ID, user.ID, promotionCode, promotionSale{episodeID: episode.ID, kind: paymentprovider.KindPurchase, price: price})
		if err != nil {
			return nil, err
		}
		// Nothing is left to pay, so the store sells nothing and the purchase
		// is recorded at once.
		if applied.price == 0 {
			granted, err := s.grantPurchaseWithPromotionCode(ctx, tenant.ID, user.ID, promotionCode, grantedSale{
				episodeID:          episode.ID,
				kind:               paymentprovider.KindPurchase,
				listPrice:          price,
				readingPeriodHours: sale.readingPeriodHours,
				currency:           currency,
			})
			if err != nil {
				return nil, err
			}
			readerLocale, err := readerLocaleOf("", tenant)
			if err != nil {
				return nil, err
			}
			purchase, err := s.myPurchase(ctx, s.queriesFor(ctx), tenant.ID, user.ID, readerLocale, "", granted.ID)
			if err != nil {
				return nil, err
			}
			return noStorePrivateResponse(ctx, &publirav1.StartStorePurchaseResponse{Purchase: purchase}), nil
		}
		if err := s.requireStoreProduct(ctx, tenant.ID, applied.price); err != nil {
			return nil, err
		}
		listPrice = sql.NullInt32{Int32: applied.listPrice, Valid: true}
		promotionCodeID = uuid.NullUUID{UUID: applied.id, Valid: true}
		price = applied.price
	}
	openIntent := func(q Querier) (dbmodels.StorePurchaseIntent, error) {
		productID := storeproduct.ProductID(price)
		if err := s.supersedeLapsedStorePurchaseIntent(ctx, q, tenant.ID, user.ID, uuid.NullUUID{UUID: episode.ID, Valid: true}, uuid.NullUUID{}, productID); err != nil {
			return dbmodels.StorePurchaseIntent{}, err
		}
		intentID, err := s.newRowID(ctx, "failed to generate a store purchase intent ID", "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		if err != nil {
			return dbmodels.StorePurchaseIntent{}, err
		}
		// The intent keeps the price for its lifetime, so a campaign ending
		// before the store charges the reader does not change what it is
		// recorded at.
		intent, err := q.OpenStorePurchaseIntent(ctx, dbmodels.OpenStorePurchaseIntentParams{
			ID:        intentID,
			TenantID:  tenant.ID,
			UserID:    user.ID,
			EpisodeID: episode.ID,
			Price:     price,
			Currency:  currency,
			ProductID: productID,
			// The terms the payment sheet opens on, which the purchase keeps
			// however long the confirmation takes to arrive.
			ReadingPeriodHours: episode.ReadingPeriodHours,
			ListPrice:          listPrice,
			PromotionCodeID:    promotionCodeID,
		})
		if err != nil {
			return dbmodels.StorePurchaseIntent{}, s.internalDBError(ctx, "failed to open a store purchase intent", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
		}
		return intent, nil
	}
	var intent dbmodels.StorePurchaseIntent
	if promotionCodeID.Valid {
		// The open intent holds the code for the episode while the store may
		// charge for it, so it is opened under the code's lock and counted
		// against the reader's other holds. An intent answered again with
		// another code no longer holds the one it was opened with.
		_, err = s.withPromotionCodeLock(ctx, tenant.ID, user.ID, promotionCode, promotionSale{episodeID: episode.ID, kind: paymentprovider.KindPurchase, price: listPrice.Int32}, func(txq *dbmodels.Queries, _ appliedPromotionCode) error {
			var err error
			intent, err = openIntent(txq)
			return err
		})
	} else {
		intent, err = openIntent(queries)
	}
	if err != nil {
		return nil, err
	}
	return noStorePrivateResponse(ctx, &publirav1.StartStorePurchaseResponse{
		IntentId:  intent.ID.String(),
		ProductId: intent.ProductID,
	}), nil
}

// namesStoreProducts answers whether a catalog read from surface names the
// store product of the episodes it prices: only the app buys through a store,
// and only when the tenant's app sells through one.
func (s *apiServer) namesStoreProducts(ctx context.Context, tenantID uuid.UUID, surface string) (bool, error) {
	if surface != "app" {
		return false, nil
	}
	route, err := s.appPurchaseRoute(ctx, tenantID)
	if err != nil {
		return false, err
	}
	return route == paymentsettings.RouteStore, nil
}

// setEpisodeStoreProduct names the store product the episode's permanent copy
// is sold as now, from the prices and the purchase availability it already
// carries, on a read namesStoreProducts allows. The price is the one
// resolveStoreEpisodeSale charges, so the product is the one StartStorePurchase
// opens the intent at.
func setEpisodeStoreProduct(episode *publirattypesv1.Episode) {
	if episode.Price <= 0 {
		return
	}
	switch episode.PurchaseAvailability {
	case publirattypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_ALL, publirattypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_APP:
	default:
		return
	}
	price := episode.Price
	if episode.CampaignPrice > 0 {
		price = episode.CampaignPrice
	}
	episode.StoreProductId = storeproduct.ProductID(price)
}

// requireStoreSelling answers failed_precondition unless the tenant's app sells
// through the store and the store the app is about to charge through is ready
// and can verify the charge: the route needs only one of the two stores, a
// store switched off sells nothing new however much of what it sold before it
// still follows, and a charge through one whose key does not decrypt could not
// be confirmed.
func (s *apiServer) requireStoreSelling(ctx context.Context, tenantID uuid.UUID, store publirav1.InAppPurchaseStore) error {
	stores := s.appStores(ctx)
	config, err := stores.Get(ctx, tenantID)
	if err != nil {
		return s.internalDBError(ctx, "failed to get tenant store settings", err, "tenant_id", tenantID.String())
	}
	if config.Route != paymentsettings.RouteStore {
		return connect.NewError(connect.CodeFailedPrecondition, "the app does not sell through the store")
	}
	name, ready := storeAppStore, config.AppStore.Ready
	if store == publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY {
		name, ready = storeGooglePlay, config.GooglePlay.Ready
	}
	if !ready {
		return connect.NewError(connect.CodeFailedPrecondition, "the store is not ready")
	}
	if name == storeGooglePlay {
		_, err = stores.LoadGooglePlayCredentials(ctx, tenantID)
	} else {
		_, err = stores.LoadAppStoreCredentials(ctx, tenantID)
	}
	switch {
	case err == nil:
		return nil
	case errors.Is(err, paymentsettings.ErrStoreNotConfigured):
		return connect.NewError(connect.CodeFailedPrecondition, "the store is not ready")
	case paymentsettings.IsUnavailable(err):
		s.logger.WarnContext(ctx, "store purchase refused because the store's key does not decrypt", "tenant_id", tenantID.String(), "store", name, "error", err)
		return connect.NewError(connect.CodeFailedPrecondition, "the store is not ready")
	default:
		return s.internalDBError(ctx, "failed to load store credentials", err, "tenant_id", tenantID.String(), "store", name)
	}
}

// storeTransaction is a transaction the store has vouched for.
type storeTransaction struct {
	store         string
	transactionID string
	productID     string
	// accountToken is the intent the app set on the purchase.
	accountToken string
	// purchasedAt is when the store charged the reader, zero when the store
	// did not say.
	purchasedAt time.Time
	isTest      bool
}

func (s *apiServer) ConfirmStorePurchase(
	ctx context.Context,
	req *publirav1.ConfirmStorePurchaseRequest,
) (*publirav1.ConfirmStorePurchaseResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	signed := strings.TrimSpace(req.Transaction)
	if signed == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "transaction is required")
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if err := s.chargeReaderAction(ctx, actionConfirmStorePurchase, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	var transaction storeTransaction
	switch req.Store {
	case publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE:
		// The app's copy is verified before anything else, so a transaction
		// already recorded is answered without asking Apple again.
		claimed, err := s.stores.appStoreVerifier.VerifyTransaction(signed)
		if err != nil {
			s.logger.WarnContext(ctx, "store transaction does not verify", "tenant_id", tenant.ID.String(), "store", storeAppStore, "error", err)
			return nil, connect.NewError(connect.CodeInvalidArgument, "transaction does not verify")
		}
		if purchase, found, err := s.recordedStorePurchase(ctx, s.queriesFor(ctx), tenant.ID, user.ID, readerLocale, storeAppStore, claimed.TransactionID); err != nil || found {
			return confirmedStorePurchase(ctx, purchase, err)
		}
		transaction, err = s.verifyAppStoreTransaction(ctx, tenant.ID, claimed)
		if err != nil {
			return nil, err
		}
	case publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY:
		productID := strings.TrimSpace(req.ProductId)
		if productID == "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, "product_id is required for Google Play")
		}
		if purchase, found, err := s.recordedStorePurchase(ctx, s.queriesFor(ctx), tenant.ID, user.ID, readerLocale, storeGooglePlay, signed); err != nil || found {
			return confirmedStorePurchase(ctx, purchase, err)
		}
		transaction, err = s.verifyGooglePlayPurchase(ctx, tenant.ID, productID, signed)
		if err != nil {
			return nil, err
		}
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, "store is required")
	}

	purchase, err := s.recordStorePurchase(ctx, tenant.ID, user.ID, readerLocale, transaction)
	return confirmedStorePurchase(ctx, purchase, err)
}

func confirmedStorePurchase(ctx context.Context, purchase *publirav1.MyPurchase, err error) (*publirav1.ConfirmStorePurchaseResponse, error) {
	if err != nil {
		return nil, err
	}
	return noStorePrivateResponse(ctx, &publirav1.ConfirmStorePurchaseResponse{Purchase: purchase}), nil
}

// recordedStorePurchase answers the purchase a transaction was already
// recorded as, titled in locale. Another reader's purchase is permission_denied: the store
// charged whoever opened the intent, and the caller is not them.
func (s *apiServer) recordedStorePurchase(
	ctx context.Context,
	queries Querier,
	tenantID, userID uuid.UUID,
	locale, store, transactionID string,
) (*publirav1.MyPurchase, bool, error) {
	existing, err := queries.GetStorePurchaseByTransaction(ctx, dbmodels.GetStorePurchaseByTransactionParams{
		TenantID:           tenantID,
		Store:              store,
		StoreTransactionID: transactionID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, s.internalDBError(ctx, "failed to look up a store purchase", err, "tenant_id", tenantID.String(), "store", store)
	}
	if !existing.UserID.Valid || existing.UserID.UUID != userID {
		return nil, false, connect.NewError(connect.CodePermissionDenied, "transaction belongs to another reader")
	}
	purchase, err := s.myPurchase(ctx, queries, tenantID, userID, locale, "", existing.ID)
	return purchase, err == nil, err
}

// myPurchase reads one purchase of the reader's, of an episode or of a pack,
// as the library lists it. coinName is the tenant's word for its coins in
// locale, which a purchase paid with coins is answered with; a purchase of a
// pack reads it here when the caller passes none.
func (s *apiServer) myPurchase(ctx context.Context, queries Querier, tenantID, userID uuid.UUID, locale, coinName string, purchaseID uuid.UUID) (*publirav1.MyPurchase, error) {
	row, err := queries.GetMyPurchase(ctx, dbmodels.GetMyPurchaseParams{
		TenantID: tenantID,
		UserID:   userID,
		ID:       purchaseID,
		Locale:   locale,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read a store purchase", err, "tenant_id", tenantID.String(), "purchase_id", purchaseID.String())
	}
	if row.CoinPackID.Valid && coinName == "" {
		if coinName, err = s.coinNameFor(ctx, tenantID, locale); err != nil {
			return nil, err
		}
	}
	purchase, err := purchaseItemFromRow(purchasePageRow{
		id:                 row.ID,
		kind:               row.Kind,
		priceAtPurchase:    row.PriceAtPurchase,
		currency:           row.Currency,
		expiresAt:          row.ExpiresAt,
		revokedAt:          row.RevokedAt,
		purchasedAt:        row.PurchasedAt,
		coinsSpent:         row.CoinsSpent,
		episodeID:          row.EpisodeID,
		episodePublicID:    row.EpisodePublicID.String,
		episodeTitle:       row.EpisodeTitle,
		episodeLocale:      row.EpisodeTitleLocale,
		episodeOrderIndex:  row.EpisodeOrderIndex.Int32,
		coinPackID:         row.CoinPackID,
		coinPackPublicID:   row.CoinPackPublicID.String,
		coinPackCoins:      row.CoinPackCoins.Int32,
		coinPackBonusCoins: row.CoinPackBonusCoins.Int32,
		seriesID:           row.SeriesID,
		seriesPublicID:     row.SeriesPublicID.String,
		seriesTitle:        row.SeriesTitle,
		seriesLocale:       row.SeriesTitleLocale,
		listPrice:          row.ListPrice,
		promotionCode:      row.PromotionCode,
	}, coinName, time.Now())
	if err != nil {
		return nil, s.internalError(ctx, "purchase holds a kind this build does not know", err, "tenant_id", tenantID.String(), "purchase_id", purchaseID.String())
	}
	return purchase, nil
}

func (s *apiServer) appStores(ctx context.Context) *paymentsettings.AppStores {
	return paymentsettings.NewAppStores(s.queriesFor(ctx), s.encryptor)
}

// storeCredentialsError answers a store the tenant cannot verify through: one
// whose key or app was removed, or whose key does not decrypt. A store merely
// switched off still verifies what it sold.
func (s *apiServer) storeCredentialsError(ctx context.Context, tenantID uuid.UUID, store string, err error) error {
	if errors.Is(err, paymentsettings.ErrStoreNotConfigured) || paymentsettings.IsUnavailable(err) {
		s.logger.WarnContext(ctx, "store purchase refused because the store has no usable key or no app", "tenant_id", tenantID.String(), "store", store, "error", err)
		return connect.NewError(connect.CodeFailedPrecondition, "the store is not ready")
	}
	return s.internalDBError(ctx, "failed to load store credentials", err, "tenant_id", tenantID.String(), "store", store)
}

// storeRefusedCredentialsError answers a store that refused the tenant's own
// key, which no retry by the reader can fix.
func (s *apiServer) storeRefusedCredentialsError(ctx context.Context, tenantID uuid.UUID, store string, err error) error {
	s.logger.ErrorContext(ctx, "the store refused the tenant's credentials", "tenant_id", tenantID.String(), "store", store, "error", err)
	return connect.NewError(connect.CodeFailedPrecondition, "the store is not ready")
}

func (s *apiServer) storeUnavailableError(ctx context.Context, tenantID uuid.UUID, store string, err error) error {
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	s.logger.WarnContext(ctx, "the store could not be reached to verify a transaction", "tenant_id", tenantID.String(), "store", store, "error", err)
	return connect.NewError(connect.CodeUnavailable, "the store could not be reached")
}

// verifyAppStoreTransaction asks the App Store for the transaction the app
// sent and reads what Apple answers, rather than the app's copy, as the
// transaction: the app's copy may be one Apple has since revoked.
func (s *apiServer) verifyAppStoreTransaction(ctx context.Context, tenantID uuid.UUID, claimed appstore.Transaction) (storeTransaction, error) {
	credentials, err := s.appStores(ctx).LoadAppStoreCredentials(ctx, tenantID)
	if err != nil {
		return storeTransaction{}, s.storeCredentialsError(ctx, tenantID, storeAppStore, err)
	}
	if claimed.BundleID != credentials.BundleIdentifier {
		return storeTransaction{}, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("transaction belongs to another app"), rpcerrors.ReasonAppStoreTransactionOtherApp)
	}
	if claimed.Environment != appstore.EnvironmentProduction && claimed.Environment != appstore.EnvironmentSandbox {
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "transaction names no App Store environment")
	}

	signed, err := s.stores.appStore.GetTransactionInfo(ctx, appstore.Credentials{
		IssuerID:         credentials.IssuerID,
		KeyID:            credentials.KeyID,
		PrivateKey:       credentials.PrivateKey,
		BundleIdentifier: credentials.BundleIdentifier,
	}, claimed.Environment, claimed.TransactionID)
	switch {
	case errors.Is(err, appstore.ErrTransactionNotFound):
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "the App Store knows no such transaction")
	case errors.Is(err, appstore.ErrUnauthorized), errors.Is(err, appstore.ErrInvalidCredentials):
		return storeTransaction{}, s.storeRefusedCredentialsError(ctx, tenantID, storeAppStore, err)
	case err != nil:
		return storeTransaction{}, s.storeUnavailableError(ctx, tenantID, storeAppStore, err)
	}
	current, err := s.stores.appStoreVerifier.VerifyTransaction(signed)
	if err != nil {
		return storeTransaction{}, s.internalError(ctx, "the App Store answered a transaction that does not verify", err, "tenant_id", tenantID.String())
	}
	if current.TransactionID != claimed.TransactionID || current.BundleID != credentials.BundleIdentifier {
		return storeTransaction{}, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("transaction belongs to another app"), rpcerrors.ReasonAppStoreTransactionOtherApp)
	}
	if current.Type != appstore.TypeConsumable {
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "transaction is not for a consumable product")
	}
	if current.RevocationDate != 0 {
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "transaction has been revoked")
	}
	return storeTransaction{
		store:         storeAppStore,
		transactionID: current.TransactionID,
		productID:     current.ProductID,
		accountToken:  current.AppAccountToken,
		purchasedAt:   appStoreTime(current.PurchaseDate),
		isTest:        current.Environment == appstore.EnvironmentSandbox,
	}, nil
}

// verifyGooglePlayPurchase asks Google Play for the purchase a token names.
// The token is looked up in the tenant's own app, so a purchase made in
// another app is one Google Play does not find. It is looked up by the token
// alone, and the product recorded is the one Google Play says the token
// bought: productID is what the reader claims, and a claim Google Play does
// not bear out is refused rather than compared with the intent.
func (s *apiServer) verifyGooglePlayPurchase(ctx context.Context, tenantID uuid.UUID, productID, token string) (storeTransaction, error) {
	credentials, err := s.appStores(ctx).LoadGooglePlayCredentials(ctx, tenantID)
	if err != nil {
		return storeTransaction{}, s.storeCredentialsError(ctx, tenantID, storeGooglePlay, err)
	}
	purchase, err := s.stores.googlePlay.GetProductPurchaseV2(ctx, []byte(credentials.ServiceAccountKey), credentials.PackageName, token)
	switch {
	case errors.Is(err, googleplay.ErrPurchaseNotFound):
		return storeTransaction{}, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("no such purchase is known to Google Play"), rpcerrors.ReasonGooglePlayPurchaseNotFound)
	case errors.Is(err, googleplay.ErrUnauthorized), errors.Is(err, googleplay.ErrInvalidCredentials):
		return storeTransaction{}, s.storeRefusedCredentialsError(ctx, tenantID, storeGooglePlay, err)
	case err != nil:
		return storeTransaction{}, s.storeUnavailableError(ctx, tenantID, storeGooglePlay, err)
	}
	switch purchase.PurchaseStateContext.PurchaseState {
	case googleplay.PurchaseStateV2Purchased:
	case googleplay.PurchaseStateV2Pending:
		return storeTransaction{}, connect.NewError(connect.CodeFailedPrecondition, "the purchase is still pending")
	default:
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "the purchase was canceled")
	}
	// An intent is for one product, so a token that bought several, or none
	// Google Play names, is not the purchase of one.
	if len(purchase.ProductLineItems) != 1 || purchase.ProductLineItems[0].ProductID == "" {
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "the purchase is not of one product")
	}
	bought := purchase.ProductLineItems[0].ProductID
	if bought != productID {
		return storeTransaction{}, connect.NewError(connect.CodeInvalidArgument, "the purchase is of another product")
	}
	return storeTransaction{
		store:         storeGooglePlay,
		transactionID: token,
		productID:     bought,
		accountToken:  purchase.ObfuscatedExternalAccountID,
		purchasedAt:   purchase.PurchaseCompletionTime,
		isTest:        purchase.IsTest(),
	}, nil
}

// appStoreTime reads an App Store instant in milliseconds since the epoch,
// zero for one the transaction does not carry.
func appStoreTime(millis int64) time.Time {
	if millis <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(millis)
}

// createStorePurchase records the purchase of the episode or the pack an
// intent was opened for, or the tip, on the terms it was opened on, and grants
// the coins of a pack. A pack's coins expire the tenant's expiry_days after the
// purchase, as the intent keeps them.
func createStorePurchase(ctx context.Context, txq *dbmodels.Queries, intent dbmodels.StorePurchaseIntent, transaction storeTransaction) (dbmodels.Purchase, error) {
	purchaseID, err := uuid.NewV7()
	if err != nil {
		return dbmodels.Purchase{}, fmt.Errorf("generate purchase id: %w", err)
	}
	if intent.CoinPackID.Valid {
		purchase, err := txq.CreateStoreCoinPackPurchase(ctx, dbmodels.CreateStoreCoinPackPurchaseParams{
			ID:                 purchaseID,
			TenantID:           intent.TenantID,
			UserID:             intent.UserID,
			CoinPackID:         intent.CoinPackID.UUID,
			PriceAtPurchase:    intent.Price,
			Currency:           intent.Currency,
			Store:              transaction.store,
			StoreTransactionID: transaction.transactionID,
			IsTest:             transaction.isTest,
		})
		if err != nil {
			return dbmodels.Purchase{}, err
		}
		return purchase, paymentrecord.RecordCoinPackSale(ctx, txq, purchase, paymentrecord.CoinPackTerms{
			Coins:      intent.Coins.Int32,
			BonusCoins: intent.BonusCoins.Int32,
			ExpiryDays: intent.CoinExpiryDays.Int32,
		})
	}
	// A tip's intent has no reading period, so its purchase never expires.
	var expiresAt sql.NullTime
	if hours := intent.ReadingPeriodHours.Int32; intent.ReadingPeriodHours.Valid && hours > 0 {
		now := time.Now().UTC()
		expiresAt = sql.NullTime{Time: now.AddDate(0, 0, int(hours/24)).Add(time.Duration(hours%24) * time.Hour), Valid: true}
	}
	return txq.CreateStorePurchase(ctx, dbmodels.CreateStorePurchaseParams{
		ID:                 purchaseID,
		TenantID:           intent.TenantID,
		UserID:             intent.UserID,
		EpisodeID:          intent.EpisodeID.UUID,
		PriceAtPurchase:    intent.Price,
		Currency:           intent.Currency,
		ExpiresAt:          expiresAt,
		Store:              transaction.store,
		StoreTransactionID: transaction.transactionID,
		IsTest:             transaction.isTest,
		Kind:               intent.Kind,
		ListPrice:          intent.ListPrice,
		PromotionCodeID:    intent.PromotionCodeID,
	})
}

// recordStorePurchase turns a verified transaction into the purchase of the
// intent it names, once, and answers it titled in locale.
func (s *apiServer) recordStorePurchase(ctx context.Context, tenantID, userID uuid.UUID, locale string, transaction storeTransaction) (*publirav1.MyPurchase, error) {
	intentID, err := uuid.Parse(transaction.accountToken)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "transaction names no purchase intent")
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin store purchase transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	intent, err := txq.LockStorePurchaseIntent(ctx, dbmodels.LockStorePurchaseIntentParams{TenantID: tenantID, ID: intentID})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "transaction names no purchase intent")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to lock a store purchase intent", err, "tenant_id", tenantID.String())
	}
	// Held until this commits, so a refund of the same transaction lands either
	// before the purchase, as a held refund applied below, or after it.
	if err := storepurchase.LockTransaction(ctx, txq, tenantID, transaction.store, transaction.transactionID); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock a store transaction", err, "tenant_id", tenantID.String())
	}
	// Checked under the intent's lock: a concurrent confirmation of the same
	// transaction has committed its purchase by the time this one holds it.
	if purchase, found, err := s.recordedStorePurchase(ctx, txq, tenantID, userID, locale, transaction.store, transaction.transactionID); err != nil || found {
		return purchase, err
	}
	if intent.UserID != userID {
		return nil, connect.NewError(connect.CodePermissionDenied, "purchase intent belongs to another reader")
	}
	// A superseded intent was set aside unused, and the lifetime below
	// decides whether the transaction was charged while it lived.
	if intent.ConsumedAt.Valid && !intent.SupersededAt.Valid {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "purchase intent has already been used")
	}
	if intent.ProductID != transaction.productID {
		return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("transaction bought another product than the intent"), rpcerrors.ReasonStorePurchaseIntentProductMismatch)
	}
	// Judged by when the store charged the reader rather than by when the
	// transaction reached here, which the store hands the app again on its
	// next launch however late that is. A transaction the store gave no time
	// for is judged by now, which is no earlier than it was charged.
	purchasedAt := transaction.purchasedAt
	if purchasedAt.IsZero() {
		purchasedAt = time.Now()
	}
	if purchasedAt.After(intent.OpenedAt.Add(storePurchaseIntentLifetime)) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "transaction was bought after its purchase intent expired")
	}

	purchase, err := createStorePurchase(ctx, txq, intent, transaction)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record a store purchase", err, "tenant_id", tenantID.String(), "store", transaction.store)
	}
	if err := paymentrecord.RecordPromotionCodeRedemption(ctx, txq, purchase); err != nil {
		return nil, s.internalDBError(ctx, "failed to record a promotion code redemption", err, "tenant_id", tenantID.String(), "purchase_id", purchase.ID.String())
	}
	if err := tenantwebhooks.QueuePurchaseCompleted(ctx, txq, tenantID, purchase.ID); err != nil {
		return nil, s.internalError(ctx, "failed to queue the webhook events of a store purchase", err, "tenant_id", tenantID.String(), "purchase_id", purchase.ID.String())
	}
	if purchase.Kind == string(paymentprovider.KindTip) {
		if err := tenantwebhooks.QueueTipReceived(ctx, txq, tenantID, purchase.ID); err != nil {
			return nil, s.internalError(ctx, "failed to queue the webhook events of a store tip", err, "tenant_id", tenantID.String(), "purchase_id", purchase.ID.String())
		}
	}
	refunded, err := storepurchase.ApplyHeldRefund(ctx, txq, tenantID, purchase.ID, transaction.store, transaction.transactionID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to apply a held store refund", err, "tenant_id", tenantID.String())
	}
	if refunded {
		s.logger.InfoContext(ctx, "applied a store refund that arrived before its purchase",
			"tenant_id", tenantID.String(), "purchase_id", purchase.ID, "store", transaction.store)
	}
	if err := txq.ConsumeStorePurchaseIntent(ctx, dbmodels.ConsumeStorePurchaseIntentParams{TenantID: tenantID, ID: intent.ID}); err != nil {
		return nil, s.internalDBError(ctx, "failed to consume a store purchase intent", err, "tenant_id", tenantID.String())
	}
	// The engagement events are an episode's, and a pack is not one, nor is a
	// tip a purchase of the episode it names.
	if purchase.EpisodeID.Valid && purchase.Kind != string(paymentprovider.KindTip) {
		eventID, err := s.newRowID(ctx, "failed to generate a content event ID for a store purchase", "tenant_id", tenantID.String(), "purchase_id", purchase.ID.String())
		if err != nil {
			return nil, err
		}
		if _, err := txq.ProjectPurchaseContentEventByID(ctx, dbmodels.ProjectPurchaseContentEventByIDParams{
			ID:         eventID,
			TenantID:   tenantID,
			PurchaseID: purchase.ID,
		}); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, s.internalDBError(ctx, "failed to project a store purchase", err, "tenant_id", tenantID.String())
		}
	}
	// A purchase Google Play has already voided is not one to consume.
	if transaction.store == storeGooglePlay && !refunded {
		payload, err := json.Marshal(outbox.GooglePlayPurchaseConsumePayload{
			TenantID:      tenantID.String(),
			PurchaseID:    purchase.ID.String(),
			ProductID:     transaction.productID,
			PurchaseToken: transaction.transactionID,
		})
		if err != nil {
			return nil, s.internalError(ctx, "failed to encode a google play consume event", err, "tenant_id", tenantID.String())
		}
		if err := insertPublicOutboxEvent(ctx, txq, tenantID, outbox.EventTypeGooglePlayPurchaseConsume, payload, fmt.Sprintf("google-play-consume:%s", purchase.ID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue a google play consume event", err, "tenant_id", tenantID.String())
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit a store purchase", err, "tenant_id", tenantID.String())
	}
	s.logger.InfoContext(ctx, "recorded a store purchase",
		"tenant_id", tenantID.String(),
		"purchase_id", purchase.ID,
		"store", transaction.store,
		"is_test", transaction.isTest,
	)
	return s.myPurchase(ctx, s.queriesFor(ctx), tenantID, userID, locale, "", purchase.ID)
}
