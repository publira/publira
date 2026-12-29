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

// The Platform Console shows the role platform_user_role ranks highest, and a
// request is authorized by the one auth.ResolvePlatformRole does, so the two
// have to agree on every set of roles an operator can hold.
func TestDBPlatformUserRoleAgreesWithTheServer(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	all := []string{auth.RolePlatformAuditor, auth.RolePlatformOperator, auth.RolePlatformSuperAdmin}
	for set := range 1 << len(all) {
		roles := []string{}
		for index, role := range all {
			if set&(1<<index) != 0 {
				roles = append(roles, role)
			}
		}
		t.Run(fmt.Sprintf("%v", roles), func(t *testing.T) {
			userID := uuid.Must(uuid.NewV7())
			publicID := fmt.Sprintf("OPERROLES%03d", set)
			mustExec(t, ctx, pg.DB, `
				INSERT INTO platform_users (id, public_id, email, password_hash, name)
				VALUES ($1, $2, $3, 'x', 'Operator')
			`, userID, publicID, fmt.Sprintf("operator-%d@example.com", set))
			for _, role := range roles {
				mustExec(t, ctx, pg.DB, `
					INSERT INTO platform_user_roles (id, platform_user_id, role) VALUES ($1, $2, $3)
				`, uuid.Must(uuid.NewV7()), userID, role)
			}

			var got string
			if err := pg.DB.QueryRowContext(ctx, "SELECT platform_user_role($1)", userID).Scan(&got); err != nil {
				t.Fatalf("platform_user_role: %v", err)
			}
			if want := auth.ResolvePlatformRole(roles); got != want {
				t.Fatalf("platform_user_role = %q, want %q as the server resolves it", got, want)
			}
		})
	}
}
