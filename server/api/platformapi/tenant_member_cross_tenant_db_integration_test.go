package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// The platform API's connection is not held by row-level security, so only the
// tenant the member RPCs look the user up in keeps them off another tenant's
// accounts. The user here is another tenant's tenant_admin: a confirmed account
// that holds a role, so neither its state nor its holding no role can answer
// not_found in the tenant check's place.
func TestDBTenantMemberRPCsRefuseAnotherTenantsMember(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	tenantID := seedTenant(t, pg, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	otherTenantID := seedTenant(t, pg, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B")
	admin := seedEndUser(t, pg, otherTenantID, "ADMINB000001", "admin@tenant-b.example.com", "Tenant B Admin")
	seedTenantMember(t, pg, otherTenantID, admin.ID, auth.RoleTenantAdmin)

	calls := []struct {
		name string
		call func(context.Context) error
	}{
		{"AddTenantMember", func(ctx context.Context) error {
			_, err := client.AddTenantMember(ctx, &publirasplatformv1.AddTenantMemberRequest{
				TenantId: tenantID.String(),
				UserId:   admin.ID.String(),
				Role:     auth.RoleTenantEditor,
			})
			return err
		}},
		{"UpdateTenantMemberRole", func(ctx context.Context) error {
			_, err := client.UpdateTenantMemberRole(ctx, &publirasplatformv1.UpdateTenantMemberRoleRequest{
				TenantId: tenantID.String(),
				UserId:   admin.ID.String(),
				Role:     auth.RoleTenantAuditor,
			})
			return err
		}},
		{"RemoveTenantMember", func(ctx context.Context) error {
			_, err := client.RemoveTenantMember(ctx, &publirasplatformv1.RemoveTenantMemberRequest{
				TenantId: tenantID.String(),
				UserId:   admin.ID.String(),
			})
			return err
		}},
	}
	for _, c := range calls {
		if err := c.call(testutil.WithBearer(ctx, issueDBIntegrationToken(operator))); connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("%s with tenant B's admin against tenant A: code = %v (%v), want not_found", c.name, connect.CodeOf(err), err)
		}
	}

	if got := countRows(t, pg, `SELECT COUNT(*) FROM tenant_user_roles WHERE user_id = $1`, admin.ID); got != 1 {
		t.Errorf("tenant_user_roles of tenant B's admin = %d, want the one row it was seeded with", got)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM tenant_user_roles WHERE tenant_id = $1 AND user_id = $2 AND role = $3`, otherTenantID, admin.ID, auth.RoleTenantAdmin); got != 1 {
		t.Errorf("tenant B's admin no longer holds tenant_admin in tenant B")
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs`); got != 0 {
		t.Errorf("platform_audit_logs = %d, want none for refused requests", got)
	}
}
