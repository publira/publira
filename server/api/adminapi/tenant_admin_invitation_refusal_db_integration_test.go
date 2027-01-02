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

// inviteThroughConsole invites email the way the tenant's administrator does
// and answers the invitation's ID and the token its email carries.
func (e *adminDBEnv) inviteThroughConsole(t *testing.T, tenant adminDBTenant, email string) (invitationID, token string) {
	t.Helper()

	created, err := e.tenantMemberClient().CreateTenantAdminInvitation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), Email: email,
	})
	if err != nil {
		t.Fatalf("CreateTenantAdminInvitation %s: %v", email, err)
	}
	for _, event := range e.pendingOutboxEvents(t, outbox.EventTypeTenantAdminInvitationEmail) {
		var payload outbox.TenantAdminInvitationPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode invitation payload: %v", err)
		}
		if payload.InvitationID == created.Invitation.GetId() {
			return payload.InvitationID, payload.Token
		}
	}
	t.Fatalf("no invitation email for %s", created.Invitation.GetId())
	return "", ""
}

func (e *adminDBEnv) acceptInvitation(tenant adminDBTenant, token, name, password string) (*publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationResponse, error) {
	return e.authClient().AcceptTenantAdminInvitation(context.Background(), &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), Token: token, Name: name, Password: password,
	})
}

// consoleRoleRows counts the console roles of every tenant, so a refusal can
// show it granted none anywhere.
func (e *adminDBEnv) consoleRoleRows(t *testing.T) int {
	t.Helper()
	return e.countRows(t, `SELECT count(*) FROM tenant_user_roles`)
}

// requireAcceptanceLeftNothing fails when a refused acceptance left an account
// for the invited address in any tenant, or a console role row beyond the
// rolesBefore there were.
func (e *adminDBEnv) requireAcceptanceLeftNothing(t *testing.T, email string, rolesBefore int) {
	t.Helper()

	if n := e.countRows(t, `SELECT count(*) FROM users WHERE lower(email) = lower($1)`, email); n != 0 {
		t.Errorf("accounts for %s after a refused acceptance = %d, want none", email, n)
	}
	if n := e.consoleRoleRows(t); n != rolesBefore {
		t.Errorf("tenant_user_roles rows after a refused acceptance = %d, want the %d there were before", n, rolesBefore)
	}
}

// An invitation an administrator canceled no longer admits anyone, and says so
// with a reason the console can name.
func TestDBAcceptingACanceledInvitationIsRefused(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := context.Background()

	const email = "invitee@tenant-a.example.com"
	invitationID, token := env.inviteThroughConsole(t, tenant, email)
	if _, err := env.tenantMemberClient().CancelTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.CancelTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), InvitationId: invitationID,
	}); err != nil {
		t.Fatalf("CancelTenantAdminInvitation: %v", err)
	}
	rolesBefore := env.consoleRoleRows(t)

	_, err := env.acceptInvitation(tenant, token, "Invitee", testutil.SeededPassword)
	if code := connect.CodeOf(err); code != connect.CodeFailedPrecondition {
		t.Fatalf("AcceptTenantAdminInvitation: code = %v, want failed_precondition (err = %v)", code, err)
	}
	if reason := errorInfoReason(t, err); reason != rpcerrors.ReasonInvitationCanceled {
		t.Fatalf("AcceptTenantAdminInvitation: reason = %q, want %q", reason, rpcerrors.ReasonInvitationCanceled)
	}
	env.requireAcceptanceLeftNothing(t, email, rolesBefore)
	if state := env.invitationStatus(t, tenant, token); state.Status != "canceled" {
		t.Fatalf("invitation status = %q, want canceled", state.Status)
	}
}

