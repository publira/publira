package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/appstore"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/storesubscription"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

func (s *apiServer) StartStoreSubscription(
	ctx context.Context,
	req *publirav1.StartStoreSubscriptionRequest,
) (*publirav1.StartStoreSubscriptionResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	planID, err := requestRecordID("plan_id", req.PlanId)
	if err != nil {
		return nil, err
	}
	store := req.Store
	if store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE && store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY {
		return nil, connect.NewError(connect.CodeInvalidArgument, "store is required")
	}
	if err := s.chargeReaderAction(ctx, actionStartSubscriptionCheckout, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.requireStoreSelling(ctx, tenant.ID, store); err != nil {
		return nil, err
	}

	plan, err := s.queriesFor(ctx).GetPublishedSubscriptionPlanByIDForTenant(ctx, dbmodels.GetPublishedSubscriptionPlanByIDForTenantParams{
		TenantID: tenant.ID,
		ID:       planID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, connect.NewError(connect.CodeNotFound, "subscription plan not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get the subscription plan", err, "tenant_id", tenant.ID.String(), "subscription_plan_id", planID.String())
	}
	productID := plan.AppStoreProductID
	if store == publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY {
		productID = plan.GooglePlayProductID
	}
	if !productID.Valid {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "the plan is not sold in this store")
	}
	if err := s.refreshLapsedSubscriptions(ctx, tenant.ID, user.ID, nil); err != nil {
		return nil, err
	}

	// A store start takes the lock a checkout on the site takes, and settles
	// the checkout the reader started there last, so a reader cannot pay for
	// that one and for the store's too.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin the store subscription start transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)
	if err := queries.LockSubscriptionCheckoutsOfUser(ctx, dbmodels.LockSubscriptionCheckoutsOfUserParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock the reader's subscription checkouts", err, "tenant_id", tenant.ID.String())
	}
	reader := uuid.NullUUID{UUID: user.ID, Valid: true}
	holds, err := queries.UserHoldsLiveSubscription(ctx, dbmodels.UserHoldsLiveSubscriptionParams{TenantID: tenant.ID, UserID: reader})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to check the reader's subscriptions", err, "tenant_id", tenant.ID.String())
	}
	if holds {
		return nil, readerHoldsSubscriptionError()
	}
	previous, err := queries.GetSubscriptionCheckoutForUser(ctx, dbmodels.GetSubscriptionCheckoutForUserParams{TenantID: tenant.ID, UserID: user.ID})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the reader's latest subscription checkout", err, "tenant_id", tenant.ID.String())
	}
	if err == nil {
		if err := s.settleSubscriptionCheckoutBeforeStore(ctx, queries, tenant.ID, previous); err != nil {
			return nil, err
		}
	}
	intentID, err := s.newRowID(ctx, "failed to generate a store subscription intent ID", "tenant_id", tenant.ID.String(), "subscription_plan_id", plan.ID.String())
	if err != nil {
		return nil, err
	}
	intent, err := queries.OpenStoreSubscriptionIntent(ctx, dbmodels.OpenStoreSubscriptionIntentParams{
		ID:        intentID,
		TenantID:  tenant.ID,
		UserID:    user.ID,
		PlanID:    plan.ID,
		ProductID: productID.String,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to open a store subscription intent", err, "tenant_id", tenant.ID.String(), "subscription_plan_id", plan.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit the store subscription intent", err, "tenant_id", tenant.ID.String(), "subscription_plan_id", plan.ID.String())
	}
	return noStorePrivateResponse(ctx, &publirav1.StartStoreSubscriptionResponse{
		IntentId:  intent.ID.String(),
		ProductId: intent.ProductID,
	}), nil
}

