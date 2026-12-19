package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// An address typed with a display name around it, as mail.ParseAddress accepts
// it, is stored and looked up as the address alone.

func TestDBCreateOperatorStoresTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	created, err := client.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "New Operator <New.Operator@Example.com>",
		Role:  auth.RolePlatformOperator,
	})
	if err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	if stored := platformUserByPublicID(t, pg, created.Operator.PublicId); stored.Email != "new.operator@example.com" {
		t.Fatalf("stored email = %q, want new.operator@example.com", stored.Email)
	}
}

func TestDBCreateInitialUserStoresTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publirasplatformv1.CreateInitialUserRequest{
		Name:          "First Admin",
		Email:         "First Admin <First.Admin@Example.com>",
		Password:      "first-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if stored := countRows(t, pg, `SELECT count(*) FROM platform_users WHERE email = 'first.admin@example.com'`); stored != 1 {
		t.Fatalf("operators holding first.admin@example.com = %d, want 1", stored)
	}
}

func TestDBRequestPasswordResetReadsTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: "Platform Operator <operator@example.com>",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)

	if mailed := countRows(t, pg, `SELECT count(*) FROM outbox_events WHERE event_type = $1`, outbox.EventTypePlatformPasswordResetEmail); mailed != 1 {
		t.Fatalf("platform_password_reset_email events = %d, want 1", mailed)
	}
}
