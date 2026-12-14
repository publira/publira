package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/appstore"
	"github.com/publira/publira/server/internal/appstore/appstoretest"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/storepurchase"
	"github.com/publira/publira/server/internal/testutil"
)

// notify posts an App Store Server Notifications V2 body, signed by signer,
// the way web-storefront forwards one.
func (e *storePurchaseEnv) notify(t *testing.T, signer *appstoretest.Signer, notification appstoretest.Notification) error {
	t.Helper()
	body, err := json.Marshal(map[string]string{"signedPayload": signer.Sign(t, notification)})
	if err != nil {
		t.Fatalf("encode notification: %v", err)
	}
	_, err = e.client.ProcessAppStoreNotification(context.Background(), &publirav1.ProcessAppStoreNotificationRequest{
		Tenant:  tenantContext(e.tenant),
		Payload: body,
	})
	return err
}

func (e *storePurchaseEnv) refundNotification(t *testing.T, transaction appstoretest.Transaction) appstoretest.Notification {
	t.Helper()
	transaction.RevocationDate = time.Now().UnixMilli()
	return appstoretest.Notification{
		NotificationType: appstore.NotificationTypeRefund,
		NotificationUUID: uuid.NewString(),
		Version:          "2.0",
		SignedDate:       time.Now().UnixMilli(),
		Data: appstoretest.NotificationData{
			BundleID:              transaction.BundleID,
			Environment:           transaction.Environment,
			SignedTransactionInfo: e.signer.Sign(t, transaction),
		},
	}
}

// withoutIOSApp removes the tenant's iOS app association until t ends.
func (e *storePurchaseEnv) withoutIOSApp(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	var teamID, bundleIdentifier sql.NullString
	if err := e.pg.DB.QueryRowContext(ctx, `
		SELECT ios_team_id, ios_bundle_identifier FROM tenant_config WHERE tenant_id = $1
	`, e.tenant.ID).Scan(&teamID, &bundleIdentifier); err != nil {
		t.Fatalf("read iOS app: %v", err)
	}
	if _, err := e.pg.DB.ExecContext(ctx, `
		UPDATE tenant_config SET ios_team_id = NULL, ios_bundle_identifier = NULL WHERE tenant_id = $1
	`, e.tenant.ID); err != nil {
		t.Fatalf("remove iOS app: %v", err)
	}
	t.Cleanup(func() {
		if _, err := e.pg.DB.ExecContext(ctx, `
			UPDATE tenant_config SET ios_team_id = $2, ios_bundle_identifier = $3 WHERE tenant_id = $1
		`, e.tenant.ID, teamID, bundleIdentifier); err != nil {
			t.Errorf("restore iOS app: %v", err)
		}
	})
}

func (e *storePurchaseEnv) royaltyGross(t *testing.T) int64 {
	t.Helper()
	month := time.Date(time.Now().UTC().Year(), time.Now().UTC().Month(), 1, 0, 0, 0, 0, time.UTC)
	totals, err := dbmodels.New(e.pg.DB).GetRoyaltySalesTotalsForPeriod(context.Background(), dbmodels.GetRoyaltySalesTotalsForPeriodParams{
		TenantID: e.tenant.ID,
		Currency: storeTestCurrency(t, e.pg, e.tenant.ID),
		StartsAt: month,
		EndsAt:   month.AddDate(0, 1, 0),
	})
	if err != nil {
		t.Fatalf("GetRoyaltySalesTotalsForPeriod: %v", err)
	}
	return totals.TotalGross
}

func (e *storePurchaseEnv) listPurchases(t *testing.T) []*publirav1.MyPurchase {
	t.Helper()
	res, err := e.client.ListMyPurchases(testutil.WithBearer(context.Background(), e.token), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(e.tenant),
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	return res.Purchases
}

func TestDBAppStoreRefundClosesTheReadingRightAndLeavesTheRoyaltyStatement(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000100", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction
	if _, err := env.confirmAppStore(t, env.token, transaction); err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if got := env.royaltyGross(t); got != 300 {
		t.Fatalf("royalty gross before the refund = %d, want 300", got)
	}

	notification := env.refundNotification(t, transaction)
	for range 2 {
		if err := env.notify(t, env.signer, notification); err != nil {
			t.Fatalf("ProcessAppStoreNotification: %v", err)
		}
	}

	purchases := env.listPurchases(t)
	if len(purchases) != 1 || purchases[0].IsActive {
		t.Fatalf("purchases = %+v, want the one purchase closed", purchases)
	}
	if got := env.royaltyGross(t); got != 0 {
		t.Fatalf("royalty gross after the refund = %d, want 0", got)
	}
	// Apple tells the reader of its refund itself, so the site mails nothing.
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE event_type = 'purchase_refund_notice'"); got != 0 {
		t.Fatalf("refund notices = %d, want none for a store refund", got)
	}
	// With the purchase refunded, the episode can be bought again.
	if again := env.start(t, env.token); again.IntentId == intent.IntentId {
		t.Fatal("a new start reused the consumed intent")
	}
}

