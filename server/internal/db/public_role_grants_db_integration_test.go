package dbtest

import (
	"context"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// publicRoleWrites is every write publira_public holds, by table: what a
// reader's own requests write, and the rows the storefront locks. RLS confines
// the storefront to its own tenant, which is exactly the tenant whose staff,
// keys, credentials, and settings the tenant console keeps, so the grant is
// what keeps a storefront connection off those. A table missing here is one
// the storefront cannot write, and the baseline seed names the same list.
var publicRoleWrites = map[string]string{
	"access_tickets":                 "INSERT",
	"announcement_reads":             "INSERT, UPDATE",
	"audit_logs":                     "INSERT",
	"coin_grants":                    "INSERT, UPDATE",
	"coin_pack_purchases":            "INSERT",
	"coin_spend_allocations":         "INSERT",
	"coin_transactions":              "INSERT",
	"contact_message_entries":        "INSERT",
	"contact_messages":               "INSERT, UPDATE (handled_at, handled_by)",
	"content_events":                 "INSERT",
	"creator_follows":                "INSERT, DELETE",
	"episode_comment_reports":        "INSERT",
	"episode_comments":               "INSERT, UPDATE",
	"episode_follows":                "INSERT, DELETE",
	"episode_ratings":                "INSERT, UPDATE",
	"episode_reading_positions":      "INSERT, UPDATE, DELETE",
	"episode_reads":                  "INSERT, UPDATE, DELETE",
	"expired_checkouts":              "INSERT, UPDATE",
	"expired_coin_pack_checkouts":    "INSERT, UPDATE",
	"expired_volume_checkouts":       "INSERT, UPDATE",
	"notification_email_deliveries":  "UPDATE (bounced_at, complained_at)",
	"notification_reads":             "INSERT, UPDATE",
	"outbox_events":                  "INSERT, UPDATE",
	"payment_checkouts":              "INSERT, UPDATE",
	"promotion_code_holds":           "INSERT, UPDATE, DELETE",
	"promotion_code_checkout_holds":  "INSERT, UPDATE",
	"promotion_code_redemptions":     "INSERT",
	"purchases":                      "INSERT, UPDATE",
	"removed_episode_reads":          "INSERT",
	"series_bundle_episodes":         "INSERT",
	"series_bundles":                 "INSERT, UPDATE",
	"series_follows":                 "INSERT, DELETE",
	"sign_in_nonces":                 "INSERT, DELETE",
	"store_purchase_intents":         "INSERT, UPDATE",
	"store_subscription_intents":     "INSERT, UPDATE",
	"subscription_checkouts":         "INSERT, UPDATE",
	"subscription_payments":          "INSERT, UPDATE",
	"subscriptions":                  "INSERT, UPDATE",
	"tenant_coin_config":             "UPDATE (tenant_id)",
	"tenant_coin_packs":              "UPDATE (first_sold_at)",
	"tenants":                        "UPDATE (id)",
	"unapplied_disputes":             "INSERT, UPDATE, DELETE",
	"unapplied_refunds":              "INSERT, UPDATE, DELETE",
	"unapplied_store_refunds":        "INSERT, UPDATE, DELETE",
	"user_data_exports":              "INSERT",
	"user_email_change_tokens":       "INSERT, UPDATE, DELETE",
	"user_email_verification_tokens": "UPDATE",
	"user_identities":                "INSERT, DELETE",
	"user_image_variants":            "INSERT",
	"user_images":                    "INSERT",
	"user_mfa_lockouts":              "INSERT, UPDATE, DELETE",
	"user_mfa_recovery_codes":        "INSERT, UPDATE, DELETE",
	"user_mfa_totp":                  "INSERT, UPDATE, DELETE",
	"user_mfa_used_challenges":       "INSERT",
	"user_notification_settings":     "INSERT, UPDATE",
	"user_page_consents":             "INSERT, DELETE",
	"user_password_reset_tokens":     "UPDATE, DELETE",
	"user_push_devices":              "INSERT, UPDATE, DELETE",
	"user_signed_out_sessions":       "INSERT",
	"user_viewer_preferences":        "INSERT, UPDATE",
	"user_webauthn_ceremonies":       "INSERT, DELETE",
	"user_webauthn_credentials":      "INSERT, UPDATE, DELETE",
	"users":                          "INSERT, UPDATE, DELETE",
	"volume_purchase_episodes":       "INSERT",
	"wait_free_ticket_states":        "INSERT, UPDATE",
	"webhook_deliveries":             "INSERT",
}

// The writes are read out of the catalog rather than probed table by table,
// so a table a later migration adds is checked the day it lands, and a grant
// that widens the storefront's reach fails here until the list above says so.
func TestDBPublicRoleWritesOnlyTheTablesNamedForIt(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	rows, err := pg.DB.QueryContext(ctx, `
		SELECT c.relname,
			concat_ws(', ',
				CASE
					WHEN has_table_privilege('publira_public', c.oid, 'INSERT') THEN 'INSERT'
					WHEN cols.inserts IS NOT NULL THEN 'INSERT (' || cols.inserts || ')'
				END,
				CASE
					WHEN has_table_privilege('publira_public', c.oid, 'UPDATE') THEN 'UPDATE'
					WHEN cols.updates IS NOT NULL THEN 'UPDATE (' || cols.updates || ')'
				END,
				CASE WHEN has_table_privilege('publira_public', c.oid, 'DELETE') THEN 'DELETE' END,
				CASE WHEN has_table_privilege('publira_public', c.oid, 'TRUNCATE') THEN 'TRUNCATE' END,
				CASE WHEN has_table_privilege('publira_public', c.oid, 'REFERENCES') THEN 'REFERENCES' END,
				CASE WHEN has_table_privilege('publira_public', c.oid, 'TRIGGER') THEN 'TRIGGER' END
			)
		FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			CROSS JOIN LATERAL (
				SELECT string_agg(a.attname, ', ' ORDER BY a.attnum)
						FILTER (WHERE has_column_privilege('publira_public', c.oid, a.attnum, 'INSERT')) AS inserts,
					string_agg(a.attname, ', ' ORDER BY a.attnum)
						FILTER (WHERE has_column_privilege('publira_public', c.oid, a.attnum, 'UPDATE')) AS updates
				FROM pg_attribute a
				WHERE a.attrelid = c.oid
					AND a.attnum > 0
					AND NOT a.attisdropped
			) cols
		WHERE n.nspname = 'public'
			AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
	`)
	if err != nil {
		t.Fatalf("read the storefront role's privileges: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	got := map[string]string{}
	for rows.Next() {
		var table, writes string
		if err := rows.Scan(&table, &writes); err != nil {
			t.Fatal(err)
		}
		if writes != "" {
			got[table] = writes
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}

	for _, table := range slices.Sorted(maps.Keys(got)) {
		if want, ok := publicRoleWrites[table]; !ok {
			t.Errorf("publira_public holds %s on %s, which the storefront is not granted", got[table], table)
		} else if got[table] != want {
			t.Errorf("publira_public holds %s on %s, want %s", got[table], table, want)
		}
	}
	for _, table := range slices.Sorted(maps.Keys(publicRoleWrites)) {
		if _, ok := got[table]; !ok {
			t.Errorf("publira_public holds no write on %s, want %s", table, publicRoleWrites[table])
		}
	}
}

// The tables the tenant console keeps are the storefront tenant's own rows, so
// a write to one is refused by the grant itself, before any policy is asked.
func TestDBPublicRoleCannotWriteWhatTheTenantConsoleKeeps(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	public := pg.OpenPublicDB(t)
	for _, table := range []string{
		"tenant_user_roles",
		"tenant_api_keys",
		"tenant_webhook_endpoints",
		"tenant_payment_config",
		"tenant_payment_providers",
		"tenant_smtp_config",
		"tenant_admin_invitations",
		"tenant_config",
		"tenant_themes",
	} {
		assertRefused(t, ctx, public, "publira_public", "DELETE FROM "+table)
	}
}