// settleSubscriptionCheckoutBeforeStore settles the reader's latest checkout on
// the site before a store sells them a subscription: one still open is
// expired rather than reused, and one paid for refuses the start as a second
// checkout would be refused. A tenant whose payment provider can no longer be
// reached has no checkout left that could be paid through it.
func (s *apiServer) settleSubscriptionCheckoutBeforeStore(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	previous dbmodels.GetSubscriptionCheckoutForUserRow,
) error {
	subscriptions, credentials, err := s.loadBillingProvider(ctx, tenantID)
	if connect.CodeOf(err) == connect.CodeFailedPrecondition {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = s.settlePreviousSubscriptionCheckout(ctx, queries, subscriptions, credentials, tenantID, uuid.NullUUID{}, previous)
	return err
}

// storeSubscription is a subscription the store has vouched for, as it
// reports it now.
type storeSubscription struct {
	provider string
	// subscriptionID is the store's ID of the subscription, the same across
	// its renewals.
	subscriptionID string
	productID      string
	// accountToken is the intent the app set on the purchase.
	accountToken string
	isTest       bool
	state        storesubscription.State
	// acknowledge is a Google Play subscription that has been paid for and
	// that nobody has acknowledged yet.
	acknowledge bool
	// replaces is the store ID of the subscription this one replaced, as a
	// Google Play change of plan names it; empty otherwise.
	replaces string
	// pending is a Google Play purchase nobody has paid for yet, or whose
	// payment never went through.
	pending bool
}

// storeSubscriptionReader asks the store for the subscription it knows as
// subscriptionID, which is how the subscriptions a Google Play purchase
// replaced are followed back to the one recorded.
type storeSubscriptionReader func(subscriptionID string) (storeSubscription, error)

func (s *apiServer) ConfirmStoreSubscription(
	ctx context.Context,
	req *publirav1.ConfirmStoreSubscriptionRequest,
) (*publirav1.ConfirmStoreSubscriptionResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	signed := strings.TrimSpace(req.Transaction)
	if signed == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "transaction is required")
	}
	if err := s.chargeReaderAction(ctx, actionConfirmStorePurchase, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	// Which subscription the transaction belongs to is known from what the app
	// sent, so the store is asked about it only under that subscription's lock.
	var (
		provider, subscriptionID string
		verify                   func() (storeSubscription, error)
		predecessor              storeSubscriptionReader
	)
	switch req.Store {
	case publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE:
		// The app's copy is verified before anything else, so another reader's
		// subscription is refused without asking Apple.
		claimed, err := s.stores.appStoreVerifier.VerifyTransaction(signed)
		if err != nil {
			s.logger.WarnContext(ctx, "store transaction does not verify", "tenant_id", tenant.ID.String(), "store", storesubscription.ProviderAppStore, "error", err)
			return nil, connect.NewError(connect.CodeInvalidArgument, "transaction does not verify")
		}
		if claimed.Type != appstore.TypeAutoRenewableSubscription || claimed.OriginalTransactionID == "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, "transaction is not for an auto-renewable subscription")
		}
		provider, subscriptionID = storesubscription.ProviderAppStore, claimed.OriginalTransactionID
		verify = func() (storeSubscription, error) { return s.verifyAppStoreSubscription(ctx, tenant.ID, claimed) }
	case publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY:
		productID := strings.TrimSpace(req.ProductId)
		if productID == "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, "product_id is required for Google Play")
		}
		provider, subscriptionID = storesubscription.ProviderGooglePlay, signed
		verify = func() (storeSubscription, error) {
			return s.verifyGooglePlaySubscription(ctx, tenant.ID, productID, signed)
		}
		predecessor = s.googlePlaySubscriptionReader(ctx, tenant.ID)
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, "store is required")
	}
	if err := s.refuseAnotherReadersStoreSubscription(ctx, tenant.ID, user.ID, provider, subscriptionID); err != nil {
		return nil, err
	}

	row, err := s.recordStoreSubscription(ctx, tenant.ID, uuid.NullUUID{UUID: user.ID, Valid: true}, provider, subscriptionID, verify, predecessor)
	if err != nil {
		return nil, err
	}
	queries := s.queriesFor(ctx)
	mine, err := queries.GetMySubscriptionByID(ctx, dbmodels.GetMySubscriptionByIDParams{TenantID: tenant.ID, UserID: user.ID, ID: row.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read a store subscription", err, "tenant_id", tenant.ID.String(), "subscription_id", row.ID.String())
	}
	recorded, err := s.mySubscription(ctx, queries, tenant.ID, dbmodels.GetMySubscriptionRow(mine))
	if err != nil {
		return nil, err
	}
	return noStorePrivateResponse(ctx, &publirav1.ConfirmStoreSubscriptionResponse{Subscription: recorded}), nil
}

