package platformapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/mfachallenges"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBLoginIssuesTokenAcceptedByAuthenticatedRPC(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	tenantClient := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	loginResp, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	if loginResp.User.PublicId != operator.PublicID {
		t.Fatalf("login public_id = %q, want %q", loginResp.User.PublicId, operator.PublicID)
	}
	if loginResp.User.Role != auth.RolePlatformOperator {
		t.Fatalf("login role = %q, want %s", loginResp.User.Role, auth.RolePlatformOperator)
	}
	if loginResp.AccessToken.GetToken() == "" {
		t.Fatal("login access_token is empty")
	}

	if _, err := tenantClient.ListTenants(
		testutil.WithBearer(context.Background(), loginResp.AccessToken.Token),
		&publirasplatformv1.ListTenantsRequest{},
	); err != nil {
		t.Fatalf("ListTenants with the login token: %v", err)
	}
}

func TestDBLoginRejectsWrongPasswordAndUnknownEmail(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	cases := []struct {
		name     string
		email    string
		password string
	}{
		{"wrong_password", operator.Email, "not-the-password"},
		{"unknown_email", "missing@example.com", testutil.SeededPassword},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
				Email:    tc.email,
				Password: tc.password,
			})
			if connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Fatalf("Login code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
			}
		})
	}
}

// Suspending an operator has to cut both future logins and tokens already handed
// out; the latter relies on the credentials_version bump written in the same
// transaction as the status change.
func TestDBSuspendOperatorRevokesLoginAndIssuedToken(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	target := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	operatorClient := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	loginResp, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    target.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login before suspension: %v", err)
	}
	issuedToken := loginResp.AccessToken.Token

	suspendResp, err := operatorClient.SuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.SuspendOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if err != nil {
		t.Fatalf("SuspendOperator: %v", err)
	}
	if suspendResp.Operator.Status != userStatusSuspended {
		t.Fatalf("status after suspend = %q, want %s", suspendResp.Operator.Status, userStatusSuspended)
	}

	suspended := platformUserByPublicID(t, pg, target.PublicID)
	if suspended.CredentialsVersion <= target.CredentialsVersion {
		t.Fatalf("credentials_version = %d, want a bump from %d", suspended.CredentialsVersion, target.CredentialsVersion)
	}

	_, err = authClient.GetMe(testutil.WithBearer(context.Background(), issuedToken), &publirasplatformv1.PlatformAuthServiceGetMeRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with the pre-suspension token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	_, err = authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    target.Email,
		Password: testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login while suspended code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// A token minted against an older credentials_version must stop working, which is
// what makes a password reset terminate the sessions it was meant to terminate.
func TestDBPasswordResetChangesPasswordAndRevokesTokens(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	loginResp, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login before reset: %v", err)
	}
	issuedToken := loginResp.AccessToken.Token

	// Two requests in a row: only the newest token may survive, because the older
	// rows are deleted before the new one is inserted.
	for attempt := range 2 {
		if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
			Email: operator.Email,
		}); err != nil {
			t.Fatalf("RequestPasswordReset attempt %d: %v", attempt, err)
		}
	}
	processPasswordResetRequests(t, pg)
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_password_reset_tokens"); got != 1 {
		t.Fatalf("password reset token rows = %d, want only the newest request to remain", got)
	}

	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordResetEmail); got != 2 {
		t.Fatalf("queued reset emails = %d, want 2", got)
	}
	staleToken, freshToken := platformPasswordResetTokensInOrder(t, pg)

	verify, err := authClient.VerifyPasswordResetToken(context.Background(), &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest{
		Token: staleToken,
	})
	if err != nil {
		t.Fatalf("VerifyPasswordResetToken stale: %v", err)
	}
	if verify.Valid {
		t.Fatal("stale reset token is still valid, want it deleted by the second request")
	}

	verify, err = authClient.VerifyPasswordResetToken(context.Background(), &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest{
		Token: freshToken,
	})
	if err != nil {
		t.Fatalf("VerifyPasswordResetToken fresh: %v", err)
	}
	if !verify.Valid {
		t.Fatal("newest reset token is invalid, want it usable")
	}

	if _, err := authClient.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       freshToken,
		NewPassword: "brand-new-password",
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset: %v", err)
	}

	_, err = authClient.GetMe(testutil.WithBearer(context.Background(), issuedToken), &publirasplatformv1.PlatformAuthServiceGetMeRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with the pre-reset token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	_, err = authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the old password code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	if _, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: "brand-new-password",
	}); err != nil {
		t.Fatalf("Login with the new password: %v", err)
	}

	// The completed token stays in the table, and the handler answers a replay
	// idempotently: confirmed, with the replayed password never applied.
	replay, err := authClient.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       freshToken,
		NewPassword: "yet-another-password",
	})
	if err != nil {
		t.Fatalf("ConfirmPasswordReset replay: %v", err)
	}
	if !replay.Confirmed {
		t.Fatal("replayed ConfirmPasswordReset confirmed = false, want the completed token reported as confirmed")
	}
	_, err = authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: "yet-another-password",
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the replayed password code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: "brand-new-password",
	}); err != nil {
		t.Fatalf("Login after the replay: %v", err)
	}
}

