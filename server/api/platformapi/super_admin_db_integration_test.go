package platformapi

import (
	"context"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/testutil"
)

// superAdminFixture is the state every super admin RPC is called against: a
// target for each of them that a platform_super_admin may act on, so that the
// role check is the only thing that can refuse the other roles.
type superAdminFixture struct {
	operators publirasplatformv1connect.PlatformOperatorServiceClient
	tenants   publirasplatformv1connect.PlatformTenantServiceClient
	signIn    publirasplatformv1connect.PlatformSignInSettingsServiceClient

	superAdmin testutil.PlatformOperator
	operator   testutil.PlatformOperator
	auditor    testutil.PlatformOperator
	// otherSuperAdmin is the target of the RPCs that would take an account
	// away, since the super admin calling them may not aim them at itself.
	otherSuperAdmin testutil.PlatformOperator
	suspended       testutil.PlatformOperator
	// tenantID is a suspended tenant named tenantName, which is what
	// DeleteTenant asks for.
	tenantID   uuid.UUID
	tenantName string
}

// superAdminRPCs holds every handler that calls ensurePlatformSuperAdmin, keyed
// by its method name. TestEverySuperAdminRPCIsInTheRefusalTable fails when one
// is missing, so the next such RPC is held to the refusal by joining this table.
var superAdminRPCs = map[string]func(ctx context.Context, f superAdminFixture) error{
	"CreateOperator": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.operators.CreateOperator(ctx, &publirasplatformv1.CreateOperatorRequest{
			Name:  "New Operator",
			Email: "new-operator@example.com",
			Role:  auth.RolePlatformSuperAdmin,
		})
		return err
	},
	// The platform_operator caller is the target, so a missing check would let
	// it promote itself.
	"UpdateOperatorRole": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.operators.UpdateOperatorRole(ctx, &publirasplatformv1.UpdateOperatorRoleRequest{
			OperatorId: f.operator.ID.String(),
			Role:       auth.RolePlatformSuperAdmin,
		})
		return err
	},
	"SuspendOperator": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.operators.SuspendOperator(ctx, &publirasplatformv1.SuspendOperatorRequest{
			OperatorId: f.otherSuperAdmin.ID.String(),
		})
		return err
	},
	"UnsuspendOperator": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.operators.UnsuspendOperator(ctx, &publirasplatformv1.UnsuspendOperatorRequest{
			OperatorId: f.suspended.ID.String(),
		})
		return err
	},
	"DeactivateOperator": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.operators.DeactivateOperator(ctx, &publirasplatformv1.DeactivateOperatorRequest{
			OperatorId: f.otherSuperAdmin.ID.String(),
		})
		return err
	},
	"DeleteTenant": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.tenants.DeleteTenant(ctx, &publirasplatformv1.DeleteTenantRequest{
			TenantId: f.tenantID.String(),
			Name:     f.tenantName,
		})
		return err
	},
	"UpdatePlatformSignInSettings": func(ctx context.Context, f superAdminFixture) error {
		_, err := f.signIn.UpdatePlatformSignInSettings(ctx, &publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID},
		})
		return err
	},
}

// TestDBSuperAdminRPCsRefuseEveryOtherRole calls each super admin RPC as a
// platform_operator and as a platform_auditor, and then as the super admin
// against the same fixture: the admitted call has to change what the refused
// ones left alone, or the snapshot would not be watching what the RPC writes.
func TestDBSuperAdminRPCsRefuseEveryOtherRole(t *testing.T) {
	t.Parallel()

	for _, rpc := range slices.Sorted(maps.Keys(superAdminRPCs)) {
		call := superAdminRPCs[rpc]
		t.Run(rpc, func(t *testing.T) {
			t.Parallel()

			f, pg := newSuperAdminFixture(t)
			before := platformStateSnapshot(t, pg)
			auditRows := countRows(t, pg, "SELECT COUNT(*) FROM platform_audit_logs")

			for _, caller := range []testutil.PlatformOperator{f.operator, f.auditor} {
				err := call(testutil.WithBearer(context.Background(), issueDBIntegrationToken(caller)), f)
				if connect.CodeOf(err) != connect.CodePermissionDenied {
					t.Fatalf("%s as %s: code = %v, want permission_denied (err=%v)", rpc, caller.Role, connect.CodeOf(err), err)
				}
				if after := platformStateSnapshot(t, pg); after != before {
					t.Fatalf("%s as %s changed the operators or tenants\nbefore: %s\nafter:  %s", rpc, caller.Role, before, after)
				}
				if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_audit_logs"); got != auditRows {
					t.Fatalf("%s as %s: platform audit rows = %d, want %d", rpc, caller.Role, got, auditRows)
				}
			}

			if err := call(testutil.WithBearer(context.Background(), issueDBIntegrationToken(f.superAdmin)), f); err != nil {
				t.Fatalf("%s as %s: %v", rpc, f.superAdmin.Role, err)
			}
			if after := platformStateSnapshot(t, pg); after == before {
				t.Fatalf("%s as %s left the operators and tenants as they were: %s", rpc, f.superAdmin.Role, after)
			}
			if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_audit_logs"); got <= auditRows {
				t.Fatalf("%s as %s: platform audit rows = %d, want more than %d", rpc, f.superAdmin.Role, got, auditRows)
			}
		})
	}
}