// An invitation past its expiry no longer admits anyone. The refusal is not
// the canceled one, which would tell the invitee an administrator withdrew it.
func TestDBAcceptingAnExpiredInvitationIsRefused(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := context.Background()

	const email = "invitee@tenant-a.example.com"
	invitationID, token := env.inviteThroughConsole(t, tenant, email)
	if _, err := env.PG.DB.ExecContext(ctx, `
		UPDATE tenant_admin_invitations SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1
	`, invitationID); err != nil {
		t.Fatalf("move expires_at into the past: %v", err)
	}
	rolesBefore := env.consoleRoleRows(t)

	_, err := env.acceptInvitation(tenant, token, "Invitee", testutil.SeededPassword)
	if code := connect.CodeOf(err); code != connect.CodeFailedPrecondition {
		t.Fatalf("AcceptTenantAdminInvitation: code = %v, want failed_precondition (err = %v)", code, err)
	}
	if reason := errorInfoReason(t, err); reason == rpcerrors.ReasonInvitationCanceled {
		t.Fatalf("AcceptTenantAdminInvitation: reason = %q for an invitation nobody canceled", reason)
	}
	env.requireAcceptanceLeftNothing(t, email, rolesBefore)
	if state := env.invitationStatus(t, tenant, token); state.Status != "expired" {
		t.Fatalf("invitation status = %q, want expired", state.Status)
	}
}

// A token is looked up only among the invitations of the tenant the request is
// for, so one tenant's invitation cannot make anyone a member of another, and
// is not told apart from a token that was never issued.
func TestDBAcceptingAnotherTenantsInvitationIsRefused(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	const email = "invitee@tenant-b.example.com"
	_, token := env.inviteThroughConsole(t, second, email)
	rolesBefore := env.consoleRoleRows(t)

	_, err := env.acceptInvitation(first, token, "Invitee", testutil.SeededPassword)
	if code := connect.CodeOf(err); code != connect.CodeNotFound {
		t.Fatalf("AcceptTenantAdminInvitation in tenant A with tenant B's token: code = %v, want not_found (err = %v)", code, err)
	}
	env.requireAcceptanceLeftNothing(t, email, rolesBefore)
	if state := env.invitationStatus(t, second, token); state.Status != "pending" {
		t.Fatalf("tenant B's invitation status = %q, want pending", state.Status)
	}

	// The token itself was good: tenant B still admits the invitee with it.
	accepted, err := env.acceptInvitation(second, token, "Invitee", testutil.SeededPassword)
	if err != nil {
		t.Fatalf("AcceptTenantAdminInvitation in tenant B: %v", err)
	}
	if !accepted.Accepted || !accepted.AccountCreated {
		t.Fatalf("accept response in tenant B = %+v, want an accepted invitation with a new account", accepted)
	}
}

// An address that has no account yet gets one from the acceptance, and that
// takes both a name and a password. Blank counts as missing for the name and
// the password alike.
func TestDBAcceptingAnInvitationForANewAccountRequiresANameAndAPassword(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	const email = "invitee@tenant-a.example.com"
	_, token := env.inviteThroughConsole(t, tenant, email)
	rolesBefore := env.consoleRoleRows(t)

	for _, tc := range []struct {
		name        string
		inviteeName string
		password    string
	}{
		{name: "no name", inviteeName: "", password: testutil.SeededPassword},
		{name: "a blank name", inviteeName: "   ", password: testutil.SeededPassword},
		{name: "no password", inviteeName: "Invitee", password: ""},
		{name: "a blank password", inviteeName: "Invitee", password: "   "},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := env.acceptInvitation(tenant, token, tc.inviteeName, tc.password)
			if code := connect.CodeOf(err); code != connect.CodeInvalidArgument {
				t.Fatalf("AcceptTenantAdminInvitation: code = %v, want invalid_argument (err = %v)", code, err)
			}
			env.requireAcceptanceLeftNothing(t, email, rolesBefore)
			if state := env.invitationStatus(t, tenant, token); state.Status != "pending" {
				t.Fatalf("invitation status = %q, want pending", state.Status)
			}
		})
	}

	// The new account's password is held to the rule every new password is.
	for _, tc := range []struct {
		name     string
		password string
		reason   string
	}{
		{name: "a short password", password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{name: "a password bcrypt cannot hash", password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{name: "a common password", password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{name: "the invited address", password: email, reason: rpcerrors.FieldReasonPasswordTooCommon},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := env.acceptInvitation(tenant, token, "Invitee", tc.password)
			testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "password", tc.reason)
			env.requireAcceptanceLeftNothing(t, email, rolesBefore)
			if state := env.invitationStatus(t, tenant, token); state.Status != "pending" {
				t.Fatalf("invitation status = %q, want pending", state.Status)
			}
		})
	}

	// With both, the same invitation admits the invitee.
	accepted, err := env.acceptInvitation(tenant, token, "Invitee", testutil.SeededPassword)
	if err != nil {
		t.Fatalf("AcceptTenantAdminInvitation with a name and a password: %v", err)
	}
	if !accepted.Accepted || !accepted.AccountCreated {
		t.Fatalf("accept response = %+v, want an accepted invitation with a new account", accepted)
	}
}

