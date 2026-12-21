package publicapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/lib/pq"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestPurchaseListReturnsOnlySessionUsersPurchases(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	purchaseID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().AddRow(
			purchaseID,
			"purchase",
			int32(500),
			"USD",
			now.Add(time.Hour),
			nil,
			nil,
			nil,
			now,
			nil,
			nil,
			int32(0),
			uuid.Must(uuid.NewV7()),
			"EPISODE001",
			"Episode title",
			"ja",
			int32(3),
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			int32(0),
			nil,
			nil,
			nil,
			nil,
			uuid.Must(uuid.NewV7()),
			"SERIES001",
			"Series title",
			"ja",
			int32(500),
			"",
			nil,
			nil,
			nil,
			false,
		))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 1 {
		t.Fatalf("purchase count = %d, want 1", len(response.Purchases))
	}
	purchase := response.Purchases[0]
	if !purchase.IsActive {
		t.Fatal("is_active = false, want true")
	}
	if purchase.Episode.GetPublicId() != "EPISODE001" || purchase.Series.GetPublicId() != "SERIES001" {
		t.Fatalf("purchase item = %+v, want episode and series public IDs", purchase)
	}
	if purchase.PriceAtPurchase != 500 || purchase.Currency != "USD" {
		t.Fatalf("price_at_purchase = %d %s, want 500 USD", purchase.PriceAtPurchase, purchase.Currency)
	}
	if purchase.RefundedAmount != 0 || purchase.RefundedAt != "" {
		t.Fatalf("refund = %d at %q, want none", purchase.RefundedAmount, purchase.RefundedAt)
	}
	assertPublicExpectations(t, mock)
}

// A purchase made at a rate carries the rate and the tax its price includes,
// and one made without a rate carries neither. A store purchase says which
// store charged it.
func TestPurchaseListReportsTheTaxOfAPurchase(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	row := func(id uuid.UUID, purchasedAt time.Time, rate, tax, store any) []driver.Value {
		return []driver.Value{
			id, "purchase", int32(1100), "JPY", nil, nil, nil, nil, purchasedAt,
			rate, tax, int32(0),
			uuid.Must(uuid.NewV7()), "EPISODE001", "Episode title", "ja", int32(3),
			nil, nil, nil, nil, nil, nil, int32(0), nil, nil, nil, nil,
			uuid.Must(uuid.NewV7()), "SERIES001", "Series title", "ja",
			int32(1000), "", store, nil, nil, false,
		}
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().
			AddRow(row(uuid.Must(uuid.NewV7()), now, int32(1000), int32(100), nil)...).
			AddRow(row(uuid.Must(uuid.NewV7()), now.Add(-time.Hour), nil, nil, nil)...).
			AddRow(row(uuid.Must(uuid.NewV7()), now.Add(-2*time.Hour), int32(1000), int32(100), "app_store")...))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 3 {
		t.Fatalf("purchase count = %d, want 3", len(response.Purchases))
	}
	if got := response.Purchases[0]; got.GetTaxRateBps() != 1000 || got.GetTaxAmount() != 100 || got.TaxAmount == nil {
		t.Fatalf("purchase made at 10%% has tax %v at %v, want 100 at 1000", got.TaxAmount, got.TaxRateBps)
	}
	if got := response.Purchases[1]; got.TaxRateBps != nil || got.TaxAmount != nil {
		t.Fatalf("purchase made without a rate has tax %v at %v, want none", got.TaxAmount, got.TaxRateBps)
	}
	// The store charged the reader and issued their receipt, so a client names
	// the store rather than the tenant on it.
	if got := response.Purchases[0].InAppPurchaseStore; got != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_UNSPECIFIED {
		t.Fatalf("store of a purchase the tenant charged = %s, want unspecified", got)
	}
	if got := response.Purchases[2]; got.InAppPurchaseStore != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE || got.GetTaxAmount() != 100 {
		t.Fatalf("store purchase = %s with tax %v, want the App Store with 100", got.InAppPurchaseStore, got.TaxAmount)
	}
	// The app of the release before reads the store by its name.
	if got := response.Purchases[2].Store; got != "app_store" { //nolint:staticcheck // the deprecated field is what this checks is still sent
		t.Fatalf("store purchase's store name = %q, want app_store", got)
	}
	assertPublicExpectations(t, mock)
}

