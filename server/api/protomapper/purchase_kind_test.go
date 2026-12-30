package protomapper

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/paymentprovider"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestPurchaseKindRoundTripsEveryKindACheckoutSells(t *testing.T) {
	for _, kind := range namedValues[publiratypesv1.PurchaseKind](publiratypesv1.PurchaseKind_name) {
		if kind == publiratypesv1.PurchaseKind_PURCHASE_KIND_TIP {
			continue
		}
		stored, err := PurchaseKindFromRequest(kind)
		if err != nil {
			t.Errorf("PurchaseKindFromRequest(%s): %v", kind, err)
			continue
		}
		back, err := PurchaseKindFromStored(string(stored))
		if err != nil || back != kind {
			t.Errorf("round trip of %s through %q = (%s, %v)", kind, stored, back, err)
		}
	}
}

// Every kind a list read keeps to is one PurchaseKindFromStored maps, so a
// list never fails on a row its query let through.
func TestStoredPurchaseKindsAreTheKindsItMaps(t *testing.T) {
	kinds := StoredPurchaseKinds()
	if len(kinds) != 3 {
		t.Fatalf("StoredPurchaseKinds() = %v, want purchase, rental, and tip", kinds)
	}
	for _, stored := range kinds {
		if _, err := PurchaseKindFromStored(stored); err != nil {
			t.Fatalf("PurchaseKindFromStored(%q): %v", stored, err)
		}
	}
}

func TestPurchaseKindFromStoredFailsOnAValueItDoesNotKnow(t *testing.T) {
	if _, err := PurchaseKindFromStored("subscription"); !errors.Is(err, ErrUnknownPurchaseKind) {
		t.Fatalf("err = %v, want ErrUnknownPurchaseKind", err)
	}
}

func TestPurchaseKindFromRequestReadsUnspecifiedAsThePermanentCopy(t *testing.T) {
	kind, err := PurchaseKindFromRequest(publiratypesv1.PurchaseKind_PURCHASE_KIND_UNSPECIFIED)
	if err != nil || kind != paymentprovider.KindPurchase {
		t.Fatalf("PurchaseKindFromRequest(unspecified) = (%q, %v), want %q", kind, err, paymentprovider.KindPurchase)
	}
	if _, err := PurchaseKindFromRequest(publiratypesv1.PurchaseKind(99)); !errors.Is(err, ErrUnknownPurchaseKind) {
		t.Fatalf("err = %v, want ErrUnknownPurchaseKind", err)
	}
}

func TestPurchaseKindFromStoredAnswersATip(t *testing.T) {
	kind, err := PurchaseKindFromStored(string(paymentprovider.KindTip))
	if err != nil || kind != publiratypesv1.PurchaseKind_PURCHASE_KIND_TIP {
		t.Fatalf("PurchaseKindFromStored(tip) = (%s, %v), want PURCHASE_KIND_TIP", kind, err)
	}
}

func TestPurchaseKindFromRequestRefusesATip(t *testing.T) {
	if _, err := PurchaseKindFromRequest(publiratypesv1.PurchaseKind_PURCHASE_KIND_TIP); !errors.Is(err, ErrUnknownPurchaseKind) {
		t.Fatalf("err = %v, want ErrUnknownPurchaseKind", err)
	}
}
