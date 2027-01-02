package adminapi

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// spacedPassword is a password whose surrounding spaces are part of what the
// admin typed, so every form that sets or checks one has to keep them.
const spacedPassword = "  correct horse battery staple  "

// assertSignsInOnlyAsTyped signs in with the password as typed, then with its
// spaces trimmed, which has to be refused.
func assertSignsInOnlyAsTyped(t *testing.T, env *adminDBEnv, tenant adminDBTenant, email, password string) {
	t.Helper()

	client := env.authClient()
	_, err := client.Login(context.Background(), &publiraadminv1.AdminAuthServiceLoginRequest{
		Tenant:   tenant.tenantContext(),
		Email:    email,
		Password: password,
	})
	if err != nil {
		t.Fatalf("Login with the password as typed: %v", err)
	}
	_, err = client.Login(context.Background(), &publiraadminv1.AdminAuthServiceLoginRequest{
		Tenant:   tenant.tenantContext(),
		Email:    email,
		Password: strings.TrimSpace(password),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the password trimmed code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBAcceptTenantAdminInvitationKeepsThePasswordAsTyped(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := context.Background()

	if _, err := env.tenantMemberClient().CreateTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.CreateTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), Email: "invitee@tenant-a.example.com",
	}); err != nil {
		t.Fatalf("CreateTenantAdminInvitation: %v", err)
	}
	events := env.pendingOutboxEvents(t, outbox.EventTypeTenantAdminInvitationEmail)
	if len(events) != 1 {
		t.Fatalf("pending invitation events = %d, want 1", len(events))
	}
	var invitation outbox.TenantAdminInvitationPayload
	if err := json.Unmarshal(events[0].Payload, &invitation); err != nil {
		t.Fatalf("decode invitation payload: %v", err)
	}

	if _, err := env.authClient().AcceptTenantAdminInvitation(ctx, &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
		Tenant:   tenant.tenantContext(),
		Token:    invitation.Token,
		Name:     "Invitee",
		Password: spacedPassword,
	}); err != nil {
		t.Fatalf("AcceptTenantAdminInvitation: %v", err)
	}

	assertSignsInOnlyAsTyped(t, env, tenant, "invitee@tenant-a.example.com", spacedPassword)
}

// The password a reset link sets is stored as typed, so only the password with
// its spaces signs in afterwards.
func TestDBAdminConfirmPasswordResetKeepsThePasswordAsTyped(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()
	ctx := context.Background()

	if _, err := client.RequestPasswordReset(ctx, &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  tenant.User.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processPasswordResetRequests(t)
	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail)
	if len(events) != 1 {
		t.Fatalf("pending reset events = %d, want 1", len(events))
	}
	var reset outbox.AdminPasswordResetEmailPayload
	if err := json.Unmarshal(events[0].Payload, &reset); err != nil {
		t.Fatalf("decode reset payload: %v", err)
	}

	// A password the account may not be given is refused and leaves the link unspent.
	for _, tc := range []struct {
		password string
		reason   string
	}{
		{password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: tenant.User.Email, reason: rpcerrors.FieldReasonPasswordTooCommon},
	} {
		_, err := client.ConfirmPasswordReset(ctx, &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
			Tenant:      tenant.tenantContext(),
			Token:       reset.Token,
			NewPassword: tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", tc.reason)
	}

	if _, err := client.ConfirmPasswordReset(ctx, &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
		Tenant:      tenant.tenantContext(),
		Token:       reset.Token,
		NewPassword: spacedPassword,
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset: %v", err)
	}
	assertSignsInOnlyAsTyped(t, env, tenant, tenant.User.Email, spacedPassword)
}

// The current password an address change asks for is compared as typed too, so
// the password without its spaces is as wrong there as on the sign-in form.
func TestDBAdminRequestEmailChangeComparesTheCurrentPasswordAsTyped(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	hash, err := auth.HashPassword(spacedPassword)
	if err != nil {
		t.Fatalf("hash the spaced password: %v", err)
	}
	if _, err := env.PG.DB.Exec(`UPDATE users SET password_hash = $2 WHERE id = $1`, tenant.User.ID, hash); err != nil {
		t.Fatalf("set the spaced password: %v", err)
	}

	requestWith := func(currentPassword string) error {
		_, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
			Tenant:          tenant.tenantContext(),
			CurrentEmail:    tenant.User.Email,
			NewEmail:        "moved@tenant-a.example.com",
			CurrentPassword: currentPassword,
		})
		return err
	}

	err = requestWith(strings.TrimSpace(spacedPassword))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("RequestEmailChange with the current password trimmed code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertBadRequestField(t, err, "current_password")

	if err := requestWith(spacedPassword); err != nil {
		t.Fatalf("RequestEmailChange with the current password as typed: %v", err)
	}
}
