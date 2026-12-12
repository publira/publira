package publicapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// refusedPasswords are a password one character short of the minimum and one
// byte past what bcrypt hashes, with the reason each is refused for.
var refusedPasswords = []struct {
	name     string
	password string
	reason   string
}{
	{name: "too short", password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
	{name: "too long", password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
}

// A sign-up is refused on the password before the mail guard is charged, so
// nothing is recorded for the worker.
func TestDBCreateUserRefusesAPasswordOfTheWrongLength(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	client := env.authClient()

	for _, tc := range refusedPasswords {
		_, err := client.CreateUser(context.Background(), &publirav1.CreateUserRequest{
			Tenant:   tenantContext(tenant),
			Name:     "Newcomer",
			Email:    "newcomer@tenant-a.example.com",
			Password: tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "password", tc.reason)
	}
	if count := countRows(t, env, `SELECT count(*) FROM outbox_events`); count != 0 {
		t.Fatalf("outbox events = %d, want none for a refused sign-up", count)
	}
}

// A refused password leaves the reset link unspent, so the reader can follow
// it again with one that is accepted.
func TestDBConfirmPasswordResetRefusesAPasswordOfTheWrongLength(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	if _, err := client.RequestPasswordReset(context.Background(), &publirav1.RequestPasswordResetRequest{
		Tenant: tenantContext(tenant),
		Email:  user.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processReaderAuthRequests(t)

	var token string
	if err := env.PG.DB.QueryRow(`
		SELECT payload ->> 'token' FROM outbox_events
		WHERE event_type = 'reader_password_reset_email'
	`).Scan(&token); err != nil {
		t.Fatalf("read the queued reset link: %v", err)
	}
	for _, tc := range refusedPasswords {
		_, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
			Tenant:      tenantContext(tenant),
			Token:       token,
			NewPassword: tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", tc.reason)
	}

	if _, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
		Tenant:      tenantContext(tenant),
		Token:       token,
		NewPassword: "a-password-long-enough",
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset with a password of an accepted length: %v", err)
	}
}

// A refused change keeps the password the account had.
func TestDBChangePasswordRefusesAPasswordOfTheWrongLength(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, user))

	for _, tc := range refusedPasswords {
		_, err := client.ChangePassword(ctx, &publirav1.ChangePasswordRequest{
			Tenant:          tenantContext(tenant),
			CurrentPassword: testutil.SeededPassword,
			NewPassword:     tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", tc.reason)
	}

	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the password the refused changes left: %v", err)
	}
}