func TestDBConfirmPasswordResetRejectsExpiredToken(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)
	token := platformOutboxToken(t, pg, outbox.EventTypePlatformPasswordResetEmail, "")

	expirePlatformPasswordResetTokens(t, pg)

	_, err := authClient.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       token,
		NewPassword: "brand-new-password",
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmPasswordReset code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	if _, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the original password: %v", err)
	}
}

// The address is only free until the confirmation completes, so the final update
// has to answer to platform_users_email_key rather than the pre-flight check.
func TestDBConfirmEmailChangeRejectsAddressTakenAfterRequest(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        "moved@example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}

	currentToken := platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":current_email")
	newToken := platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":new_email")

	// Someone else claims the address between the request and the confirmation.
	seedPlatformUserWithoutRole(t, pg, "PLATOTHER001", "moved@example.com", "Faster Claimant")

	pending, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: currentToken,
	})
	if err != nil {
		t.Fatalf("ConfirmEmailChange (current email): %v", err)
	}
	if pending.Changed {
		t.Fatal("changed = true after only one side confirmed, want false")
	}
	if pending.PendingConfirmationFor != "new_email" {
		t.Fatalf("pending_confirmation_for = %q, want new_email", pending.PendingConfirmationFor)
	}

	_, err = authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: newToken,
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("ConfirmEmailChange code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}

	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != operator.Email {
		t.Fatalf("email = %q, want the failed change to leave %q", got.Email, operator.Email)
	}
}

// A reset link mailed to the address the operator moves away from no longer
// resets the password once the move is confirmed.
func TestDBConfirmEmailChangeRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)
	var link string
	if err := pg.DB.QueryRowContext(context.Background(), `
		SELECT payload ->> 'token' FROM outbox_events WHERE event_type = $1
	`, outbox.EventTypePlatformPasswordResetEmail).Scan(&link); err != nil {
		t.Fatalf("read the queued reset link: %v", err)
	}

	const moved = "moved@example.com"
	if _, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        moved,
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	for _, side := range []string{":current_email", ":new_email"} {
		if _, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
			Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, side),
		}); err != nil {
			t.Fatalf("ConfirmEmailChange (%s): %v", side, err)
		}
	}

	_, err := authClient.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       link,
		NewPassword: "a-password-from-the-old-link",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with the link mailed before the change code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    moved,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the password the link did not replace: %v", err)
	}
}

// The confirmation that completes a change takes the account before it writes
// the request, the order a new request that replaces it takes them in, so the
// two wait on each other rather than deadlock: while the account is held, the
// request is free for the new one to delete.
func TestDBConfirmEmailChangeHoldsTheAccountBeforeTheRequest(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	if _, err := authClient.RequestEmailChange(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        "moved@example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	if _, err := authClient.ConfirmEmailChange(ctx, &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":current_email"),
	}); err != nil {
		t.Fatalf("ConfirmEmailChange (current email): %v", err)
	}

	holder, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the holding transaction: %v", err)
	}
	defer holder.Rollback() //nolint:errcheck
	if _, err := holder.ExecContext(ctx, "SELECT 1 FROM platform_users WHERE public_id = $1 FOR UPDATE", operator.PublicID); err != nil {
		t.Fatalf("lock the account: %v", err)
	}
	confirmed := make(chan error, 1)
	newToken := platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":new_email")
	go func() {
		_, err := authClient.ConfirmEmailChange(ctx, &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: newToken})
		confirmed <- err
	}()
	testutil.WaitForBlockedBackend(t, pg.DB)

	if _, err := holder.ExecContext(ctx, "SELECT 1 FROM platform_user_email_change_tokens FOR UPDATE NOWAIT"); err != nil {
		t.Fatalf("the request is held while the confirmation waits on the account: %v", err)
	}
	if err := holder.Rollback(); err != nil {
		t.Fatalf("release the account: %v", err)
	}
	if err := <-confirmed; err != nil {
		t.Fatalf("ConfirmEmailChange (new email): %v", err)
	}
	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != "moved@example.com" {
		t.Fatalf("email = %q, want the confirmed address", got.Email)
	}
}

