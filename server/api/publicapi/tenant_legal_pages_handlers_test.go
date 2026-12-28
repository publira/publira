package publicapi

import (
	"context"
	"errors"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
)

// Pages that cannot be read are not a tenant that names none: answering none
// would have the storefront drop its links to the terms and the privacy policy.
func TestGetTenantLegalPagesFailsWhenThePagesCannotBeRead(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantLookup(mock, tenantID, "TENANT001", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantLegalPages)).
		WithArgs("en", tenantID).
		WillReturnError(errors.New("connection reset"))

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenantLegalPages(context.Background(), &publirav1.GetTenantLegalPagesRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		Locale: "en",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertPublicExpectations(t, mock)
}
