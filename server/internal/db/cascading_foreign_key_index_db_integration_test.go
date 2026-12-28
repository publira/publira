package dbtest

import (
	"context"
	"database/sql"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// The foreign keys a deletion acts on without an index leading with their
// referencing columns, each with why the scan its trigger makes is acceptable.
// Keyed by table and constraint name, as unindexedCascadingForeignKeys reports
// them.
var unindexedCascadingForeignKeyExemptions = map[string]string{
	"announcement_translations.announcement_translations_tenant_id_fkey": deletedOnlyWithTheTenant,
	"episode_translations.episode_translations_tenant_id_fkey":           deletedOnlyWithTheTenant,
	"genre_translations.genre_translations_tenant_id_fkey":               deletedOnlyWithTheTenant,
	"notification_reads.notification_reads_tenant_id_fkey":               deletedOnlyWithTheTenant,
	"series_translations.series_translations_tenant_id_fkey":             deletedOnlyWithTheTenant,

	"tenant_config.tenant_config_tenant_privacy_page_id_fkey":                     oneRowPerTenant,
	"tenant_config.tenant_config_tenant_terms_page_id_fkey":                       oneRowPerTenant,
	"tenant_themes.tenant_themes_tenant_icon_image_id_fkey":                       oneRowPerTenant,
	"tenant_themes.tenant_themes_tenant_logo_image_id_fkey":                       oneRowPerTenant,
	"tenant_themes.tenant_themes_tenant_sign_in_image_id_fkey":                    oneRowPerTenant,
	"tenant_brand_marks.tenant_brand_marks_tenant_image_id_fkey":                  oneRowPerTenant,
	"tenant_brand_marks.tenant_brand_marks_tenant_terms_accepted_by_user_id_fkey": oneRowPerTenant,

	"campaign_banners.campaign_banners_tenant_image_id_fkey":                         madeByStaff,
	"creators.creators_tenant_icon_image_id_fkey":                                    madeByStaff,
	"episode_campaign_prices.episode_campaign_prices_tenant_created_by_user_id_fkey": madeByStaff,
	"episode_free_windows.episode_free_windows_tenant_created_by_user_id_fkey":       madeByStaff,
	"episode_reviews.episode_reviews_tenant_decided_by_user_id_fkey":                 madeByStaff,
	"episode_reviews.episode_reviews_tenant_submitted_by_user_id_fkey":               madeByStaff,
	"labels.labels_tenant_eye_catch_image_id_fkey":                                   madeByStaff,
	"page_versions.page_versions_tenant_author_user_id_fkey":                         madeByStaff,
	"promotion_codes.promotion_codes_tenant_created_by_user_id_fkey":                 madeByStaff,
	"royalty_statements.royalty_statements_tenant_closed_by_user_id_fkey":            madeByStaff,
	"series.series_tenant_eye_catch_image_id_fkey":                                   madeByStaff,
	"tenant_api_keys.tenant_api_keys_tenant_created_by_user_id_fkey":                 madeByStaff,

	"store_purchase_intents.store_purchase_intents_tenant_coin_pack_id_fkey": "the console retires a coin pack rather than deleting it, so only deleting its tenant deletes one",
}

const (
	deletedOnlyWithTheTenant = "the parent is the tenant: its deletion scans the table once, and an index on tenant_id alone would cost every write to it for that"
	oneRowPerTenant          = "a tenant has a row or a few in the table"
	madeByStaff              = "staff make the table's rows by hand, so it grows with their work rather than with the tenant's readers"
)

// isNotNullPredicate matches the predicate of an index that is partial on one
// column being set, such as idx_users_tenant_id_icon_image_id. The lookup a
// foreign key's trigger makes names that column with =, which implies it.
var isNotNullPredicate = regexp.MustCompile(`^\(?(\w+) IS NOT NULL\)?$`)

// unindexedCascadingForeignKeys reads the foreign keys in public whose
// deletion action is CASCADE, SET NULL, or SET DEFAULT, and returns those on
// which no valid index serves the lookup the action makes, as
// "table.constraint".
//
// An index serves it when its leading columns are referencing columns and one
// of them is not tenant_id: the referencing column is selective with or
// without the tenant before it, while tenant_id alone leaves every row of the
// tenant to scan. A reference by tenant_id alone is served by an index leading
// with it. A partial index serves it only when its predicate is a referencing
// column being set, because no other predicate follows from the lookup.
func unindexedCascadingForeignKeys(t *testing.T, ctx context.Context, db *sql.DB) []string {
	t.Helper()
	type index struct {
		columns   []string
		predicate string
	}
	indexes := map[string][]index{}
	rows, err := db.QueryContext(ctx, `
		SELECT i.indrelid::regclass::text,
			array_to_string(array(
				SELECT coalesce(a.attname, '')
				FROM generate_series(0, i.indnkeyatts - 1) AS pos(n)
					LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[pos.n]
				ORDER BY pos.n
			), ','),
			coalesce(pg_get_expr(i.indpred, i.indrelid), '')
		FROM pg_index i
			JOIN pg_class c ON c.oid = i.indrelid
		WHERE c.relnamespace = 'public'::regnamespace
			AND i.indisvalid
	`)
	if err != nil {
		t.Fatalf("list the indexes: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var table, columns, predicate string
		if err := rows.Scan(&table, &columns, &predicate); err != nil {
			t.Fatalf("scan an index: %v", err)
		}
		indexes[table] = append(indexes[table], index{columns: strings.Split(columns, ","), predicate: predicate})
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the indexes: %v", err)
	}

	rows, err = db.QueryContext(ctx, `
		SELECT con.conrelid::regclass::text, con.conname,
			array_to_string(array(
				SELECT a.attname
				FROM unnest(con.conkey) AS k(attnum)
					JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
			), ',')
		FROM pg_constraint con
		WHERE con.contype = 'f'
			AND con.connamespace = 'public'::regnamespace
			AND con.confdeltype IN ('c', 'n', 'd')
		ORDER BY 1, 2
	`)
	if err != nil {
		t.Fatalf("list the cascading foreign keys: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var unindexed []string
	foreignKeys := 0
	for rows.Next() {
		var table, constraint, columns string
		if err := rows.Scan(&table, &constraint, &columns); err != nil {
			t.Fatalf("scan a foreign key: %v", err)
		}
		foreignKeys++
		referencing := strings.Split(columns, ",")
		if !slices.ContainsFunc(indexes[table], func(i index) bool {
			return servesLookup(i.columns, i.predicate, referencing)
		}) {
			unindexed = append(unindexed, table+"."+constraint)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the cascading foreign keys: %v", err)
	}
	if foreignKeys == 0 {
		t.Fatal("found no cascading foreign key, want the catalog query to find the ones the migrations create")
	}
	return unindexed
}

// servesLookup reports whether an index on the given key columns, partial on
// predicate when it is not empty, serves the lookup by the referencing columns
// of a foreign key.
func servesLookup(columns []string, predicate string, referencing []string) bool {
	if predicate != "" {
		match := isNotNullPredicate.FindStringSubmatch(predicate)
		if match == nil || !slices.Contains(referencing, match[1]) {
			return false
		}
	}
	leading := 0
	for leading < len(columns) && slices.Contains(referencing, columns[leading]) {
		leading++
	}
	if leading == 0 {
		return false
	}
	if slices.Equal(referencing, []string{"tenant_id"}) {
		return true
	}
	return slices.ContainsFunc(columns[:leading], func(column string) bool { return column != "tenant_id" })
}

// Deleting a parent row makes PostgreSQL find the rows that reference it by
// the foreign key's columns while the parent stays locked, so a foreign key
// whose deletion acts on the rows of a table that grows with the tenant's
// readers needs an index leading with those columns. The catalog is read
// rather than a list of the foreign keys repeated here, so a table a later
// migration adds is held to it too; one the scan is acceptable on is listed in
// unindexedCascadingForeignKeyExemptions with the reason.
func TestDBEveryCascadingForeignKeyIsIndexedOrExempt(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	unindexed := unindexedCascadingForeignKeys(t, ctx, pg.DB)
	for _, foreignKey := range unindexed {
		if _, exempt := unindexedCascadingForeignKeyExemptions[foreignKey]; !exempt {
			t.Errorf("%s: no index leads with its referencing columns, want one, or an entry in unindexedCascadingForeignKeyExemptions saying why the scan is acceptable", foreignKey)
		}
	}
	for foreignKey := range unindexedCascadingForeignKeyExemptions {
		if !slices.Contains(unindexed, foreignKey) {
			t.Errorf("%s is exempt, but it is indexed or no longer exists: remove it from unindexedCascadingForeignKeyExemptions", foreignKey)
		}
	}

	// The check reports the shape a migration could add, and nothing else.
	mustExec(t, ctx, pg.DB, `
		CREATE TABLE cascade_probe (
			tenant_id uuid NOT NULL,
			user_id uuid NOT NULL,
			indexed_user_id uuid,
			tenant_indexed_user_id uuid,
			partially_indexed_user_id uuid,
			FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
			FOREIGN KEY (tenant_id, indexed_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (indexed_user_id),
			FOREIGN KEY (tenant_id, tenant_indexed_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (tenant_indexed_user_id),
			FOREIGN KEY (tenant_id, partially_indexed_user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (partially_indexed_user_id)
		)
	`)
	mustExec(t, ctx, pg.DB, "CREATE INDEX ON cascade_probe (tenant_id, user_id) WHERE user_id IS NULL")
	mustExec(t, ctx, pg.DB, "CREATE INDEX ON cascade_probe (indexed_user_id)")
	mustExec(t, ctx, pg.DB, "CREATE INDEX ON cascade_probe (tenant_id, tenant_indexed_user_id)")
	mustExec(t, ctx, pg.DB, "CREATE INDEX ON cascade_probe (tenant_id, partially_indexed_user_id) WHERE partially_indexed_user_id IS NOT NULL")
	var probed []string
	for _, foreignKey := range unindexedCascadingForeignKeys(t, ctx, pg.DB) {
		if strings.HasPrefix(foreignKey, "cascade_probe.") {
			probed = append(probed, foreignKey)
		}
	}
	if want := []string{"cascade_probe.cascade_probe_tenant_id_user_id_fkey"}; !slices.Equal(probed, want) {
		t.Errorf("unindexed foreign keys of cascade_probe = %v, want %v", probed, want)
	}
}