// refuseAnotherReadersStoreSubscription answers permission_denied when the
// store's subscription is recorded for someone other than the caller: the
// store bills whoever subscribed, and a restore moves nothing between
// accounts. recordStoreSubscription asks again under the subscription's lock;
// this is so neither the store nor the lock is taken for a subscription that
// cannot be the caller's.
func (s *apiServer) refuseAnotherReadersStoreSubscription(ctx context.Context, tenantID, userID uuid.UUID, provider, subscriptionID string) error {
	existing, err := s.queriesFor(ctx).GetStoreSubscription(ctx, dbmodels.GetStoreSubscriptionParams{
		TenantID:            tenantID,
		Provider:            provider,
		StoreSubscriptionID: subscriptionID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to look up a store subscription", err, "tenant_id", tenantID.String(), "store", provider)
	}
	if !existing.UserID.Valid || existing.UserID.UUID != userID {
		return connect.NewError(connect.CodePermissionDenied, "subscription belongs to another reader")
	}
	return nil
}

// verifyAppStoreSubscription asks the App Store for the subscription the
// transaction the app sent belongs to, and reads what Apple answers about it
// now, rather than the app's copy, as the subscription: the app's copy may be
// a renewal ago, or of a subscription Apple has since revoked.
func (s *apiServer) verifyAppStoreSubscription(ctx context.Context, tenantID uuid.UUID, claimed appstore.Transaction) (storeSubscription, error) {
	provider := storesubscription.ProviderAppStore
	credentials, err := s.appStores(ctx).LoadAppStoreCredentials(ctx, tenantID)
	if err != nil {
		return storeSubscription{}, s.storeCredentialsError(ctx, tenantID, provider, err)
	}
	if claimed.BundleID != credentials.BundleIdentifier {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "transaction belongs to another app")
	}
	if claimed.Environment != appstore.EnvironmentProduction && claimed.Environment != appstore.EnvironmentSandbox {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "transaction names no App Store environment")
	}
	return s.readAppStoreSubscription(ctx, tenantID, credentials, claimed)
}

// recordedAppStoreSubscription asks the App Store for a subscription already
// recorded, by its original transaction ID, in the environment it was recorded
// from, as verifyAppStoreSubscription does for one the app sent.
func (s *apiServer) recordedAppStoreSubscription(ctx context.Context, tenantID uuid.UUID, originalTransactionID string, isTest bool) (storeSubscription, error) {
	credentials, err := s.appStores(ctx).LoadAppStoreCredentials(ctx, tenantID)
	if err != nil {
		return storeSubscription{}, s.storeCredentialsError(ctx, tenantID, storesubscription.ProviderAppStore, err)
	}
	environment := appstore.EnvironmentProduction
	if isTest {
		environment = appstore.EnvironmentSandbox
	}
	return s.readAppStoreSubscription(ctx, tenantID, credentials, appstore.Transaction{
		TransactionID:         originalTransactionID,
		OriginalTransactionID: originalTransactionID,
		BundleID:              credentials.BundleIdentifier,
		Type:                  appstore.TypeAutoRenewableSubscription,
		Environment:           environment,
	})
}

