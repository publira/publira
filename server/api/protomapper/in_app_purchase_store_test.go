package protomapper

import (
	"testing"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/storepurchase"
)

func TestInAppPurchaseStoreFromStored(t *testing.T) {
	for stored, want := range map[string]publirav1.InAppPurchaseStore{
		storepurchase.StoreAppStore:   publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
		storepurchase.StoreGooglePlay: publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
		"":                            publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_UNSPECIFIED,
		"another_store":               publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_UNSPECIFIED,
	} {
		if got := InAppPurchaseStoreFromStored(stored); got != want {
			t.Errorf("InAppPurchaseStoreFromStored(%q) = %s, want %s", stored, got, want)
		}
	}
}
