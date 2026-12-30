package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/lib/pq"

	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/testutil"
)

// A public_id column is a plain varchar(12), so a seed can write a value the
// server would never generate, and the consoles then refuse the record as one
// whose ID is missing. The stored rows are read rather than the files, because
// some seeds build the value by concatenation.
func TestDBSeedsWriteValidPublicIDs(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	applySeeds(ctx, t, pg.DB)

	seeded := 0
	for _, table := range publicIDTables(ctx, t, pg.DB) {
		seeded += assertStoredPublicIDsValid(ctx, t, pg.DB, table)
	}
	if seeded == 0 {
		t.Fatal("the seeds wrote no public_id to check")
	}
}

// publicIDTables lists every table with a public_id column, so a table a later
// migration adds is checked too.
func publicIDTables(ctx context.Context, t *testing.T, db *sql.DB) []string {
	t.Helper()

	var tables []string
	if err := db.QueryRowContext(ctx, `
		SELECT array_agg(c.table_name::text ORDER BY c.table_name)
		FROM information_schema.columns c
		JOIN information_schema.tables t USING (table_schema, table_name)
		WHERE c.table_schema = 'public' AND c.column_name = 'public_id' AND t.table_type = 'BASE TABLE'
	`).Scan(pq.Array(&tables)); err != nil {
		t.Fatalf("list the tables with a public_id: %v", err)
	}
	return tables
}

// assertStoredPublicIDsValid reports every public_id of table the server would
// not generate, and returns how many it read.
func assertStoredPublicIDsValid(ctx context.Context, t *testing.T, db *sql.DB, table string) int {
	t.Helper()

	rows, err := db.QueryContext(ctx, `SELECT public_id FROM `+pq.QuoteIdentifier(table)+` WHERE public_id IS NOT NULL ORDER BY public_id`)
	if err != nil {
		t.Fatalf("read %s public_id: %v", table, err)
	}
	defer rows.Close() //nolint:errcheck

	read := 0
	for rows.Next() {
		var stored string
		if err := rows.Scan(&stored); err != nil {
			t.Fatalf("scan %s public_id: %v", table, err)
		}
		read++
		if !publicid.Valid(stored) {
			t.Errorf("%s seeds public_id %q, which is not %d Base58 characters", table, stored, publicid.Length)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate %s public_id: %v", table, err)
	}
	return read
}