// invitationRow reads every column of an invitation, so a refused request can
// be shown to have changed none of them: a resend that got through would have
// replaced token_hash and expires_at, and a cancel would have set canceled_at.
func (e *adminDBEnv) invitationRow(t *testing.T, invitationID string) string {
	t.Helper()

	var row string
	if err := e.PG.DB.QueryRowContext(context.Background(),
		`SELECT row_to_json(i)::text FROM tenant_admin_invitations i WHERE id = $1`, invitationID,
	).Scan(&row); err != nil {
		t.Fatalf("read invitation %s: %v", invitationID, err)
	}
	return row
}

// An invitation that was accepted or canceled is settled: resending it would
// mail a fresh link that admits the invitee again, and canceling an accepted
// one would withdraw an invitation whose role was already granted. Both are
// refused, the canceled one with a reason the console can name, and the row
// and the outbox are left as they were.
func TestDBResendingOrCancelingASettledInvitationIsRefused(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.tenantMemberClient()
	ctx := context.Background()

	acceptedID, token := env.inviteThroughConsole(t, tenant, "accepted@tenant-a.example.com")
	if _, err := env.acceptInvitation(tenant, token, "Invitee", testutil.SeededPassword); err != nil {
		t.Fatalf("AcceptTenantAdminInvitation: %v", err)
	}
	canceledID, _ := env.inviteThroughConsole(t, tenant, "canceled@tenant-a.example.com")
	if _, err := client.CancelTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.CancelTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), InvitationId: canceledID,
	}); err != nil {
		t.Fatalf("CancelTenantAdminInvitation: %v", err)
	}
	countMails := func() int {
		return env.countRows(t, `SELECT count(*) FROM outbox_events WHERE event_type = $1`, outbox.EventTypeTenantAdminInvitationEmail)
	}

	resend := func(id string) error {
		_, err := client.ResendTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.ResendTenantAdminInvitationRequest{
			Tenant: tenant.tenantContext(), InvitationId: id,
		})
		return err
	}
	cancel := func(id string) error {
		_, err := client.CancelTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.CancelTenantAdminInvitationRequest{
			Tenant: tenant.tenantContext(), InvitationId: id,
		})
		return err
	}

	for _, tc := range []struct {
		name         string
		invitationID string
		call         func(invitationID string) error
		reason       string
	}{
		{name: "resend an accepted invitation", invitationID: acceptedID, call: resend},
		{name: "resend a canceled invitation", invitationID: canceledID, call: resend, reason: rpcerrors.ReasonInvitationCanceled},
		{name: "cancel an accepted invitation", invitationID: acceptedID, call: cancel},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := env.invitationRow(t, tc.invitationID)
			mailsBefore := countMails()

			err := tc.call(tc.invitationID)
			if code := connect.CodeOf(err); code != connect.CodeFailedPrecondition {
				t.Fatalf("code = %v, want failed_precondition (err = %v)", code, err)
			}
			if tc.reason != "" {
				if reason := errorInfoReason(t, err); reason != tc.reason {
					t.Fatalf("reason = %q, want %q", reason, tc.reason)
				}
			}
			if after := env.invitationRow(t, tc.invitationID); after != before {
				t.Fatalf("invitation row = %s, want it unchanged from %s", after, before)
			}
			if got := countMails(); got != mailsBefore {
				t.Fatalf("queued invitation mails = %d, want the %d there were before", got, mailsBefore)
			}
		})
	}
}
