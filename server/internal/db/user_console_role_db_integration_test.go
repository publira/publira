package dbtest

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/testutil"
)

// The lists of accounts show the role user_console_role ranks highest, and a
// request is authorized by the one auth.ResolveTenantRole does, so the two have
// to agree on every set of roles an account can hold.
func TestDBUserConsoleRoleAgreesWithTheServer(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "ROLETNT00001", "roles.example.com", "admin-roles.example.com", "Role Tenant")
	all := []string{auth.RoleTenantAuditor, auth.RoleTenantEditor, auth.RoleTenantAdmin}
	for set := range 1 << len(all) {
		roles := []string{}
		for index, role := range all {
			if set&(1<<index) != 0 {
				roles = append(roles, role)
			}
		}
		t.Run(fmt.Sprintf("%v", roles), func(t *testing.T) {
			publicID := fmt.Sprintf("USERROLES%03d", set)
			userID := mustInsertUser(t, ctx, pg.DB, tenantID, publicID, publicID+"@example.com", "Member")
			for _, role := range roles {
				if _, err := pg.DB.ExecContext(ctx, `
					INSERT INTO tenant_user_roles (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)
				`, uuid.Must(uuid.NewV7()), tenantID, userID, role); err != nil {
					t.Fatalf("insert role %s: %v", role, err)
				}
			}

			var got string
			if err := pg.DB.QueryRowContext(ctx, "SELECT user_console_role($1)", userID).Scan(&got); err != nil {
				t.Fatalf("user_console_role: %v", err)
			}
			if want := auth.ResolveTenantRole(roles); got != want {
				t.Fatalf("user_console_role = %q, want %q as the server resolves it", got, want)
			}
		})
	}
}