// readAppStoreSubscription asks the App Store, through credentials, for the
// subscription claimed belongs to, as it stands now.
func (s *apiServer) readAppStoreSubscription(ctx context.Context, tenantID uuid.UUID, credentials paymentsettings.AppStoreCredentials, claimed appstore.Transaction) (storeSubscription, error) {
	provider := storesubscription.ProviderAppStore
	statuses, err := s.stores.appStore.GetAllSubscriptionStatuses(ctx, appstore.Credentials{
		IssuerID:         credentials.IssuerID,
		KeyID:            credentials.KeyID,
		PrivateKey:       credentials.PrivateKey,
		BundleIdentifier: credentials.BundleIdentifier,
	}, claimed.Environment, claimed.TransactionID)
	switch {
	case errors.Is(err, appstore.ErrTransactionNotFound):
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "the App Store knows no such transaction")
	case errors.Is(err, appstore.ErrUnauthorized), errors.Is(err, appstore.ErrInvalidCredentials):
		return storeSubscription{}, s.storeRefusedCredentialsError(ctx, tenantID, provider, err)
	case err != nil:
		return storeSubscription{}, s.storeUnavailableError(ctx, tenantID, provider, err)
	}
	var status *appstore.SubscriptionStatus
	for i := range statuses {
		if statuses[i].OriginalTransactionID == claimed.OriginalTransactionID {
			status = &statuses[i]
			break
		}
	}
	if status == nil {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "the App Store knows no such subscription")
	}
	latest, err := s.stores.appStoreVerifier.VerifyTransaction(status.SignedTransactionInfo)
	if err != nil {
		return storeSubscription{}, s.internalError(ctx, "the App Store answered a transaction that does not verify", err, "tenant_id", tenantID.String())
	}
	renewal, err := s.stores.appStoreVerifier.VerifyRenewalInfo(status.SignedRenewalInfo)
	if err != nil {
		return storeSubscription{}, s.internalError(ctx, "the App Store answered renewal info that does not verify", err, "tenant_id", tenantID.String())
	}
	if latest.OriginalTransactionID != claimed.OriginalTransactionID || renewal.OriginalTransactionID != claimed.OriginalTransactionID || latest.BundleID != credentials.BundleIdentifier {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "transaction belongs to another app")
	}
	if latest.Type != appstore.TypeAutoRenewableSubscription {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "transaction is not for an auto-renewable subscription")
	}
	state, err := storesubscription.FromAppStore(status.Status, latest, renewal)
	if err != nil {
		return storeSubscription{}, s.internalError(ctx, "the App Store reports a subscription this build cannot read", err, "tenant_id", tenantID.String())
	}
	// A renewal carries the account token of the purchase that started the
	// subscription; the app's copy is read only when Apple's leaves it out.
	accountToken := latest.AppAccountToken
	if accountToken == "" {
		accountToken = claimed.AppAccountToken
	}
	return storeSubscription{
		provider:       provider,
		subscriptionID: latest.OriginalTransactionID,
		productID:      latest.ProductID,
		accountToken:   accountToken,
		isTest:         latest.Environment == appstore.EnvironmentSandbox,
		state:          state,
	}, nil
}

// verifyGooglePlaySubscription asks Google Play for the subscription a token
// names. The token is looked up in the tenant's own app, so a subscription
// bought in another app is one Google Play does not find. An empty productID,
// which is all a notification knows, reads the product the subscription bills.
func (s *apiServer) verifyGooglePlaySubscription(ctx context.Context, tenantID uuid.UUID, productID, token string) (storeSubscription, error) {
	provider := storesubscription.ProviderGooglePlay
	credentials, err := s.appStores(ctx).LoadGooglePlayCredentials(ctx, tenantID)
	if err != nil {
		return storeSubscription{}, s.storeCredentialsError(ctx, tenantID, provider, err)
	}
	purchase, err := s.stores.googlePlay.GetSubscriptionPurchase(ctx, []byte(credentials.ServiceAccountKey), credentials.PackageName, token)
	switch {
	case errors.Is(err, googleplay.ErrPurchaseNotFound):
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "no such subscription is known to Google Play")
	case errors.Is(err, googleplay.ErrUnauthorized), errors.Is(err, googleplay.ErrInvalidCredentials):
		return storeSubscription{}, s.storeRefusedCredentialsError(ctx, tenantID, provider, err)
	case err != nil:
		return storeSubscription{}, s.storeUnavailableError(ctx, tenantID, provider, err)
	}
	if productID == "" && len(purchase.LineItems) > 0 {
		productID = purchase.LineItems[0].ProductID
	}
	item, ok := purchase.LineItem(productID)
	if !ok {
		return storeSubscription{}, connect.NewError(connect.CodeInvalidArgument, "the subscription does not bill that product")
	}
	state, err := storesubscription.FromGooglePlay(purchase, item)
	if err != nil {
		return storeSubscription{}, s.internalError(ctx, "Google Play reports a subscription this build cannot read", err, "tenant_id", tenantID.String())
	}
	// Google Play takes no acknowledgement of a purchase that is still
	// pending; the app confirms again once it is paid.
	paid := purchase.SubscriptionState != googleplay.SubscriptionStatePending && purchase.SubscriptionState != googleplay.SubscriptionStatePendingPurchaseCanceled
	return storeSubscription{
		provider:       provider,
		subscriptionID: token,
		productID:      productID,
		accountToken:   purchase.ExternalAccountIdentifiers.ObfuscatedExternalAccountID,
		isTest:         purchase.IsTest(),
		state:          state,
		acknowledge:    paid && purchase.AcknowledgementState != googleplay.AcknowledgementStateAcknowledged,
		replaces:       purchase.LinkedPurchaseToken,
		pending:        !paid,
	}, nil
}

