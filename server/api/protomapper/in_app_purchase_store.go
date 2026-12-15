package protomapper

import (
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/storepurchase"
)

// InAppPurchaseStoreFromStored maps the store a purchases.store or
// payment_reconciliations.store column names. Empty, on a row no store
// charged, is unspecified, and so is a name this build does not know: the
// deprecated string field beside the enum still carries that name to a client
// that reads it.
func InAppPurchaseStoreFromStored(stored string) publirav1.InAppPurchaseStore {
	switch stored {
	case storepurchase.StoreAppStore:
		return publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE
	case storepurchase.StoreGooglePlay:
		return publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY
	default:
		return publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_UNSPECIFIED
	}
}