// A refunded purchase opens nothing, so the library must not offer it as one
// the reader can still open, and says when the money went back.
func TestPurchaseListReportsAFullyRefundedPurchase(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	purchaseID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().AddRow(
			purchaseID,
			"purchase",
			int32(500),
			"JPY",
			nil,
			now.Add(-time.Hour),
			int32(500),
			now.Add(-time.Hour),
			now.Add(-2*time.Hour),
			nil,
			nil,
			int32(0),
			uuid.Must(uuid.NewV7()),
			"EPISODE001",
			"Episode title",
			"ja",
			int32(3),
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			int32(0),
			nil,
			nil,
			nil,
			nil,
			uuid.Must(uuid.NewV7()),
			"SERIES001",
			"Series title",
			"ja",
			int32(500),
			"",
			nil,
			"refund",
			nil,
			false,
		))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 1 {
		t.Fatalf("purchase count = %d, want 1", len(response.Purchases))
	}
	purchase := response.Purchases[0]
	if purchase.IsActive {
		t.Fatal("is_active = true for a refunded purchase, want false")
	}
	if want := now.Add(-time.Hour).Format(time.RFC3339); purchase.RefundedAmount != 500 || purchase.RefundedAt != want {
		t.Fatalf("refund = %d at %q, want 500 at %q", purchase.RefundedAmount, purchase.RefundedAt, want)
	}
	if want := now.Add(-time.Hour).Format(time.RFC3339); purchase.RevokedAt != want {
		t.Fatalf("revoked_at = %q, want %q", purchase.RevokedAt, want)
	}
	if purchase.RefundRequestedAmount != 0 {
		t.Fatalf("refund_requested_amount = %d for a refund the provider reported, want 0", purchase.RefundRequestedAmount)
	}
	assertPublicExpectations(t, mock)
}

// A dispute revokes the purchase with nothing refunded, so the reader learns it
// was revoked rather than that its reading period ran out.
func TestPurchaseListReportsAPurchaseRevokedWithoutARefund(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().AddRow(
			uuid.Must(uuid.NewV7()),
			"purchase",
			int32(500),
			"USD",
			nil,
			now.Add(-time.Hour),
			nil,
			nil,
			now.Add(-2*time.Hour),
			nil,
			nil,
			int32(0),
			uuid.Must(uuid.NewV7()),
			"EPISODE001",
			"Episode title",
			"ja",
			int32(3),
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			int32(0),
			nil,
			nil,
			nil,
			nil,
			uuid.Must(uuid.NewV7()),
			"SERIES001",
			"Series title",
			"ja",
			int32(500),
			"",
			nil,
			"dispute",
			nil,
			true,
		))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 1 {
		t.Fatalf("purchase count = %d, want 1", len(response.Purchases))
	}
	purchase := response.Purchases[0]
	if purchase.IsActive {
		t.Fatal("is_active = true for a revoked purchase, want false")
	}
	if want := now.Add(-time.Hour).Format(time.RFC3339); purchase.RevokedAt != want || purchase.RefundedAt != "" {
		t.Fatalf("revoked_at = %q, refunded_at = %q, want %q and none", purchase.RevokedAt, purchase.RefundedAt, want)
	}
	if purchase.RefundRequestedAmount != 0 {
		t.Fatalf("refund_requested_amount = %d for a disputed purchase, want 0", purchase.RefundRequestedAmount)
	}
	assertPublicExpectations(t, mock)
}

// A partial refund leaves the purchase open, so it reports the amount and no
// refunded_at.
func TestPurchaseListReportsAPartlyRefundedPurchase(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().AddRow(
			uuid.Must(uuid.NewV7()),
			"purchase",
			int32(500),
			"USD",
			nil,
			nil,
			int32(200),
			nil,
			now.Add(-2*time.Hour),
			nil,
			nil,
			int32(0),
			uuid.Must(uuid.NewV7()),
			"EPISODE001",
			"Episode title",
			"ja",
			int32(3),
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			int32(0),
			nil,
			nil,
			nil,
			nil,
			uuid.Must(uuid.NewV7()),
			"SERIES001",
			"Series title",
			"ja",
			int32(500),
			"",
			nil,
			nil,
			nil,
			false,
		))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 1 {
		t.Fatalf("purchase count = %d, want 1", len(response.Purchases))
	}
	purchase := response.Purchases[0]
	if !purchase.IsActive {
		t.Fatal("is_active = false for a partly refunded purchase, want true")
	}
	if purchase.RefundedAmount != 200 || purchase.RefundedAt != "" {
		t.Fatalf("refund = %d at %q, want 200 and no refunded_at", purchase.RefundedAmount, purchase.RefundedAt)
	}
	if purchase.RevokedAt != "" {
		t.Fatalf("revoked_at = %q, want none", purchase.RevokedAt)
	}
	assertPublicExpectations(t, mock)
}

