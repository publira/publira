package dbtest

import (
	"context"
	"regexp"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// referencedKey matches one lookup of a candidate key: the table, its alias, and
// the alias and the column that is compared.
var referencedKey = regexp.MustCompile(`FROM (\w+) (\w+) WHERE (\w+)\.(\w+) = c\.object_key`)

// The orphan image sweep deletes every object ListReferencedObjectKeysAcrossTenants
// does not answer, so a column that holds object keys and is missing from the
// query has its live objects deleted a day after they were uploaded. The columns
// are read from the catalog, so one a later migration adds is held to it too.
func TestDBTheOrphanImageSweepReadsEveryColumnWithObjectKeys(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	const query = "ListReferencedObjectKeysAcrossTenants"
	read := map[string]bool{}
	for _, match := range referencedKey.FindAllStringSubmatch(readQueryStatements(t)[query], -1) {
		if match[2] != match[3] {
			t.Errorf("%s reads %s as %s and compares %s", query, match[1], match[2], match[3])
		}
		read[match[1]+"."+match[4]] = true
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT c.table_name || '.' || c.column_name
		FROM information_schema.columns c
			JOIN information_schema.tables t USING (table_schema, table_name)
		WHERE c.table_schema = 'public'
			AND c.column_name LIKE '%object\_key'
			AND t.table_type = 'BASE TABLE'
		ORDER BY 1
	`)
	if err != nil {
		t.Fatalf("list the columns that hold object keys: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	found := 0
	for rows.Next() {
		var column string
		if err := rows.Scan(&column); err != nil {
			t.Fatalf("scan a column: %v", err)
		}
		found++
		if !read[column] {
			t.Errorf("%s holds object keys, but %s does not read it: the sweep would delete its live objects", column, query)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the columns: %v", err)
	}
	if found == 0 {
		t.Fatal("found no column that holds object keys")
	}
}
