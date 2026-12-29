package dbtest

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/dbmigrate"
	"github.com/publira/publira/server/internal/testutil"
)

// The tables that carry a tenant_id column without every row being a tenant's,
// each with why a query on it need not name one.
var tenantColumnWithoutTenantRows = map[string]string{
	"outbox_events":       "the worker's queue, which holds the platform's events beside every tenant's and settles each one by the ID it claimed it under",
	"platform_audit_logs": "the Platform Console's record of what operators did, to any tenant or to none",
}

// acrossTenantsSuffix marks a query that is meant to reach every tenant's rows:
// a job's pass over the whole install, or a Platform Console read.
const acrossTenantsSuffix = "AcrossTenants"

var (
	queryNameLine = regexp.MustCompile(`(?m)^-- name: (\w+) `)
	lineComment   = regexp.MustCompile(`--[^\n]*`)
	// A table a statement reads or writes. ON CONFLICT ... DO UPDATE is the
	// insert's own row, which carries the tenant it was written with.
	touchedTable = regexp.MustCompile(`(?i)\b(?:FROM|JOIN|UPDATE)\s+(\w+)`)
	conflictSet  = regexp.MustCompile(`(?i)\bDO\s+UPDATE\b`)
	writtenTable = regexp.MustCompile(`(?i)\b(?:UPDATE|DELETE\s+FROM)\s+(\w+)`)
	insertInto   = regexp.MustCompile(`(?i)\bINSERT\s+INTO\b`)
	// The tenant handed in as a parameter. sqlc.narg is not one: a NULL there
	// is every tenant.
	namesTheTenant = regexp.MustCompile(`(?i)sqlc\.arg\(\s*'?tenant_id'?\s*\)|@tenant_id\b|\btenant_id\s*=\s*(?:\$\d+|ANY\s*\(\s*\$\d+)`)
)

// Row-level security confines a query to the tenant of the connection, but the
// same generated code runs on the connections of roles that bypass it: the
// platform API, the outbox worker, the ticker, and the maintenance jobs. A
// query on a tenant's table therefore names the tenant itself, so the row it
// reaches does not depend on where its caller found the ID, and one meant to
// reach every tenant's rows says so in its name. The tables are read from the
// catalog, so a table a later migration adds is held to it as well.
func TestDBEveryQueryOnATenantTableNamesTheTenant(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantTables := tablesWithATenantColumn(t, ctx, pg)
	for table := range tenantColumnWithoutTenantRows {
		if !tenantTables[table] {
			t.Errorf("%s is exempt, but it has no tenant_id column or no longer exists: remove it from tenantColumnWithoutTenantRows", table)
		}
		delete(tenantTables, table)
	}

	migrations, err := dbmigrate.RepoDir()
	if err != nil {
		t.Fatalf("find db/migrations: %v", err)
	}
	paths, err := filepath.Glob(filepath.Join(filepath.Dir(migrations), "query", "*.sql"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("list db/query: %v (%d files)", err, len(paths))
	}
	for _, path := range paths {
		source, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		for _, name := range queriesMissingTheTenant(string(source), tenantTables) {
			t.Errorf("%s: %s reaches a tenant's table without naming the tenant: compare tenant_id to sqlc.arg('tenant_id'), or end its name in %s if it is meant to reach every tenant", filepath.Base(path), name, acrossTenantsSuffix)
		}
	}

	// The check reports the shapes a query could take, and nothing else.
	probe := map[string]bool{"series": true, "series_images": true}
	source := `
-- name: UpdateSeriesByID :exec
UPDATE series SET title = $2 WHERE id = $1;

-- name: DeleteSeriesImage :exec
-- Mentions tenant_id only in this comment.
DELETE FROM series_images WHERE id = sqlc.arg('id');

-- name: ListSeriesByIDs :many
SELECT s.* FROM series s JOIN series_images i ON i.id = s.eye_catch_image_id WHERE s.id = ANY(@ids::uuid[]);

-- name: CountSeriesForNoTenant :one
SELECT count(*) FROM series WHERE tenant_id = sqlc.narg('tenant_id');

-- name: UpdateSeriesForTenant :exec
UPDATE series SET title = $3 WHERE tenant_id = $1 AND id = $2;

-- name: GetSeriesForTenant :one
SELECT * FROM series WHERE tenant_id = sqlc.arg('tenant_id') AND id = sqlc.arg('id');

-- name: ListSeriesForTenants :many
SELECT * FROM series WHERE tenant_id = ANY($1::uuid[]);

-- name: UpsertSeries :exec
INSERT INTO series (id, tenant_id, title) VALUES ($1, $2, $3)
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title;

-- name: ListDueSeriesAcrossTenants :many
SELECT tenant_id, id FROM series WHERE published_at <= NOW();

-- name: CountPlatformUsers :one
SELECT count(*) FROM platform_users;
`
	want := []string{"UpdateSeriesByID", "DeleteSeriesImage", "ListSeriesByIDs", "CountSeriesForNoTenant"}
	if got := queriesMissingTheTenant(source, probe); !slices.Equal(got, want) {
		t.Errorf("queries of the probe missing the tenant = %v, want %v", got, want)
	}
}

// queriesMissingTheTenant answers the names of the queries in source, a db/query
// file, that read or write one of tenantTables without naming the tenant, in
// the order the file has them. An insert names it in the row it writes.
func queriesMissingTheTenant(source string, tenantTables map[string]bool) []string {
	var missing []string
	starts := queryNameLine.FindAllStringSubmatchIndex(source, -1)
	for i, start := range starts {
		name := source[start[2]:start[3]]
		end := len(source)
		if i+1 < len(starts) {
			end = starts[i+1][0]
		}
		if strings.HasSuffix(name, acrossTenantsSuffix) {
			continue
		}
		statement := lineComment.ReplaceAllString(source[start[1]:end], "")
		statement = conflictSet.ReplaceAllString(statement, "DO NOTHING")
		if insertInto.MatchString(statement) && !touchesAny(writtenTable, statement, tenantTables) {
			continue
		}
		if touchesAny(touchedTable, statement, tenantTables) && !namesTheTenant.MatchString(statement) {
			missing = append(missing, name)
		}
	}
	return missing
}

func touchesAny(pattern *regexp.Regexp, statement string, tables map[string]bool) bool {
	for _, match := range pattern.FindAllStringSubmatch(statement, -1) {
		if tables[match[1]] {
			return true
		}
	}
	return false
}

// tablesWithATenantColumn reads the tables of the public schema that carry a
// tenant_id column.
func tablesWithATenantColumn(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv) map[string]bool {
	t.Helper()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT c.relname
		FROM pg_attribute a
			JOIN pg_class c ON c.oid = a.attrelid
			JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public'
			AND c.relkind IN ('r', 'p')
			AND a.attname = 'tenant_id'
			AND NOT a.attisdropped
	`)
	if err != nil {
		t.Fatalf("list the tables with a tenant_id column: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	tables := make(map[string]bool)
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatalf("scan a table name: %v", err)
		}
		tables[table] = true
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the tables with a tenant_id column: %v", err)
	}
	if len(tables) == 0 {
		t.Fatal("no table carries a tenant_id column, want the tenant-owned tables")
	}
	return tables
}