// A refund staff asked for waits for the provider to report it, and the reader
// is told so apart from the access it ended and from what the provider has
// refunded: a refund of the whole payment revokes the purchase at once and
// waits for what the provider has not refunded yet, a refund in part leaves it
// open and waits for its own amount, and once the provider reports the refund
// in full, or a dispute is reported on the payment, nothing waits any more.
func TestPurchaseListReportsARefundStaffAskedFor(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	row := func(purchasedAt time.Time, revokedAt, refundedAmount, refundedAt, reason, requested any, disputed bool) []driver.Value {
		return []driver.Value{
			uuid.Must(uuid.NewV7()), "purchase", int32(500), "USD", nil, revokedAt, refundedAmount, refundedAt, purchasedAt,
			nil, nil, int32(0),
			uuid.Must(uuid.NewV7()), "EPISODE001", "Episode title", "ja", int32(3),
			nil, nil, nil, nil, nil, nil, int32(0), nil, nil, nil, nil,
			uuid.Must(uuid.NewV7()), "SERIES001", "Series title", "ja",
			int32(500), "", nil, reason, requested, disputed,
		}
	}
	revokedAt := now.Add(-time.Hour)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs("ja", tenantID, userID, purchaseKindsArg(), "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(purchaseRows().
			// Staff asked for the whole payment back; the provider has reported nothing yet.
			AddRow(row(now, revokedAt, nil, nil, "staff", nil, false)...).
			// Staff asked for what an earlier refund in part left.
			AddRow(row(now.Add(-time.Hour), revokedAt, int32(200), nil, "staff", nil, false)...).
			// The provider has reported staff's refund in full.
			AddRow(row(now.Add(-2*time.Hour), revokedAt, int32(500), revokedAt, "staff", nil, false)...).
			// Staff asked for 150 back of a purchase that stays open.
			AddRow(row(now.Add(-3*time.Hour), nil, int32(100), nil, nil, int32(150), false)...).
			// A dispute was reported after staff asked, and keeps staff's
			// revocation whether or not the refund goes through.
			AddRow(row(now.Add(-4*time.Hour), revokedAt, nil, nil, "staff", nil, true)...))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(response.Purchases) != 5 {
		t.Fatalf("purchase count = %d, want 5", len(response.Purchases))
	}
	wantRevokedAt := revokedAt.Format(time.RFC3339)
	for i, want := range []struct {
		requested, refunded int32
		refundedAt          string
		revokedAt           string
		active              bool
	}{
		{requested: 500, revokedAt: wantRevokedAt},
		{requested: 300, refunded: 200, revokedAt: wantRevokedAt},
		{refunded: 500, refundedAt: wantRevokedAt, revokedAt: wantRevokedAt},
		{requested: 150, refunded: 100, active: true},
		{revokedAt: wantRevokedAt},
	} {
		got := response.Purchases[i]
		if got.RefundRequestedAmount != want.requested || got.RefundedAmount != want.refunded || got.RefundedAt != want.refundedAt {
			t.Errorf("purchase %d: refund requested %d, refunded %d at %q, want %d, %d at %q", i, got.RefundRequestedAmount, got.RefundedAmount, got.RefundedAt, want.requested, want.refunded, want.refundedAt)
		}
		if got.RevokedAt != want.revokedAt || got.IsActive != want.active {
			t.Errorf("purchase %d: revoked_at %q, is_active %t, want %q and %t", i, got.RevokedAt, got.IsActive, want.revokedAt, want.active)
		}
	}
	assertPublicExpectations(t, mock)
}

