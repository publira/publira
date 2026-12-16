package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// invitationRow reads every column of an invitation, so a refused request can
// be shown to have changed none of them: a resend that got through would have
// replaced token_hash and expires_at, and a cancel would have set canceled_at.
func invitationRow(t *testing.T, pg *testutil.PostgresEnv, invitationID string) string {
	t.Helper()

	var row string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT row_to_json(i)::text FROM tenant_admin_invitations i WHERE id = $1`, invitationID,
	).Scan(&row); err != nil {
		t.Fatalf("read invitation %s: %v", invitationID, err)
	}
	return row
}

// An invitation that was accepted or canceled is settled: resending it would
// mail a fresh link that admits the invitee again, and canceling an accepted
// one would withdraw an invitation whose role was already granted. Both are
// refused, and the row and the outbox are left as they were.
func TestDBPlatformResendingOrCancelingASettledInvitationIsRefused(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()
	withOperator := func() context.Context { return testutil.WithBearer(ctx, issueDBIntegrationToken(operator)) }

	invite := func(email string) string {
		t.Helper()
		created, err := client.CreateTenantAdminInvitation(withOperator(), &publirasplatformv1.CreateTenantAdminInvitationRequest{
			TenantId: tenant.ID.String(), Email: email,
		})
		if err != nil {
			t.Fatalf("CreateTenantAdminInvitation %s: %v", email, err)
		}
		return created.Invitation.GetId()
	}

	// The acceptance itself goes through the tenant console's sign-in API, so
	// it is recorded here the way it lands on the row.
	acceptedID := invite("accepted@tenant-a.example.com")
	if _, err := pg.DB.ExecContext(ctx, `UPDATE tenant_admin_invitations SET accepted_at = NOW() WHERE id = $1`, acceptedID); err != nil {
		t.Fatalf("accept invitation %s: %v", acceptedID, err)
	}
	canceledID := invite("canceled@tenant-a.example.com")
	if _, err := client.CancelTenantAdminInvitation(withOperator(), &publirasplatformv1.CancelTenantAdminInvitationRequest{
		TenantId: tenant.ID.String(), InvitationId: canceledID,
	}); err != nil {
		t.Fatalf("CancelTenantAdminInvitation: %v", err)
	}

	for _, tc := range []struct {
		name         string
		invitationID string
		call         func(invitationID string) error
	}{
		{name: "resend an accepted invitation", invitationID: acceptedID, call: func(id string) error {
			_, err := client.ResendTenantAdminInvitation(withOperator(), &publirasplatformv1.ResendTenantAdminInvitationRequest{
				TenantId: tenant.ID.String(), InvitationId: id,
			})
			return err
		}},
		{name: "resend a canceled invitation", invitationID: canceledID, call: func(id string) error {
			_, err := client.ResendTenantAdminInvitation(withOperator(), &publirasplatformv1.ResendTenantAdminInvitationRequest{
				TenantId: tenant.ID.String(), InvitationId: id,
			})
			return err
		}},
		{name: "cancel an accepted invitation", invitationID: acceptedID, call: func(id string) error {
			_, err := client.CancelTenantAdminInvitation(withOperator(), &publirasplatformv1.CancelTenantAdminInvitationRequest{
				TenantId: tenant.ID.String(), InvitationId: id,
			})
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := invitationRow(t, pg, tc.invitationID)
			mailsBefore := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail)

			err := tc.call(tc.invitationID)
			if code := connect.CodeOf(err); code != connect.CodeFailedPrecondition {
				t.Fatalf("code = %v, want failed_precondition (err = %v)", code, err)
			}
			if after := invitationRow(t, pg, tc.invitationID); after != before {
				t.Fatalf("invitation row = %s, want it unchanged from %s", after, before)
			}
			if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != mailsBefore {
				t.Fatalf("queued invitation mails = %d, want the %d there were before", got, mailsBefore)
			}
		})
	}
}

// An invitation is looked up only among the invitations of the tenant the
// request names, so naming another tenant's invitation id reaches nothing and
// is not told apart from an id that was never issued.
func TestDBPlatformResendingOrCancelingAnotherTenantsInvitationIsNotFound(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	first := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	second := pg.SeedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()
	withOperator := func() context.Context { return testutil.WithBearer(ctx, issueDBIntegrationToken(operator)) }

	created, err := client.CreateTenantAdminInvitation(withOperator(), &publirasplatformv1.CreateTenantAdminInvitationRequest{
		TenantId: second.ID.String(), Email: "invitee@tenant-b.example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenantAdminInvitation for tenant B: %v", err)
	}
	invitationID := created.Invitation.GetId()
	before := invitationRow(t, pg, invitationID)
	mailsBefore := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail)

	_, err = client.ResendTenantAdminInvitation(withOperator(), &publirasplatformv1.ResendTenantAdminInvitationRequest{
		TenantId: first.ID.String(), InvitationId: invitationID,
	})
	if code := connect.CodeOf(err); code != connect.CodeNotFound {
		t.Fatalf("ResendTenantAdminInvitation in tenant A with tenant B's invitation: code = %v, want not_found (err = %v)", code, err)
	}
	_, err = client.CancelTenantAdminInvitation(withOperator(), &publirasplatformv1.CancelTenantAdminInvitationRequest{
		TenantId: first.ID.String(), InvitationId: invitationID,
	})
	if code := connect.CodeOf(err); code != connect.CodeNotFound {
		t.Fatalf("CancelTenantAdminInvitation in tenant A with tenant B's invitation: code = %v, want not_found (err = %v)", code, err)
	}

	if after := invitationRow(t, pg, invitationID); after != before {
		t.Fatalf("tenant B's invitation row = %s, want it unchanged from %s", after, before)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != mailsBefore {
		t.Fatalf("queued invitation mails = %d, want the %d there were before", got, mailsBefore)
	}
}
