package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/secretreseal"
	"github.com/publira/publira/server/internal/testutil"
)

// secret_seal_state is what refuses a v1 envelope, so every role that opens a
// sealed value reads it, and none can take the refusal back: a connection that
// can write a sealed value into a row could otherwise clear the record first.
func TestAppRolesReadButCannotWriteTheSecretSealState(t *testing.T) {
	pg := testutil.StartIsolatedPostgres(t)
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if _, err := pg.DB.ExecContext(ctx, "INSERT INTO secret_seal_state DEFAULT VALUES"); err != nil {
		t.Fatalf("record the refusal as the schema's owner: %v", err)
	}

	for role, conn := range map[string]*sql.DB{
		"publira_public":        pg.OpenPublicDB(t),
		"publira_admin":         pg.OpenAdminDB(t),
		"publira_platform":      pg.OpenPlatformDB(t),
		"publira_outbox":        pg.OpenOutboxDB(t),
		"publira_content_stats": pg.OpenContentStatsDB(t),
	} {
		refused, err := secretreseal.RefusesUnbound(conn)(ctx)
		if err != nil {
			t.Fatalf("read the refusal as %s: %v", role, err)
		}
		if !refused {
			t.Errorf("%s reads no refusal, want the one recorded", role)
		}
		assertRefused(t, ctx, conn, role, "DELETE FROM secret_seal_state")
		assertRefused(t, ctx, conn, role, "INSERT INTO secret_seal_state DEFAULT VALUES ON CONFLICT DO NOTHING")
		assertWritePrivileges(t, ctx, conn, role, "secret_seal_state", false)
	}
}