func TestPurchaseListForwardPageReturnsNeighborTokens(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	cursorID := uuid.Must(uuid.NewV7())
	firstID := uuid.Must(uuid.NewV7())
	secondID := uuid.Must(uuid.NewV7())
	extraID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	cursorAt := now.Add(-time.Minute)
	firstAt := cursorAt.Add(-time.Minute)
	secondAt := firstAt.Add(-time.Minute)

	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesDesc)).
		WithArgs(
			"ja",
			tenantID,
			userID,
			purchaseKindsArg(),
			"web",
			sql.NullTime{Time: cursorAt, Valid: true},
			false,
			uuid.NullUUID{UUID: cursorID, Valid: true},
			int32(3),
		).
		WillReturnRows(addPurchaseRow(addPurchaseRow(addPurchaseRow(purchaseRows(), firstID, firstAt), secondID, secondAt), extraID, secondAt.Add(-time.Minute)))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Limit:  2,
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  onWeb(pagination.EncodeTimeUUID(pagination.Forward, cursorAt, cursorID)),
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	assertPurchaseIDs(t, response.Purchases, []uuid.UUID{firstID, secondID})
	assertPurchaseToken(t, response.PreviousToken, pagination.Backward, firstAt, firstID)
	assertPurchaseToken(t, response.NextToken, pagination.Forward, secondAt, secondID)
	assertPublicExpectations(t, mock)
}

func TestPurchaseListBackwardPageReturnsDisplayOrderAndNeighborTokens(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	cursorID := uuid.Must(uuid.NewV7())
	oldestID := uuid.Must(uuid.NewV7())
	middleID := uuid.Must(uuid.NewV7())
	newestID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	cursorAt := now.Add(-4 * time.Minute)
	oldestAt := cursorAt.Add(time.Minute)
	middleAt := oldestAt.Add(time.Minute)

	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyPurchasesAsc)).
		WithArgs(
			"ja",
			tenantID,
			userID,
			purchaseKindsArg(),
			"web",
			sql.NullTime{Time: cursorAt, Valid: true},
			false,
			uuid.NullUUID{UUID: cursorID, Valid: true},
			int32(3),
		).
		WillReturnRows(addPurchaseRow(addPurchaseRow(addPurchaseRow(purchaseRows(), oldestID, oldestAt), middleID, middleAt), newestID, middleAt.Add(time.Minute)))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Limit:  2,
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  onWeb(pagination.EncodeTimeUUID(pagination.Backward, cursorAt, cursorID)),
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	assertPurchaseIDs(t, response.Purchases, []uuid.UUID{middleID, oldestID})
	assertPurchaseToken(t, response.PreviousToken, pagination.Backward, middleAt, middleID)
	assertPurchaseToken(t, response.NextToken, pagination.Forward, oldestAt, oldestID)
	assertPublicExpectations(t, mock)
}

