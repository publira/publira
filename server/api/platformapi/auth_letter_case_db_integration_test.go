package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// An operator signs in with their address in any case, including one the
// release before stored as it was typed at the initial setup.
func TestDBLoginMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	lowered := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	asTyped := pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "First.Admin@Example.com", "First Admin")
	// Two operators holding one address in two cases, as the release before can
	// still write them while an upgrade replaces it: the older one lowercased.
	twinOlder := pg.SeedPlatformOperator(t, "PLATTWIN001", "twin@example.com", "Older Twin")
	twinNewer := pg.SeedPlatformOperator(t, "PLATTWIN002", "Twin@example.com", "Newer Twin")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	for _, tc := range []struct {
		name     string
		email    string
		publicID string
	}{
		{name: "stored lowercased, typed in capitals", email: "Platform@EXAMPLE.com", publicID: lowered.PublicID},
		{name: "stored as typed, typed lowercased", email: "first.admin@example.com", publicID: asTyped.PublicID},
		{name: "two cases stored, typed as the newer one", email: "Twin@example.com", publicID: twinNewer.PublicID},
		{name: "two cases stored, typed as the older one", email: "twin@example.com", publicID: twinOlder.PublicID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			loginResp, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
				Email:    tc.email,
				Password: testutil.SeededPassword,
			})
			if err != nil {
				t.Fatalf("Login %q: %v", tc.email, err)
			}
			if loginResp.User.PublicId != tc.publicID {
				t.Fatalf("Login %q signed in to %q, want %q", tc.email, loginResp.User.PublicId, tc.publicID)
			}
		})
	}
}

// The initial setup stores the first operator's address lowercased, the form
// CreateOperator stores every later one in.
func TestDBInitialSetupStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publirasplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "Initial.Admin@Example.COM",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}
	var stored string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT email FROM platform_users`).Scan(&stored); err != nil {
		t.Fatalf("read the initial operator's address: %v", err)
	}
	if stored != "initial.admin@example.com" {
		t.Fatalf("stored email = %q, want initial.admin@example.com", stored)
	}
}
