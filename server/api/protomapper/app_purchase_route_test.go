package protomapper

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/paymentsettings"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestAppPurchaseRouteRoundTripsEveryRoute(t *testing.T) {
	stored := []string{paymentsettings.RouteExternalCheckout, paymentsettings.RouteStore}
	checkRoundTrips(t, publiratypesv1.AppPurchaseRoute_name, stored, AppPurchaseRouteToStored, AppPurchaseRouteFromStored)
}

func TestAppPurchaseRouteFromStoredFailsOnAValueItDoesNotKnow(t *testing.T) {
	if _, err := AppPurchaseRouteFromStored("coins"); !errors.Is(err, paymentsettings.ErrUnresolvedAppPurchaseRoute) {
		t.Fatalf("err = %v, want ErrUnresolvedAppPurchaseRoute", err)
	}
}

func TestAppPurchaseRouteToStoredRejectsUnspecified(t *testing.T) {
	if _, err := AppPurchaseRouteToStored(publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_UNSPECIFIED); !errors.Is(err, paymentsettings.ErrInvalidAppPurchaseRoute) {
		t.Fatalf("err = %v, want ErrInvalidAppPurchaseRoute", err)
	}
}