func TestDBAppStoreRefundBeforeTheConfirmationIsAppliedWhenThePurchaseIsRecorded(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000101", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction

	if err := env.notify(t, env.signer, env.refundNotification(t, transaction)); err != nil {
		t.Fatalf("ProcessAppStoreNotification: %v", err)
	}
	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if purchase.IsActive {
		t.Fatal("a purchase refunded before it was confirmed opens the episode")
	}
	if got := env.count(t, "SELECT count(*) FROM unapplied_store_refunds"); got != 0 {
		t.Fatalf("held refunds = %d, want the one applied and released", got)
	}
}

func TestDBGooglePlayRefundBeforeTheConfirmationIsAppliedAndNotConsumed(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	const purchaseToken = "play-token-held.AO-J1Oy"
	env.play.Put(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.Purchased, intent.IntentId)
	if _, err := storepurchase.RecordRefund(context.Background(), dbmodels.New(env.pg.DB), env.tenant.ID, storepurchase.StoreGooglePlay, purchaseToken); err != nil {
		t.Fatalf("hold refund: %v", err)
	}

	purchase, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if purchase.IsActive {
		t.Fatal("a purchase Google Play voided before it was confirmed opens the episode")
	}
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE event_type = 'google_play_purchase_consume'"); got != 0 {
		t.Fatalf("consume events = %d, want none for a voided purchase", got)
	}
}

func TestDBAppStoreNotificationChangesNothingItCannotTrust(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000102", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction
	if _, err := env.confirmAppStore(t, env.token, transaction); err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}

	otherApp := env.refundNotification(t, transaction)
	otherApp.Data.BundleID = "com.example.another"
	untyped := env.refundNotification(t, transaction)
	untyped.NotificationType = ""
	// The outer notification of these two names the tenant's app and verifies,
	// so only the transaction it carries is refused.
	untrustedTransaction := env.refundNotification(t, transaction)
	revoked := transaction
	revoked.RevocationDate = time.Now().UnixMilli()
	untrustedTransaction.Data.SignedTransactionInfo = appstoretest.NewUnmarkedSigner(t).Sign(t, revoked)
	foreign := transaction
	foreign.BundleID = "com.example.another"
	foreignTransaction := env.refundNotification(t, foreign)
	foreignTransaction.Data.BundleID = transaction.BundleID
	for name, refusal := range map[string]struct {
		send func(t *testing.T) error
		want connect.Code
	}{
		"a chain Apple did not issue": {func(t *testing.T) error {
			return env.notify(t, appstoretest.NewUnmarkedSigner(t), env.refundNotification(t, transaction))
		}, connect.CodeUnauthenticated},
		"another app": {func(t *testing.T) error { return env.notify(t, env.signer, otherApp) }, connect.CodeInvalidArgument},
		"a signed notification that names no type": {func(t *testing.T) error { return env.notify(t, env.signer, untyped) }, connect.CodeInvalidArgument},
		"a transaction on a chain Apple did not issue": {func(t *testing.T) error {
			return env.notify(t, env.signer, untrustedTransaction)
		}, connect.CodeUnauthenticated},
		"a transaction of another app": {func(t *testing.T) error {
			return env.notify(t, env.signer, foreignTransaction)
		}, connect.CodeInvalidArgument},
		"a tenant with no iOS app": {func(t *testing.T) error {
			env.withoutIOSApp(t)
			return env.notify(t, env.signer, env.refundNotification(t, transaction))
		}, connect.CodeFailedPrecondition},
	} {
		t.Run(name, func(t *testing.T) {
			if err := refusal.send(t); connect.CodeOf(err) != refusal.want {
				t.Fatalf("ProcessAppStoreNotification code = %v, want %v", connect.CodeOf(err), refusal.want)
			}
		})
	}

	// A notification the purchase flow has no use for is acknowledged.
	consumption := env.refundNotification(t, transaction)
	consumption.NotificationType = "CONSUMPTION_REQUEST"
	if err := env.notify(t, env.signer, consumption); err != nil {
		t.Fatalf("ProcessAppStoreNotification of CONSUMPTION_REQUEST: %v", err)
	}

	if got := env.count(t, "SELECT count(*) FROM purchases WHERE refunded_at IS NOT NULL"); got != 0 {
		t.Fatalf("refunded purchases = %d, want 0", got)
	}
	if got := env.count(t, "SELECT count(*) FROM unapplied_store_refunds"); got != 0 {
		t.Fatalf("held refunds = %d, want 0", got)
	}
}
