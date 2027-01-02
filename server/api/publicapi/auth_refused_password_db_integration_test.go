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

// refusedPassword is a password an account may not be given, with the reason it
// is refused for.
type refusedPassword struct {
	password string
	reason   string
}

// refusedPasswords are the passwords the account of email may not be given: one
// character short of the minimum, one byte past what bcrypt hashes, a common
// one, and the address itself.
func refusedPasswords(email string) []refusedPassword {
	return []refusedPassword{
		{password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: email, reason: rpcerrors.FieldReasonPasswordTooCommon},
	}
}

// A sign-up is refused on the password before the mail guard is charged, so
// nothing is recorded for the worker.
func TestDBCreateUserRefusesAPasswordItCannotTake(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	client := env.authClient()

	const email = "newcomer@tenant-a.example.com"
	for _, tc := range refusedPasswords(email) {
		_, err := client.CreateUser(context.Background(), &publirav1.CreateUserRequest{
			Tenant:   tenantContext(tenant),
			Name:     "Newcomer",
			Email:    email,
			Password: tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "password", tc.reason)
	}
	if count := env.countRows(t, `SELECT count(*) FROM outbox_events`); count != 0 {
		t.Fatalf("outbox events = %d, want none for a refused sign-up", count)
	}
}

// A refused password leaves the reset link unspent, so the reader can follow
// it again with one that is accepted.
func TestDBConfirmPasswordResetRefusesAPasswordItCannotTake(t *testing.T) {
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
	for _, tc := range refusedPasswords(user.Email) {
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
		t.Fatalf("ConfirmPasswordReset with a password it can take: %v", err)
	}
}

// A refused change keeps the password the account had.
func TestDBChangePasswordRefusesAPasswordItCannotTake(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, user))

	for _, tc := range refusedPasswords(user.Email) {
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

// An account given a common password before the rule refused it still signs in.
func TestDBLoginTakesACommonPasswordSetBeforeItWasRefused(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	const common = "password"
	hash, err := auth.HashPassword(common)
	if err != nil {
		t.Fatalf("hash the common password: %v", err)
	}
	if _, err := env.PG.DB.Exec(`UPDATE users SET password_hash = $2 WHERE id = $1`, user.ID, hash); err != nil {
		t.Fatalf("store the common password: %v", err)
	}

	if _, err := env.authClient().Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: common,
	}); err != nil {
		t.Fatalf("Login with a common password the account already had: %v", err)
	}
}