func newSuperAdminFixture(t *testing.T) (superAdminFixture, *testutil.PostgresEnv) {
	t.Helper()

	ts, pg := newDBIntegrationEnv(t)
	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	f := superAdminFixture{
		operators:       publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(transport)),
		tenants:         publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(transport)),
		signIn:          publirasplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(transport)),
		superAdmin:      pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin"),
		operator:        pg.SeedPlatformOperator(t, "PLATOPER001", "operator@example.com", "Platform Operator"),
		auditor:         pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Platform Auditor"),
		otherSuperAdmin: pg.SeedPlatformSuperAdmin(t, "PLATADMIN002", "other-superadmin@example.com", "Other Super Admin"),
		suspended:       pg.SeedPlatformOperator(t, "PLATSUSP001", "suspended@example.com", "Suspended Operator"),
		tenantName:      "Leaving Tenant",
	}
	f.tenantID = seedTenant(t, pg, "TENANT000001", "leaving.example.com", f.tenantName)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, "UPDATE platform_users SET status = $1 WHERE id = $2", userStatusSuspended, f.suspended.ID); err != nil {
		t.Fatalf("suspend %s: %v", f.suspended.PublicID, err)
	}
	if _, err := pg.DB.ExecContext(ctx, "UPDATE tenants SET status = $1 WHERE id = $2", tenantstatus.Suspended, f.tenantID); err != nil {
		t.Fatalf("suspend tenant: %v", err)
	}
	return f, pg
}

// platformStateSnapshot renders every operator's status, credentials version,
// and roles, every tenant's status and deletion request, and the revision of
// the sign-in clients: everything a super admin RPC changes.
func platformStateSnapshot(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var snapshot string
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT
			(SELECT string_agg(
				u.public_id || ' ' || u.status || ' v' || u.credentials_version || ' ' || COALESCE(
					(SELECT string_agg(r.role, '+' ORDER BY r.role) FROM platform_user_roles r WHERE r.platform_user_id = u.id),
					'-'),
				', ' ORDER BY u.public_id) FROM platform_users u)
			|| ' | ' ||
			(SELECT string_agg(
				public_id || ' ' || status || CASE WHEN deletion_requested_at IS NULL THEN '' ELSE ' deletion requested' END,
				', ' ORDER BY public_id) FROM tenants)
			|| ' | sign-in r' ||
			COALESCE((SELECT revision FROM platform_sign_in_config), 0)
	`).Scan(&snapshot); err != nil {
		t.Fatalf("snapshot the operators and tenants: %v", err)
	}
	return snapshot
}

// TestEverySuperAdminRPCIsInTheRefusalTable reads the package's sources for
// the handlers that call ensurePlatformSuperAdmin and fails on one that
// superAdminRPCs does not call.
func TestEverySuperAdminRPCIsInTheRefusalTable(t *testing.T) {
	t.Parallel()

	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob the package sources: %v", err)
	}
	fset := token.NewFileSet()
	var callers []string
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", path, err)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				if ident, ok := call.Fun.(*ast.Ident); ok && ident.Name == "ensurePlatformSuperAdmin" {
					callers = append(callers, fn.Name.Name)
					return false
				}
				return true
			})
		}
	}

	tabled := slices.Sorted(maps.Keys(superAdminRPCs))
	slices.Sort(callers)
	callers = slices.Compact(callers)
	if !slices.Equal(callers, tabled) {
		t.Fatalf("the handlers that call ensurePlatformSuperAdmin differ from superAdminRPCs\ncallers: %v\ntabled:  %v", callers, tabled)
	}
}
