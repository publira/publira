package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/secretreseal"
	"github.com/publira/publira/server/internal/testutil"
)

// secret_seal_state is what refuses a value that is not sealed, and what the
// processes of v0.9.2 refuse a v1 envelope by, so every role that opens a
// sealed value reads it, and none can take the refusal back: a connection that
// can write a value into a row could otherwise clear the record first.
func TestDBAppRolesReadButCannotWriteTheSecretSealState(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if _, err := pg.DB.ExecContext(ctx, "INSERT INTO secret_seal_state (plaintext_refused_at) VALUES (now())"); err != nil {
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
		if refused, err := secretreseal.RefusesPlaintext(conn)(ctx); err != nil || !refused {
			t.Errorf("%s reads the refusal of unsealed values as %t, %v; want the one recorded", role, refused, err)
		}
		assertRefused(t, ctx, conn, role, "DELETE FROM secret_seal_state")
		assertRefused(t, ctx, conn, role, "INSERT INTO secret_seal_state DEFAULT VALUES ON CONFLICT DO NOTHING")
		assertWritePrivileges(t, ctx, conn, role, "secret_seal_state", false)
	}
}

// Every app role may create a temporary table, and one named secret_seal_state
// is found before the real one by a query that does not name the schema. The
// record is read through the schema, so an empty table of that name in the
// connection's session does not answer that v1 envelopes still open.
func TestDBTheSecretSealStateIsNotShadowedByATemporaryTable(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if _, err := pg.DB.ExecContext(ctx, "INSERT INTO secret_seal_state (plaintext_refused_at) VALUES (now())"); err != nil {
		t.Fatalf("record the refusal as the schema's owner: %v", err)
	}
	admin := pg.OpenAdminDB(t)
	// One connection, so the temporary table is in the session the record is
	// read in.
	admin.SetMaxOpenConns(1)
	if _, err := admin.ExecContext(ctx, "CREATE TEMP TABLE secret_seal_state (singleton boolean)"); err != nil {
		t.Fatalf("create the temporary table as publira_admin: %v", err)
	}
	refused, err := secretreseal.RefusesUnbound(admin)(ctx)
	if err != nil {
		t.Fatalf("read the refusal: %v", err)
	}
	if !refused {
		t.Fatal("the temporary table answered that v1 envelopes still open")
	}
	if refused, err := secretreseal.RefusesPlaintext(admin)(ctx); err != nil || !refused {
		t.Fatalf("the refusal of unsealed values = %t, %v; want the one recorded", refused, err)
	}
}