// googlePlaySubscriptionReader reads a Google Play subscription by its token
// alone, for the product it bills.
func (s *apiServer) googlePlaySubscriptionReader(ctx context.Context, tenantID uuid.UUID) storeSubscriptionReader {
	return func(token string) (storeSubscription, error) {
		return s.verifyGooglePlaySubscription(ctx, tenantID, "", token)
	}
}

// errStoreSubscriptionUnclaimed reports a subscription a store notified about
// that no reader can be found for: it is not recorded, the app has not
// confirmed it, and it carries no open intent of a plan the tenant sells.
// Nothing a retry of the notification brings changes that, so it is logged
// and acknowledged.
var errStoreSubscriptionUnclaimed = errors.New("the store subscription is not claimed by any reader")

// recordStoreSubscription asks the store for the subscription provider knows
// as subscriptionID through verify, writes it as the store reports it now, on
// the plan its product is sold as, and answers the row it wrote.
//
// caller is the reader confirming the subscription from the app, and is NULL
// for a store's notification. The first record of a subscription consumes the
// intent its account token names, which has to be the caller's when there is
// one; a later one, as an app restoring its purchases or a notification of a
// renewal sends, updates the subscription already recorded, which has to be
// the caller's too, and keeps the reader it was recorded for.
//
// A Google Play subscription that replaced one already recorded, as a change
// of plan does, takes that one's place rather than looking for an intent,
// however many replacements lie between the two: predecessor, nil for a store
// that names no replacement, reads each of them. A replacement still pending
// replaces nothing yet, so the newest paid replacement between it and the
// recorded subscription takes that place instead, or, when there is none, the
// recorded subscription is read and written as it stands.
//
// The read from the store, the read of the recorded row, and the write all
// happen under the subscription's lock, as recordSubscription does for a
// Stripe one: of two confirmations or notifications that overlap, the one that
// writes last is also the one that asked the store last, so a state the store
// has moved past is never written over the newer one, and the subscription is
// never recorded twice.
func (s *apiServer) recordStoreSubscription(
	ctx context.Context,
	tenantID uuid.UUID,
	caller uuid.NullUUID,
	provider, subscriptionID string,
	verify func() (storeSubscription, error),
	predecessor storeSubscriptionReader,
) (dbmodels.RecordStoreSubscriptionRow, error) {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to begin store subscription transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	if err := txq.LockStoreSubscription(ctx, dbmodels.LockStoreSubscriptionParams{
		TenantID:            tenantID,
		Provider:            provider,
		StoreSubscriptionID: subscriptionID,
	}); err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to lock a store subscription", err, "tenant_id", tenantID.String())
	}
	subscription, err := verify()
	if err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, err
	}
	existing, recorded, err := s.lookUpStoreSubscription(ctx, txq, tenantID, subscription.provider, subscription.subscriptionID)
	if err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, err
	}
	replaced := false
	if !recorded && subscription.replaces != "" && predecessor != nil {
		row, token, paid, found, err := s.findReplacedStoreSubscription(ctx, txq, tenantID, subscription.provider, subscription.replaces, predecessor)
		if err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, err
		}
		switch {
		case found && subscription.pending && paid != nil:
			subscription = *paid
			existing, recorded, replaced = row, true, true
		case found && subscription.pending:
			if subscription, err = predecessor(token); err != nil {
				return dbmodels.RecordStoreSubscriptionRow{}, err
			}
			existing, recorded = row, true
		case found:
			existing, recorded, replaced = row, true, true
		}
	}
	if recorded && caller.Valid && existing.UserID != caller {
		return dbmodels.RecordStoreSubscriptionRow{}, connect.NewError(connect.CodePermissionDenied, "subscription belongs to another reader")
	}

	// A subscription already recorded stays on its plan when staff have since
	// taken its product off every plan; a new one has no plan to be recorded
	// on.
	planID, err := txq.GetSubscriptionPlanForStoreProductForTenant(ctx, dbmodels.GetSubscriptionPlanForStoreProductForTenantParams{
		TenantID:  tenantID,
		Provider:  subscription.provider,
		ProductID: subscription.productID,
	})
	switch {
	case errors.Is(err, sql.ErrNoRows) && recorded:
		planID = existing.PlanID
		s.logger.WarnContext(ctx, "a store subscription bills a product no plan names; it stays on its plan",
			"tenant_id", tenantID.String(), "subscription_id", existing.ID, "store", subscription.provider, "product_id", subscription.productID)
	case errors.Is(err, sql.ErrNoRows) && !caller.Valid:
		return dbmodels.RecordStoreSubscriptionRow{}, errStoreSubscriptionUnclaimed
	case errors.Is(err, sql.ErrNoRows):
		return dbmodels.RecordStoreSubscriptionRow{}, connect.NewError(connect.CodeInvalidArgument, "the store product is not sold as any plan of the tenant")
	case err != nil:
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to find the plan of a store product", err, "tenant_id", tenantID.String(), "store", subscription.provider)
	}

	owner := caller
	if recorded {
		owner = existing.UserID
	}
	var intentID uuid.UUID
	if !recorded {
		if intentID, owner, err = s.storeSubscriptionIntentOwner(ctx, txq, tenantID, caller, subscription); err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, err
		}
	}
	// Taken before the intent is: a deletion of the account holds this lock
	// when the deletion of the reader reaches the intent, so the other order
	// deadlocks the two. A subscription whose reader deleted their account
	// has nobody's to take.
	if owner.Valid {
		if err := txq.LockSubscriptionsOfUser(ctx, dbmodels.LockSubscriptionsOfUserParams{TenantID: tenantID, UserID: owner.UUID}); err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to lock the reader's subscriptions", err, "tenant_id", tenantID.String())
		}
	}
	if !recorded {
		if err := s.lockStoreSubscriptionIntent(ctx, txq, tenantID, intentID, owner.UUID, subscription); err != nil {
			switch connect.CodeOf(err) {
			case connect.CodeInvalidArgument, connect.CodePermissionDenied, connect.CodeFailedPrecondition:
				if !caller.Valid {
					return dbmodels.RecordStoreSubscriptionRow{}, errStoreSubscriptionUnclaimed
				}
			}
			return dbmodels.RecordStoreSubscriptionRow{}, err
		}
	}
	if replaced {
		if err := txq.MoveStoreSubscriptionToToken(ctx, dbmodels.MoveStoreSubscriptionToTokenParams{
			TenantID:            tenantID,
			ID:                  existing.ID,
			StoreSubscriptionID: subscription.subscriptionID,
		}); err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to move a store subscription to the one that replaced it", err, "tenant_id", tenantID.String(), "subscription_id", existing.ID.String())
		}
	}
	var currentPeriodEnd sql.NullTime
	if !subscription.state.CurrentPeriodEnd.IsZero() {
		currentPeriodEnd = sql.NullTime{Time: subscription.state.CurrentPeriodEnd, Valid: true}
	}
	var endedAt sql.NullTime
	if !subscription.state.EndedAt.IsZero() {
		endedAt = sql.NullTime{Time: subscription.state.EndedAt, Valid: true}
	}
	newSubscriptionID, err := s.newRowID(ctx, "failed to generate a store subscription ID", "tenant_id", tenantID.String(), "store", subscription.provider)
	if err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, err
	}
	row, err := txq.RecordStoreSubscription(ctx, dbmodels.RecordStoreSubscriptionParams{
		ID:                  newSubscriptionID,
		TenantID:            tenantID,
		UserID:              owner.UUID,
		PlanID:              planID,
		Provider:            subscription.provider,
		StoreSubscriptionID: subscription.subscriptionID,
		StoreProductID:      subscription.productID,
		IsTest:              subscription.isTest,
		Status:              string(subscription.state.Status),
		CurrentPeriodEnd:    currentPeriodEnd,
		CancelAtPeriodEnd:   subscription.state.CancelAtPeriodEnd,
		EndedAt:             endedAt,
	})
	if err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to record a store subscription", err, "tenant_id", tenantID.String(), "store", subscription.provider)
	}
	// The subscription a change of plan replaced was billed as this one is, so
	// moving it on is no start.
	wasBilled := recorded && paymentprovider.SubscriptionStatus(existing.Status).Billed()
	if err := tenantwebhooks.QueueSubscriptionChange(ctx, txq, tenantID, row.ID, wasBilled, paymentprovider.SubscriptionStatus(row.Status).Billed()); err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalError(ctx, "failed to queue the webhook events of a store subscription", err, "tenant_id", tenantID.String(), "subscription_id", row.ID.String())
	}
	if !recorded {
		if err := txq.ConsumeStoreSubscriptionIntent(ctx, dbmodels.ConsumeStoreSubscriptionIntentParams{TenantID: tenantID, ID: intentID}); err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to consume a store subscription intent", err, "tenant_id", tenantID.String())
		}
	}
	if subscription.acknowledge {
		if err := outbox.QueueGooglePlaySubscriptionAcknowledgement(ctx, txq, tenantID, row.ID, subscription.productID, subscription.subscriptionID); err != nil {
			return dbmodels.RecordStoreSubscriptionRow{}, s.internalError(ctx, "failed to queue a google play subscription acknowledgement", err, "tenant_id", tenantID.String())
		}
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.RecordStoreSubscriptionRow{}, s.internalDBError(ctx, "failed to commit a store subscription", err, "tenant_id", tenantID.String())
	}
	s.logger.InfoContext(ctx, "recorded a store subscription",
		"tenant_id", tenantID.String(),
		"subscription_id", row.ID,
		"subscription_plan_id", row.PlanID,
		"store", subscription.provider,
		"status", row.Status,
		"is_test", subscription.isTest,
		"replaced", replaced,
	)
	return row, nil
}

