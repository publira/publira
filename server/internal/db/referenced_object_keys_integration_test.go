package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// The orphan image sweep deletes every object ListReferencedObjectKeysAcrossTenants
// does not answer, so a table that holds object keys and is missing from the
// query has its live objects deleted a day after they were uploaded. The tables
// are read from the catalog, so one a later migration adds is held to it too.
func TestTheOrphanImageSweepReadsEveryTableWithAnObjectKey(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	const query = "ListReferencedObjectKeysAcrossTenants"
	read := map[string]bool{}
	for _, match := range touchedTable.FindAllStringSubmatch(readQueryStatements(t)[query], -1) {
		read[match[1]] = true
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT c.table_name
		FROM information_schema.columns c
			JOIN information_schema.tables t USING (table_schema, table_name)
		WHERE c.table_schema = 'public'
			AND c.column_name = 'object_key'
			AND t.table_type = 'BASE TABLE'
		ORDER BY c.table_name
	`)
	if err != nil {
		t.Fatalf("list the tables with an object_key column: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	found := 0
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatalf("scan a table: %v", err)
		}
		found++
		if !read[table] {
			t.Errorf("%s holds object keys, but %s does not read it: the sweep would delete its live objects", table, query)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the tables: %v", err)
	}
	if found == 0 {
		t.Fatal("found no table with an object_key column")
	}
}
