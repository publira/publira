package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// requireRateLimited fails unless err is the mail guard's refusal, which tells
// the caller when to come back.
func requireRateLimited(t *testing.T, what string, call *connect.CallInfo, err error) {
	t.Helper()

	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("%s code = %v, want resource_exhausted (err=%v)", what, connect.CodeOf(err), err)
	}
	if call.ResponseHeader().Get("Retry-After") == "" {
		t.Fatalf("%s carries no Retry-After", what)
	}
}

// An invitation mails an address nobody has confirmed, so creating and resending
// one from the platform console spend the mail guard's allowance.
func TestDBPlatformTenantAdminInvitationMailStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	created, err := client.CreateTenantAdminInvitation(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantAdminInvitationRequest{
		TenantId: tenant.ID.String(), Email: "invitee@tenant-a.example.com",
	})
	if err != nil {
		t.Fatalf("the first CreateTenantAdminInvitation: %v", err)
	}
	tokenHash := func() string {
		var hash []byte
		if err := pg.DB.QueryRowContext(ctx, "SELECT token_hash FROM tenant_admin_invitations WHERE id = $1", created.Invitation.Id).Scan(&hash); err != nil {
			t.Fatalf("read the invitation's token hash: %v", err)
		}
		return string(hash)
	}
	issuedTokenHash := tokenHash()

	createCtx, createCall := testutil.NewClientContext(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)))
	_, err = client.CreateTenantAdminInvitation(createCtx, &publirasplatformv1.CreateTenantAdminInvitationRequest{
		TenantId: tenant.ID.String(), Email: "invitee@tenant-a.example.com",
	})
	requireRateLimited(t, "the second CreateTenantAdminInvitation", createCall, err)

	resendCtx, resendCall := testutil.NewClientContext(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)))
	_, err = client.ResendTenantAdminInvitation(resendCtx, &publirasplatformv1.ResendTenantAdminInvitationRequest{
		TenantId: tenant.ID.String(), InvitationId: created.Invitation.Id,
	})
	requireRateLimited(t, "ResendTenantAdminInvitation", resendCall, err)

	if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != 1 {
		t.Fatalf("queued invitation mails = %d, want the one the allowance paid for", got)
	}
	if got := tokenHash(); got != issuedTokenHash {
		t.Fatal("the invitation's link changed, want the refused requests to have rearmed nothing")
	}
}

// Granting the role to a user the tenant already has mails nothing, so it
// spends nothing.
func TestDBPlatformTenantAdminInvitationGrantSpendsNoMailAllowance(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1, PerDay: 100}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedProvenEndUser(t, tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	for attempt := 1; attempt <= 2; attempt++ {
		created, err := client.CreateTenantAdminInvitation(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantAdminInvitationRequest{
			TenantId: tenant.ID.String(), Email: reader.Email,
		})
		if err != nil {
			t.Fatalf("CreateTenantAdminInvitation attempt %d: %v", attempt, err)
		}
		if !created.RoleGrantedImmediately {
			t.Fatalf("attempt %d response = %+v, want the role granted", attempt, created)
		}
	}
}

// Every initial administrator of a new tenant is sent an invitation, so a
// request naming more addresses than the origin may mail creates no tenant, and
// spends nothing a smaller request could have used.
func TestDBCreateTenantInitialAdminMailStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 100, PerDay: 100}, platformpolicy.HourDay{PerHour: 2, PerDay: 100}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createTenant := func(emails ...string) (*connect.CallInfo, error) {
		ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)))
		_, err := client.CreateTenant(ctx, &publirasplatformv1.CreateTenantRequest{
			DefaultLocale:      "en",
			Name:               "Tenant A",
			Domain:             "tenant-a.example.com",
			InitialAdminEmails: emails,
		})
		return call, err
	}

	call, err := createTenant(
		"first@tenant-a.example.com",
		"second@tenant-a.example.com",
		"third@tenant-a.example.com",
	)
	requireRateLimited(t, "CreateTenant", call, err)

	if got := countRows(t, pg, "SELECT COUNT(*) FROM tenants"); got != 0 {
		t.Fatalf("tenant rows = %d, want the refused request to have written none", got)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != 0 {
		t.Fatalf("queued invitation mails = %d, want none", got)
	}

	if _, err := createTenant("first@tenant-a.example.com", "second@tenant-a.example.com"); err != nil {
		t.Fatalf("CreateTenant within the allowance after the refusal: %v", err)
	}
}

// The same address named in a second tenant's creation is refused once the
// mailbox has had its invitations, and that tenant is not created.
func TestDBCreateTenantInitialAdminMailStopsAtTheAddressLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createTenant := func(domain string) (*connect.CallInfo, error) {
		ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)))
		_, err := client.CreateTenant(ctx, &publirasplatformv1.CreateTenantRequest{
			DefaultLocale:      "en",
			Name:               domain,
			Domain:             domain,
			InitialAdminEmails: []string{"admin@example.com"},
		})
		return call, err
	}

	if _, err := createTenant("tenant-a.example.com"); err != nil {
		t.Fatalf("the first CreateTenant: %v", err)
	}
	call, err := createTenant("tenant-b.example.com")
	requireRateLimited(t, "the second CreateTenant", call, err)

	if got := countRows(t, pg, "SELECT COUNT(*) FROM tenants"); got != 1 {
		t.Fatalf("tenant rows = %d, want only the one the allowance paid for", got)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != 1 {
		t.Fatalf("queued invitation mails = %d, want the one the allowance paid for", got)
	}
}

// A creation refused for a host another tenant serves sends no invitation, so
// it spends no allowance: the address it named can still be invited by the
// next creation.
func TestDBCreateTenantRefusedForAHostInUseSpendsNoMailAllowance(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1, PerDay: 100}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createTenant := func(domain string) error {
		_, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
			DefaultLocale:      "en",
			Name:               domain,
			Domain:             domain,
			InitialAdminEmails: []string{"admin@example.com"},
		})
		return err
	}

	for attempt := 1; attempt <= 2; attempt++ {
		if err := createTenant("tenant-a.example.com"); connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatalf("CreateTenant on a host in use, attempt %d: code = %v, want already_exists (err=%v)", attempt, connect.CodeOf(err), err)
		}
	}

	if err := createTenant("tenant-b.example.com"); err != nil {
		t.Fatalf("CreateTenant on a free host after the refusals: %v", err)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypeTenantAdminInvitationEmail); got != 1 {
		t.Fatalf("queued invitation mails = %d, want the created tenant's one", got)
	}
}