// maxStoreSubscriptionReplacements bounds how many replacements are followed
// back from a subscription, so tokens that name one another in a loop end the
// search rather than holding the transaction.
const maxStoreSubscriptionReplacements = 8

// findReplacedStoreSubscription follows a subscription's replacements back,
// from the one it names, to the one recorded, and answers that row and its
// store ID, with the newest paid replacement it passed on the way, if any. A
// replacement whose notification arrives before the one it replaced has been
// recorded under its own token still finds the subscription they both
// continue. Each token is locked before it is looked up, newest first, the
// order every caller takes them in.
func (s *apiServer) findReplacedStoreSubscription(
	ctx context.Context,
	txq *dbmodels.Queries,
	tenantID uuid.UUID,
	provider, replaces string,
	predecessor storeSubscriptionReader,
) (dbmodels.GetStoreSubscriptionRow, string, *storeSubscription, bool, error) {
	var paid *storeSubscription
	token := replaces
	for range maxStoreSubscriptionReplacements {
		if err := txq.LockStoreSubscription(ctx, dbmodels.LockStoreSubscriptionParams{
			TenantID:            tenantID,
			Provider:            provider,
			StoreSubscriptionID: token,
		}); err != nil {
			return dbmodels.GetStoreSubscriptionRow{}, "", nil, false, s.internalDBError(ctx, "failed to lock a store subscription", err, "tenant_id", tenantID.String())
		}
		row, found, err := s.lookUpStoreSubscription(ctx, txq, tenantID, provider, token)
		if err != nil || found {
			return row, token, paid, found, err
		}
		earlier, err := predecessor(token)
		if connect.CodeOf(err) == connect.CodeInvalidArgument {
			return dbmodels.GetStoreSubscriptionRow{}, "", nil, false, nil
		}
		if err != nil {
			return dbmodels.GetStoreSubscriptionRow{}, "", nil, false, err
		}
		if paid == nil && !earlier.pending {
			paid = &earlier
		}
		if earlier.replaces == "" {
			return dbmodels.GetStoreSubscriptionRow{}, "", nil, false, nil
		}
		token = earlier.replaces
	}
	return dbmodels.GetStoreSubscriptionRow{}, "", nil, false, nil
}