// A confirmation checked just before its request expired can wait on the
// account long enough for the request to expire and the purge to run. The
// change then does not go through: going through, it would complete a request
// the purge may already have deleted, and queue a notice that finds no request
// to read the addresses from.
func TestDBConfirmEmailChangeRefusesARequestThatExpiredWhileItWaited(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	if _, err := authClient.RequestEmailChange(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        "moved@example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	if _, err := authClient.ConfirmEmailChange(ctx, &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":current_email"),
	}); err != nil {
		t.Fatalf("ConfirmEmailChange (current email): %v", err)
	}

	// The request is left a few seconds, long enough for the confirmation of
	// the other side to pass its checks and reach the account, which another
	// transaction holds.
	if _, err := pg.DB.ExecContext(ctx, "UPDATE platform_user_email_change_tokens SET expires_at = now() + interval '5 seconds'"); err != nil {
		t.Fatalf("shorten the request: %v", err)
	}
	holder, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the holding transaction: %v", err)
	}
	defer holder.Rollback() //nolint:errcheck
	if _, err := holder.ExecContext(ctx, "SELECT 1 FROM platform_users WHERE public_id = $1 FOR UPDATE", operator.PublicID); err != nil {
		t.Fatalf("lock the account: %v", err)
	}
	confirmed := make(chan error, 1)
	newToken := platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":new_email")
	go func() {
		_, err := authClient.ConfirmEmailChange(ctx, &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: newToken})
		confirmed <- err
	}()
	testutil.WaitForBlockedBackend(t, pg.DB)

	// Meanwhile the request expires and the purge runs.
	deadline := time.Now().Add(30 * time.Second)
	for {
		var live int
		if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM platform_user_email_change_tokens WHERE expires_at >= now()").Scan(&live); err != nil {
			t.Fatalf("read the request's expiry: %v", err)
		}
		if live == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the request never expired")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if _, err := mfachallenges.New(pg.OpenContentStatsDB(t)).Run(ctx, mfachallenges.Options{Cutoff: time.Now().UTC()}); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if err := holder.Rollback(); err != nil {
		t.Fatalf("release the account: %v", err)
	}

	if err := <-confirmed; connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmEmailChange code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != operator.Email {
		t.Fatalf("email = %q, want the refused change to leave %q", got.Email, operator.Email)
	}
	var notices int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypePlatformEmailChangedNoticeEmail).Scan(&notices); err != nil {
		t.Fatalf("count the notices: %v", err)
	}
	if notices != 0 {
		t.Fatalf("queued %d notices of a change that did not go through", notices)
	}
}

func TestDBRequestEmailChangeRejectsExistingAddress(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        "superadmin@example.com",
		CurrentPassword: testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("RequestEmailChange code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_email_change_tokens"); got != 0 {
		t.Fatalf("email change token rows = %d, want the rejected request to store none", got)
	}
}

