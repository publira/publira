package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

const testPlatformServiceToken = "test-platform-service-token-of-32-bytes"

func TestDBServiceTokenReadsTheTenantList(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithServiceToken(t, testutil.ServiceToken(t, testPlatformServiceToken))
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	listed, err := client.ListTenants(testutil.WithBearer(t.Context(), testPlatformServiceToken), &publirasplatformv1.ListTenantsRequest{})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if len(listed.Tenants) != 1 || listed.Tenants[0].PublicId != tenant.PublicID {
		t.Fatalf("tenants = %v, want the one seeded tenant", listed.Tenants)
	}

	// An operator's session keeps working beside the token.
	listed, err = client.ListTenants(testutil.WithBearer(t.Context(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{})
	if err != nil {
		t.Fatalf("ListTenants by the operator: %v", err)
	}
	if len(listed.Tenants) != 1 {
		t.Fatalf("tenants read by the operator = %d, want 1", len(listed.Tenants))
	}
}

// Every read on the allowlist has to answer without an operator behind the
// call, so a handler that starts reading the session fails here rather than in
// the console.
func TestDBServiceTokenAnswersEveryAllowlistedRead(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithServiceToken(t, testutil.ServiceToken(t, testPlatformServiceToken))
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	endUser := pg.SeedEndUser(t, tenant.ID, "ENDUSER001", "reader@tenant-a.example.com", "Reader")
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")

	httpClient, url := ts.Client(), ts.URL
	tenants := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	policy := publirasplatformv1connect.NewPlatformPolicyServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	settings := publirasplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	email := publirasplatformv1connect.NewPlatformEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	storage := publirasplatformv1connect.NewPlatformStorageSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	search := publirasplatformv1connect.NewPlatformSearchSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	dashboard := publirasplatformv1connect.NewPlatformDashboardServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	operators := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	users := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url)))
	// A migrated database carries no settings row, which the read answers as
	// an error rather than as settings nobody saved.
	seedPlatformSettings(t, settings, operator, tenanttz.Default, "en")

	reads := map[string]func(context.Context) error{
		publirasplatformv1connect.PlatformTenantServiceListTenantsProcedure: func(ctx context.Context) error {
			_, err := tenants.ListTenants(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListTenantsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformTenantServiceGetTenantProcedure: func(ctx context.Context) error {
			_, err := tenants.GetTenant(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetTenantRequest{PublicId: tenant.PublicID})
			return err
		},
		publirasplatformv1connect.PlatformTenantServiceListTenantMembersProcedure: func(ctx context.Context) error {
			_, err := tenants.ListTenantMembers(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListTenantMembersRequest{TenantId: tenant.ID.String()})
			return err
		},
		publirasplatformv1connect.PlatformTenantServiceListTenantAdminInvitationsProcedure: func(ctx context.Context) error {
			_, err := tenants.ListTenantAdminInvitations(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListTenantAdminInvitationsRequest{TenantId: tenant.ID.String()})
			return err
		},
		publirasplatformv1connect.PlatformPolicyServiceGetPlatformPolicyProcedure: func(ctx context.Context) error {
			_, err := policy.GetPlatformPolicy(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformPolicyRequest{})
			return err
		},
		publirasplatformv1connect.PlatformPolicyServiceGetPlatformRetentionDefaultsProcedure: func(ctx context.Context) error {
			_, err := policy.GetPlatformRetentionDefaults(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformRetentionDefaultsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformSettingsServiceGetPlatformSettingsProcedure: func(ctx context.Context) error {
			_, err := settings.GetPlatformSettings(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformSettingsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformEmailSettingsServiceGetPlatformEmailSettingsProcedure: func(ctx context.Context) error {
			_, err := email.GetPlatformEmailSettings(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformEmailSettingsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformStorageSettingsServiceGetPlatformStorageSettingsProcedure: func(ctx context.Context) error {
			_, err := storage.GetPlatformStorageSettings(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformStorageSettingsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformSearchSettingsServiceGetPlatformSearchSettingsProcedure: func(ctx context.Context) error {
			_, err := search.GetPlatformSearchSettings(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformSearchSettingsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformDashboardServiceGetDashboardSummaryProcedure: func(ctx context.Context) error {
			_, err := dashboard.GetDashboardSummary(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetDashboardSummaryRequest{})
			return err
		},
		publirasplatformv1connect.PlatformOperatorServiceListOperatorsProcedure: func(ctx context.Context) error {
			_, err := operators.ListOperators(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListOperatorsRequest{})
			return err
		},
		publirasplatformv1connect.PlatformOperatorServiceGetOperatorProcedure: func(ctx context.Context) error {
			_, err := operators.GetOperator(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetOperatorRequest{PublicId: operator.PublicID})
			return err
		},
		publirasplatformv1connect.PlatformUserServiceListEndUsersProcedure: func(ctx context.Context) error {
			_, err := users.ListEndUsers(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListEndUsersRequest{})
			return err
		},
		publirasplatformv1connect.PlatformUserServiceGetEndUserProcedure: func(ctx context.Context) error {
			_, err := users.GetEndUser(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetEndUserRequest{PublicId: endUser.PublicID})
			return err
		},
	}
	for procedure := range serviceProcedures {
		if _, ok := reads[procedure]; !ok {
			t.Errorf("%s is on the allowlist but not exercised here", procedure)
		}
	}
	for procedure, read := range reads {
		t.Run(procedure, func(t *testing.T) {
			if err := read(t.Context()); err != nil {
				t.Fatalf("%s: %v", procedure, err)
			}
		})
	}
}

func TestDBServiceTokenIsRefusedOutsideTheAllowlist(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithServiceToken(t, testutil.ServiceToken(t, testPlatformServiceToken))
	pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	httpClient, url := ts.Client(), ts.URL

	calls := map[string]func(context.Context) error{
		"creating a tenant": func(ctx context.Context) error {
			_, err := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url))).CreateTenant(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.CreateTenantRequest{
				DefaultLocale: "en",
				Name:          "Tenant B",
				Domain:        "tenant-b.example.com",
			})
			return err
		},
		"updating the platform policy": func(ctx context.Context) error {
			_, err := publirasplatformv1connect.NewPlatformPolicyServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url))).UpdatePlatformPolicy(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.UpdatePlatformPolicyRequest{})
			return err
		},
		"a read that stores the key pair it generates": func(ctx context.Context) error {
			_, err := publirasplatformv1connect.NewPlatformWebPushSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url))).GetPlatformWebPushSettings(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.GetPlatformWebPushSettingsRequest{})
			return err
		},
		"a read of the caller's own notifications": func(ctx context.Context) error {
			_, err := publirasplatformv1connect.NewPlatformNotificationServiceClient(connect.NewClient(connecthttp.NewTransport(httpClient, url))).ListNotifications(testutil.WithBearer(ctx, testPlatformServiceToken), &publirasplatformv1.ListNotificationsRequest{})
			return err
		},
	}
	for name, call := range calls {
		t.Run(name, func(t *testing.T) {
			if code := connect.CodeOf(call(t.Context())); code != connect.CodePermissionDenied {
				t.Fatalf("code = %v, want %v", code, connect.CodePermissionDenied)
			}
		})
	}
	var tenants int
	if err := pg.DB.QueryRowContext(t.Context(), "SELECT count(*) FROM tenants").Scan(&tenants); err != nil {
		t.Fatalf("count tenants: %v", err)
	}
	if tenants != 0 {
		t.Fatalf("tenants = %d, want the refused write to have stored none", tenants)
	}
}

func TestDBServiceTokenIsUnauthenticatedUnlessItIsTheConfiguredOne(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		configured *auth.ServiceToken
		bearer     string
	}{
		"a different token":          {configured: testutil.ServiceToken(t, testPlatformServiceToken), bearer: "not-" + testPlatformServiceToken},
		"a server with no token set": {configured: nil, bearer: testPlatformServiceToken},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			ts, _ := newDBIntegrationEnvWithServiceToken(t, tt.configured)
			client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

			_, err := client.ListTenants(testutil.WithBearer(t.Context(), tt.bearer), &publirasplatformv1.ListTenantsRequest{})
			if code := connect.CodeOf(err); code != connect.CodeUnauthenticated {
				t.Fatalf("ListTenants code = %v, want %v", code, connect.CodeUnauthenticated)
			}
			_, err = client.CreateTenant(testutil.WithBearer(t.Context(), tt.bearer), &publirasplatformv1.CreateTenantRequest{
				DefaultLocale: "en",
				Name:          "Tenant B",
				Domain:        "tenant-b.example.com",
			})
			if code := connect.CodeOf(err); code != connect.CodeUnauthenticated {
				t.Fatalf("CreateTenant code = %v, want %v", code, connect.CodeUnauthenticated)
			}
		})
	}
}