func (s *apiServer) lookUpStoreSubscription(ctx context.Context, txq *dbmodels.Queries, tenantID uuid.UUID, provider, subscriptionID string) (dbmodels.GetStoreSubscriptionRow, bool, error) {
	existing, err := txq.GetStoreSubscription(ctx, dbmodels.GetStoreSubscriptionParams{
		TenantID:            tenantID,
		Provider:            provider,
		StoreSubscriptionID: subscriptionID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.GetStoreSubscriptionRow{}, false, nil
	}
	if err != nil {
		return dbmodels.GetStoreSubscriptionRow{}, false, s.internalDBError(ctx, "failed to look up a store subscription", err, "tenant_id", tenantID.String(), "store", provider)
	}
	return existing, true, nil
}

// storeSubscriptionIntentOwner answers the intent a subscription not recorded
// yet names and whom it was opened by: the caller, when there is one, and
// otherwise the reader the intent names. A notification of a subscription
// that names no intent is errStoreSubscriptionUnclaimed.
func (s *apiServer) storeSubscriptionIntentOwner(ctx context.Context, txq *dbmodels.Queries, tenantID uuid.UUID, caller uuid.NullUUID, subscription storeSubscription) (uuid.UUID, uuid.NullUUID, error) {
	intentID, err := uuid.Parse(subscription.accountToken)
	if err != nil && !caller.Valid {
		return uuid.Nil, uuid.NullUUID{}, errStoreSubscriptionUnclaimed
	}
	if err != nil {
		return uuid.Nil, uuid.NullUUID{}, connect.NewError(connect.CodeInvalidArgument, "transaction names no subscription intent")
	}
	if caller.Valid {
		return intentID, caller, nil
	}
	owner, err := txq.GetStoreSubscriptionIntentOwner(ctx, dbmodels.GetStoreSubscriptionIntentOwnerParams{TenantID: tenantID, ID: intentID})
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.Nil, uuid.NullUUID{}, errStoreSubscriptionUnclaimed
	}
	if err != nil {
		return uuid.Nil, uuid.NullUUID{}, s.internalDBError(ctx, "failed to read a store subscription intent", err, "tenant_id", tenantID.String())
	}
	return intentID, uuid.NullUUID{UUID: owner, Valid: true}, nil
}

// lockStoreSubscriptionIntent takes the intent a subscription not recorded yet
// names, which has to be the reader's, still open, and for the product the
// store bills.
func (s *apiServer) lockStoreSubscriptionIntent(ctx context.Context, txq *dbmodels.Queries, tenantID, intentID, userID uuid.UUID, subscription storeSubscription) error {
	intent, err := txq.LockStoreSubscriptionIntent(ctx, dbmodels.LockStoreSubscriptionIntentParams{TenantID: tenantID, ID: intentID})
	if errors.Is(err, sql.ErrNoRows) {
		return connect.NewError(connect.CodeInvalidArgument, "transaction names no subscription intent")
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to lock a store subscription intent", err, "tenant_id", tenantID.String())
	}
	if intent.UserID != userID {
		return connect.NewError(connect.CodePermissionDenied, "subscription intent belongs to another reader")
	}
	if intent.ConsumedAt.Valid {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("subscription intent has already been used"), rpcerrors.ReasonStoreSubscriptionIntentConsumed)
	}
	if intent.ProductID != subscription.productID {
		return connect.NewError(connect.CodeInvalidArgument, "the store bills another product than the intent")
	}
	return nil
}