// The request is refused on what the caller typed, before a token or a mail is
// written, so a session alone cannot move an address its holder does not name.
func TestDBRequestEmailChangeRejectsMismatchedAndUnchangedAddresses(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name         string
		currentEmail string
		newEmail     string
	}{
		{"current_email_of_another_account", "someone-else@example.com", "moved@example.com"},
		{"new_email_equal_to_current", "operator@example.com", "operator@example.com"},
		{"new_email_equal_to_current_in_another_case", "operator@example.com", "Operator@Example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			ts, pg := newDBIntegrationEnv(t)
			operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
			authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

			_, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
				CurrentEmail:    tc.currentEmail,
				NewEmail:        tc.newEmail,
				CurrentPassword: testutil.SeededPassword,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("RequestEmailChange code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_email_change_tokens"); got != 0 {
				t.Fatalf("email change token rows = %d, want the rejected request to store none", got)
			}
			if got := countOutboxEvents(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail); got != 0 {
				t.Fatalf("queued confirmation emails = %d, want none", got)
			}
			if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != operator.Email {
				t.Fatalf("email = %q, want %q", got.Email, operator.Email)
			}
		})
	}
}

// A request records the address it was made from, and its links stop working
// once the account no longer has that address: otherwise a link from before
// the move would rewrite the address of an account that has since left it.
func TestDBConfirmEmailChangeRejectsARequestMadeFromAnAddressTheAccountLeft(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	requestOperatorEmailChange(t, authClient, operator, "moved@example.com")

	if _, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":current_email"),
	}); err != nil {
		t.Fatalf("ConfirmEmailChange (current email): %v", err)
	}

	const elsewhere = "elsewhere@example.com"
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `UPDATE platform_users SET email = $1 WHERE public_id = $2`, elsewhere, operator.PublicID); err != nil {
		t.Fatalf("move the operator's address: %v", err)
	}

	_, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":new_email"),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmEmailChange code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != elsewhere {
		t.Fatalf("email = %q, want the refused confirmation to leave %q", got.Email, elsewhere)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_email_change_tokens WHERE new_email_confirmed_at IS NOT NULL OR completed_at IS NOT NULL"); got != 0 {
		t.Fatalf("email change requests confirmed for the new address = %d, want none", got)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformEmailChangedNoticeEmail); got != 0 {
		t.Fatalf("queued change notices = %d, want none", got)
	}
}

func TestDBConfirmEmailChangeRejectsExpiredToken(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	requestOperatorEmailChange(t, authClient, operator, "moved@example.com")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE platform_user_email_change_tokens
		SET expires_at = NOW() - INTERVAL '1 minute'
	`); err != nil {
		t.Fatalf("expire email change tokens: %v", err)
	}

	for _, side := range []string{":current_email", ":new_email"} {
		_, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
			Token: platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, side),
		})
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("ConfirmEmailChange (%s) code = %v, want failed_precondition (err=%v)", side, connect.CodeOf(err), err)
		}
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_email_change_tokens WHERE current_email_confirmed_at IS NOT NULL OR new_email_confirmed_at IS NOT NULL"); got != 0 {
		t.Fatalf("expired email change requests confirmed = %d, want none", got)
	}
	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != operator.Email {
		t.Fatalf("email = %q, want the expired request to leave %q", got.Email, operator.Email)
	}
}

// A link followed again after the change completed reports the change, as the
// first visit did, and changes nothing a second time.
func TestDBConfirmEmailChangeAnswersACompletedRequestAgainWithoutRepeatingIt(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	const moved = "moved@example.com"
	requestOperatorEmailChange(t, authClient, operator, moved)

	newToken := platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":new_email")
	for _, token := range []string{
		platformOutboxToken(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail, ":current_email"),
		newToken,
	} {
		if _, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
			Token: token,
		}); err != nil {
			t.Fatalf("ConfirmEmailChange: %v", err)
		}
	}

	replay, err := authClient.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{
		Token: newToken,
	})
	if err != nil {
		t.Fatalf("replayed ConfirmEmailChange: %v", err)
	}
	if !replay.Confirmed || !replay.Changed {
		t.Fatalf("replayed response = %+v, want confirmed=true changed=true", replay)
	}
	if got := platformUserByPublicID(t, pg, operator.PublicID); got.Email != moved {
		t.Fatalf("email = %q, want %q", got.Email, moved)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformEmailChangedNoticeEmail); got != 1 {
		t.Fatalf("queued change notices = %d, want the one the first completion queued", got)
	}
}

func requestOperatorEmailChange(t *testing.T, authClient publirasplatformv1connect.PlatformAuthServiceClient, operator testutil.PlatformOperator, newEmail string) {
	t.Helper()

	if _, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        newEmail,
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
}

// The form records the request with no tenant of its own and answers, so no
// SMTP configuration is needed to answer it. The worker then writes the token
// and the mail that carries it, and the mail belongs to no tenant either.
func TestDBRequestPasswordResetQueuesTenantlessOutboxEvent(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset without SMTP settings: %v", err)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM outbox_events WHERE event_type = $1 AND tenant_id IS NULL",
		outbox.EventTypePlatformPasswordResetRequest); got != 1 {
		t.Fatalf("tenantless password reset requests = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_password_reset_tokens"); got != 0 {
		t.Fatalf("password reset token rows before the worker = %d, want 0", got)
	}

	processPasswordResetRequests(t, pg)
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_password_reset_tokens"); got != 1 {
		t.Fatalf("password reset token rows = %d, want 1", got)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var tenantID sql.NullString
	var idempotencyKey string
	var payload []byte
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT tenant_id, idempotency_key, payload
		FROM outbox_events
		WHERE event_type = $1
	`, outbox.EventTypePlatformPasswordResetEmail).Scan(&tenantID, &idempotencyKey, &payload); err != nil {
		t.Fatalf("load password reset outbox event: %v", err)
	}
	if tenantID.Valid {
		t.Fatalf("tenant_id = %q, want null for a platform console mail", tenantID.String)
	}

	var body outbox.PlatformPasswordResetEmailPayload
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode password reset payload: %v", err)
	}
	tokenID := platformScalar(t, pg, "SELECT id::text FROM platform_user_password_reset_tokens")
	if body.TokenID != tokenID || body.Token == "" {
		t.Fatalf("payload = %+v, want the stored token id plus a token", body)
	}
	if idempotencyKey != "platform_password_reset_email:"+tokenID {
		t.Fatalf("idempotency key = %q", idempotencyKey)
	}
	if auth.HashToken(body.Token) != platformScalar(t, pg, "SELECT token_hash FROM platform_user_password_reset_tokens") {
		t.Fatal("payload token does not hash to the stored token_hash")
	}
}

