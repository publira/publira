package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// An operator signs in with their address in any case, including one stored
// as it was typed at the initial setup.
func TestDBLoginMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	lowered := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	asTyped := pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "First.Admin@Example.com", "First Admin")
	// Two operators holding one address in two cases, as an operator the
	// migrations could not move apart leaves them: the older one lowercased.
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

// The first operator is stored in the form emailaddress.Normalize answers, as
// an operator CreateOperator adds is.
func TestDBCreateInitialUserStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	const typed = " First.Admin@Example.COM "
	ts, pg := newSetupEnv(t)
	setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publirasplatformv1.CreateInitialUserRequest{
		Name:          "First Admin",
		Email:         typed,
		Password:      "first-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if stored := countRows(t, pg, `SELECT count(*) FROM platform_users WHERE email = $1`, emailaddress.Normalize(typed)); stored != 1 {
		t.Fatalf("operators holding %q = %d, want 1", emailaddress.Normalize(typed), stored)
	}
}

// The request stores the new address lowercased, and the confirmation
// lowercases it again for a request the release before recorded as typed.
func TestDBConfirmEmailChangeStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	const typed = "Moved.Operator@Example.COM"
	for _, tc := range []struct {
		name     string
		recorded string
	}{
		{name: "recorded by this release"},
		{name: "recorded as typed by the release before", recorded: typed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			ts, pg := newDBIntegrationEnv(t)
			operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
			authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

			if _, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
				CurrentEmail:    operator.Email,
				NewEmail:        typed,
				CurrentPassword: testutil.SeededPassword,
			}); err != nil {
				t.Fatalf("RequestEmailChange: %v", err)
			}
			if requested := countRows(t, pg, `
				SELECT count(*) FROM platform_user_email_change_tokens WHERE platform_user_id = $1 AND new_email = $2
			`, operator.ID, emailaddress.Normalize(typed)); requested != 1 {
				t.Fatalf("requests for %q = %d, want 1", emailaddress.Normalize(typed), requested)
			}
			if tc.recorded != "" {
				if _, err := pg.DB.ExecContext(context.Background(), `
					UPDATE platform_user_email_change_tokens SET new_email = $2 WHERE platform_user_id = $1
				`, operator.ID, tc.recorded); err != nil {
					t.Fatalf("record the address as typed: %v", err)
				}
			}
			for _, side := range []string{":current_email", ":new_email"} {
				if _, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
					Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, side),
				}); err != nil {
					t.Fatalf("ConfirmEmailChange (%s): %v", side, err)
				}
			}

			if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != emailaddress.Normalize(typed) {
				t.Fatalf("email = %q, want %q", got.Email, emailaddress.Normalize(typed))
			}
		})
	}
}
