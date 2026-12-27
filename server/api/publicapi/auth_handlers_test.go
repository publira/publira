package publicapi

import (
	"context"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

const testPublicUserPublicID = "USR001"

func issueTestPublicToken(tenantID string) string {
	token, _, err := testutil.TokenManager().Issue(
		testPublicUserPublicID,
		auth.AudiencePublic,
		tenantID,
		"tenant_member",
		1,
		time.Now(),
	)
	if err != nil {
		panic(err)
	}
	return token
}

func expectAuthSession(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID, now time.Time) {
	expectSessionNotSignedOut(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicID)).
		WithArgs(tenantID, testPublicUserPublicID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
			AddRow(userID, testPublicUserPublicID, "member@example.com", "", "Member User", now, "active", tenantID, now, int32(1), nil, nil, nil, nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, userID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_member"))
}

// expectLegalPagesAgreed answers the check an RPC a reader who owes an
// agreement may not call makes after the session, for a reader who owes none.
func expectLegalPagesAgreed(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetReaderLegalPageAgreements)).
		WithArgs(userID, tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"terms_agreed", "privacy_agreed"}).AddRow(true, true))
}

// The mock answers each query once and refuses one it was not told to expect,
// so a second read of the tenant or of the reader fails the call.
func TestAuthenticateAccessTokenReadsTheTenantAndTheReaderOnce(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now()
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectAuthSession(mock, tenantID, userID, now)

	client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetMe(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetMeRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if got := resp.GetUser().GetPublicId(); got != testPublicUserPublicID {
		t.Fatalf("user = %q, want %q", got, testPublicUserPublicID)
	}
	assertPublicExpectations(t, mock)
}

func TestTenantByContextReadsATenantTheRequestIsNotBoundTo(t *testing.T) {
	boundID := uuid.Must(uuid.NewV7())
	namedID := uuid.Must(uuid.NewV7())
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	server := mustPublicServer(t, db, dbmodels.New(db), nil)
	expectTenantLookup(mock, namedID, "NAMED", time.Now())

	ctx := withRequestTenant(context.Background(), dbmodels.Tenant{ID: boundID, PublicID: "BOUND"})
	tenant, err := server.tenantByContext(ctx, &publiratypesv1.TenantContext{TenantId: namedID.String()})
	if err != nil {
		t.Fatalf("tenantByContext: %v", err)
	}
	if tenant.ID != namedID {
		t.Fatalf("tenant = %s, want %s", tenant.ID, namedID)
	}
	assertPublicExpectations(t, mock)
}

// expectSessionNotSignedOut answers the session check's question whether the
// token's session has signed out: it has not.
func expectSessionNotSignedOut(mock sqlmock.Sqlmock) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UserSessionSignedOut)).
		WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(false))
}
