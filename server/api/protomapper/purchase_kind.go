package protomapper

import (
	"errors"
	"fmt"

	"github.com/publira/publira/server/internal/paymentprovider"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// ErrUnknownPurchaseKind reports a purchases.kind value this build does not
// know, or a requested kind it does not.
var ErrUnknownPurchaseKind = errors.New("unknown purchase kind")

// storedPurchaseKinds are the purchases.kind values PurchaseKindFromStored
// maps.
var storedPurchaseKinds = []paymentprovider.Kind{paymentprovider.KindPurchase, paymentprovider.KindRental, paymentprovider.KindTip}

// StoredPurchaseKinds answers the purchases.kind values this build maps, for a
// list read to keep to in its query. A kind a later release adds is then left
// out of the list rather than failing it while both releases serve, and since
// the query leaves it out, a page is still filled with the rows after it.
func StoredPurchaseKinds() []string {
	kinds := make([]string, 0, len(storedPurchaseKinds))
	for _, kind := range storedPurchaseKinds {
		kinds = append(kinds, string(kind))
	}
	return kinds
}

// PurchaseKindFromStored maps purchases.kind. A value naming neither sale nor
// a tip is reported rather than answered as the permanent copy, which would
// show a reader a rental as theirs for good, and which is what every client
// reads an unspecified kind as.
func PurchaseKindFromStored(stored string) (publirattypesv1.PurchaseKind, error) {
	switch paymentprovider.Kind(stored) {
	case paymentprovider.KindPurchase:
		return publirattypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE, nil
	case paymentprovider.KindRental:
		return publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL, nil
	case paymentprovider.KindTip:
		return publirattypesv1.PurchaseKind_PURCHASE_KIND_TIP, nil
	default:
		return publirattypesv1.PurchaseKind_PURCHASE_KIND_UNSPECIFIED, fmt.Errorf("%w: %q", ErrUnknownPurchaseKind, stored)
	}
}

// PurchaseKindFromRequest maps the kind a checkout of an episode asks for.
// Unspecified is the permanent copy, which every client that predates the
// field buys. A tip is not one of them: it is started by an RPC of its own, so
// it is refused here as a kind this build does not sell.
func PurchaseKindFromRequest(kind publirattypesv1.PurchaseKind) (paymentprovider.Kind, error) {
	switch kind {
	case publirattypesv1.PurchaseKind_PURCHASE_KIND_UNSPECIFIED, publirattypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE:
		return paymentprovider.KindPurchase, nil
	case publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL:
		return paymentprovider.KindRental, nil
	default:
		return "", fmt.Errorf("%w: %d", ErrUnknownPurchaseKind, kind)
	}
}
