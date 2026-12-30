package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/testutil"
)

// Neither column has a default, so an insert that says nothing about
// the language cannot succeed. That is what keeps a row from quietly landing on
// one locale.
func TestDBDefaultLocaleColumnsHaveNoDefault(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	_, err = pg.DB.ExecContext(ctx, `
		INSERT INTO tenants (id, public_id, domain, admin_domain, name, status)
		VALUES ($1, 'NoLocaleAAA1', 'no-locale.example.com', 'admin-no-locale.example.com', 'No Locale', 'active')
	`, tenantID)
	if !isNotNullViolation(err) || columnName(err) != "default_locale" {
		t.Fatalf("tenants insert without default_locale error = %v (%s), want not_null_violation of default_locale", err, columnName(err))
	}

	_, err = pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone) VALUES (TRUE, 'UTC')
	`)
	if !isNotNullViolation(err) || columnName(err) != "default_locale" {
		t.Fatalf("platform_config insert without default_locale error = %v (%s), want not_null_violation of default_locale", err, columnName(err))
	}
}

// The DB stops at "some language was named": the allow-list of supported codes
// lives in server/internal/locale, generated from locales/index.json, so
// repeating it as a CHECK here would be a second copy to widen by hand every
// time a locale is added.
//
// Both columns carry their own constraint, so both are exercised: dropping
// either one has to fail here.
func TestDBDefaultLocaleColumnsRejectBlankValues(t *testing.T) {
	t.Parallel()

	tables := []struct {
		name  string
		write func(ctx context.Context, db *sql.DB, defaultLocale string) error
	}{
		{name: "tenants", write: insertTenantWithLocale},
		{name: "platform_config", write: upsertPlatformConfigWithLocale},
	}

	for _, tt := range tables {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			pg := testutil.StartIsolatedPostgres(t)

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			for _, supported := range locale.Supported {
				if err := tt.write(ctx, pg.DB, supported); err != nil {
					t.Fatalf("%s write with supported locale %q: %v", tt.name, supported, err)
				}
			}

			for _, blank := range []string{"", "   "} {
				err := tt.write(ctx, pg.DB, blank)
				if want := tt.name + "_default_locale_not_blank_check"; !isCheckViolation(err) || checkName(err) != want {
					t.Fatalf("%s write with blank locale %q error = %v (%s), want %s", tt.name, blank, err, checkName(err), want)
				}
			}
		})
	}
}

// The slug comes from the tail of the UUID rather than its head: a v7 opens
// with a millisecond timestamp, so two rows written inside the same millisecond
// would share a prefix and collide on tenants_admin_domain_key. Hexadecimal
// keeps it usable as a domain label, which a case-sensitive public ID is not.
func insertTenantWithLocale(ctx context.Context, db *sql.DB, defaultLocale string) error {
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}
	hex := strings.ReplaceAll(id.String(), "-", "")
	slug := hex[len(hex)-12:]
	_, err = db.ExecContext(ctx, `
		INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, default_locale, supported_locales)
		VALUES ($1, $2, $3, $4, 'Locale Tenant', 'active', $5, ARRAY[$5])
	`, id, slug, slug+".example.com", "admin-"+slug+".example.com", defaultLocale)
	return err
}

// platform_config holds a single row keyed on `singleton`, so repeated writes
// go through the same upsert the application uses.
func upsertPlatformConfigWithLocale(ctx context.Context, db *sql.DB, defaultLocale string) error {
	_, err := db.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone, default_locale)
		VALUES (TRUE, 'UTC', $1)
		ON CONFLICT (singleton) DO UPDATE SET default_locale = EXCLUDED.default_locale
	`, defaultLocale)
	return err
}

func isNotNullViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23502"
	}
	// Drivers may wrap; fall back to message inspection.
	return err != nil && strings.Contains(err.Error(), "violates not-null constraint")
}

// columnName is checkName for a NOT NULL refusal, which PostgreSQL reports by
// its column rather than by a constraint name.
func columnName(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.ColumnName
	}
	return ""
}