// An unknown address is answered the same way as a known one, so the endpoint
// cannot be used to enumerate operators.
func TestDBRequestPasswordResetHidesUnknownAddress(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	resp, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: "nobody@example.com",
	})
	if err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	if !resp.Requested {
		t.Fatal("requested = false for an unknown address, want true")
	}
	processPasswordResetRequests(t, pg)
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_password_reset_tokens"); got != 0 {
		t.Fatalf("password reset token rows = %d, want 0", got)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordResetEmail); got != 0 {
		t.Fatalf("queued emails = %d, want none for an unknown address", got)
	}
}

func expirePlatformPasswordResetTokens(t *testing.T, pg *testutil.PostgresEnv) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE platform_user_password_reset_tokens
		SET expires_at = NOW() - INTERVAL '1 minute'
	`); err != nil {
		t.Fatalf("expire password reset tokens: %v", err)
	}
}

// platformPasswordResetTokensInOrder returns the link secrets of the queued
// reset mails oldest first, which is how a test tells a superseded request from
// the one that replaced it.
func platformPasswordResetTokensInOrder(t *testing.T, pg *testutil.PostgresEnv) (string, string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT payload
		FROM outbox_events
		WHERE event_type = $1
		ORDER BY id ASC
	`, outbox.EventTypePlatformPasswordResetEmail)
	if err != nil {
		t.Fatalf("load password reset outbox events: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var tokens []string
	for rows.Next() {
		var payload []byte
		if err := rows.Scan(&payload); err != nil {
			t.Fatalf("scan password reset payload: %v", err)
		}
		var body outbox.PlatformPasswordResetEmailPayload
		if err := json.Unmarshal(payload, &body); err != nil {
			t.Fatalf("decode password reset payload: %v", err)
		}
		tokens = append(tokens, body.Token)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate password reset outbox events: %v", err)
	}
	if len(tokens) != 2 {
		t.Fatalf("queued reset tokens = %d, want 2", len(tokens))
	}
	return tokens[0], tokens[1]
}

func platformScalar(t *testing.T, pg *testutil.PostgresEnv, query string) string {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var value string
	if err := pg.DB.QueryRowContext(ctx, query).Scan(&value); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return value
}