func TestPurchaseListEmptyPagesReturnRecoveryTokens(t *testing.T) {
	tests := []struct {
		name              string
		direction         pagination.Direction
		inclusive         bool
		query             string
		wantPreviousToken string
		wantNextToken     string
	}{
		{
			name:              "forward page",
			direction:         pagination.Forward,
			query:             dbmodels.ListMyPurchasesDesc,
			wantPreviousToken: "recovery backward",
		},
		{
			name:          "backward page",
			direction:     pagination.Backward,
			query:         dbmodels.ListMyPurchasesAsc,
			wantNextToken: "recovery forward",
		},
		{
			name:      "inclusive recovery page",
			direction: pagination.Forward,
			inclusive: true,
			query:     dbmodels.ListMyPurchasesDesc,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			cursorID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			cursorAt := now.Add(-time.Minute)

			testServer, mock := newTestPublicServer(t)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			expectAuthSession(mock, tenantID, userID, now)
			mock.ExpectQuery(regexp.QuoteMeta(tt.query)).
				WithArgs(
					"ja",
					tenantID,
					userID,
					purchaseKindsArg(),
					"web",
					sql.NullTime{Time: cursorAt, Valid: true},
					tt.inclusive,
					uuid.NullUUID{UUID: cursorID, Valid: true},
					int32(3),
				).
				WillReturnRows(purchaseRows())

			token := onWeb(pagination.EncodeTimeUUID(tt.direction, cursorAt, cursorID))
			if tt.inclusive {
				token = onWeb(pagination.EncodeTimeUUIDRecovery(tt.direction, cursorAt, cursorID))
			}
			client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			response, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
				Limit:  2,
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Token:  token,
			})
			if err != nil {
				t.Fatalf("ListMyPurchases: %v", err)
			}

			wantPreviousToken := tt.wantPreviousToken
			if wantPreviousToken == "recovery backward" {
				wantPreviousToken = onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Backward, cursorAt, cursorID))
			}
			wantNextToken := tt.wantNextToken
			if wantNextToken == "recovery forward" {
				wantNextToken = onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Forward, cursorAt, cursorID))
			}
			if response.PreviousToken != wantPreviousToken || response.NextToken != wantNextToken {
				t.Fatalf("tokens = (%q, %q), want (%q, %q)", response.PreviousToken, response.NextToken, wantPreviousToken, wantNextToken)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestPurchaseListRejectsInvalidToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListMyPurchases(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  "not-a-token",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListMyPurchases code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertPublicExpectations(t, mock)
}

func TestPurchaseListRequiresSignIn(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListMyPurchases(context.Background(), &publirav1.ListMyPurchasesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListMyPurchases code = %v, want %v", connect.CodeOf(err), connect.CodeUnauthenticated)
	}
	assertPublicExpectations(t, mock)
}

// purchaseKindsArg is the kinds a list of purchases keeps to, as the driver
// is handed them.
func purchaseKindsArg() driver.Value {
	value, err := pq.Array(protomapper.StoredPurchaseKinds()).Value()
	if err != nil {
		panic(err)
	}
	return value
}

func purchaseRows() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id", "kind", "price_at_purchase", "currency", "expires_at", "revoked_at", "refunded_amount", "refunded_at", "purchased_at", "tax_rate_bps", "tax_amount", "coins_spent", "episode_id", "episode_public_id", "episode_title", "episode_title_locale", "episode_order_index", "volume_id", "volume_public_id", "volume_title", "volume_order_index", "series_bundle_id", "series_bundle_discount_percent", "series_bundle_episode_count", "coin_pack_id", "coin_pack_public_id", "coin_pack_coins", "coin_pack_bonus_coins", "series_id", "series_public_id", "series_title", "series_title_locale", "list_price", "promotion_code", "store", "revocation_reason", "staff_refund_requested_amount", "disputed",
	})
}

func addPurchaseRow(rows *sqlmock.Rows, id uuid.UUID, purchasedAt time.Time) *sqlmock.Rows {
	return rows.AddRow(
		id,
		"purchase",
		int32(500),
		"JPY",
		nil,
		nil,
		nil,
		nil,
		purchasedAt,
		nil,
		nil,
		int32(0),
		uuid.Must(uuid.NewV7()),
		"EPISODE"+id.String(),
		"Episode title",
		"ja",
		int32(3),
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		int32(0),
		nil,
		nil,
		nil,
		nil,
		uuid.Must(uuid.NewV7()),
		"SERIES001",
		"Series title",
		"ja",
		int32(500),
		"",
		nil,
		nil,
		nil,
		false,
	)
}

func assertPurchaseIDs(t *testing.T, purchases []*publirav1.MyPurchase, want []uuid.UUID) {
	t.Helper()
	got := make([]string, 0, len(purchases))
	for _, purchase := range purchases {
		got = append(got, purchase.Id)
	}
	wantStrings := make([]string, 0, len(want))
	for _, id := range want {
		wantStrings = append(wantStrings, id.String())
	}
	if !slices.Equal(got, wantStrings) {
		t.Fatalf("purchase IDs = %v, want %v", got, wantStrings)
	}
}

func assertPurchaseToken(t *testing.T, raw string, wantDirection pagination.Direction, wantTime time.Time, wantID uuid.UUID) {
	t.Helper()
	cursor, err := decodeSurfaceToken(raw, "web")
	if err != nil {
		t.Fatalf("decodeSurfaceToken(%q): %v", raw, err)
	}
	keys, err := pagination.DecodeTimeUUID(cursor)
	if err != nil {
		t.Fatalf("DecodeTimeUUID(%q): %v", raw, err)
	}
	if cursor.Direction != wantDirection || !keys.Time.Equal(wantTime) || keys.ID != wantID || keys.Inclusive {
		t.Fatalf("token = %+v %+v, want direction=%q time=%s id=%s inclusive=false", cursor, keys, wantDirection, wantTime, wantID)
	}
}
