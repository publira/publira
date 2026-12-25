package testutil

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/lib/pq"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/creatorroles"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/tenanttz"
)

// Tenant is a seeded tenants row. Admin API requests address a tenant by its
// primary key, so tests need the UUID as well as the public ID.
type Tenant struct {
	ID          uuid.UUID
	PublicID    string
	Domain      string
	AdminDomain string
	Name        string
	// DefaultLocale is the locale [SeedTenant] stated for the row, so a test
	// asserting what an API answers names the seeded value rather than a
	// constant of its own.
	DefaultLocale string
	// TimeZone is the IANA zone [SeedTenant] stated for the row. A test whose
	// subject is a calendar boundary — a free window ending at the tenant's own
	// midnight, say — computes that instant in this zone rather than in the
	// zone the test process happens to run in.
	TimeZone string
}

// TenantUser is a seeded users row together with the tenant role it holds.
// Password is always [SeededPassword].
type TenantUser struct {
	ID                 uuid.UUID
	TenantID           uuid.UUID
	PublicID           string
	Email              string
	Name               string
	Role               string
	CredentialsVersion int32
}

// SeedTenant inserts an active tenant, with the creator roles tenant creation
// gives one: a credit names a role, so a tenant without them cannot be
// credited. The admin domain is derived from the domain so two tenants seeded
// with distinct domains never collide on it. Uses the superuser connection,
// which is not subject to RLS.
func (e *PostgresEnv) SeedTenant(t *testing.T, publicID, domain, name string) Tenant {
	t.Helper()
	return e.seedTenant(t, publicID, domain, name, func(ctx context.Context, tx *sql.Tx, params dbmodels.CreateTenantParams) (dbmodels.Tenant, error) {
		// Every locale, as a tenant that predates the choice offers.
		params.SupportedLocales = locale.Supported
		return dbmodels.New(tx).CreateTenant(ctx, params)
	})
}

// SeedTenantOnOlderSchema is [PostgresEnv.SeedTenant] for a test that migrated
// back past a column tenants gained later, such as supported_locales or
// image_domain. The generated CreateTenant names every column tenants has on
// the newest schema, so the row is inserted by hand with the columns it has had
// since the initial schema instead, and with every locale in supported_locales,
// as SeedTenant writes it, on a schema that already has that column.
func (e *PostgresEnv) SeedTenantOnOlderSchema(t *testing.T, publicID, domain, name string) Tenant {
	t.Helper()
	return e.seedTenant(t, publicID, domain, name, func(ctx context.Context, tx *sql.Tx, params dbmodels.CreateTenantParams) (dbmodels.Tenant, error) {
		tenant := dbmodels.Tenant{ID: params.ID, PublicID: params.PublicID, Domain: params.Domain, AdminDomain: params.AdminDomain, Name: params.Name}
		var hasSupportedLocales bool
		if err := tx.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'supported_locales'
			)
		`).Scan(&hasSupportedLocales); err != nil {
			return tenant, err
		}
		insert := `
			INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, timezone, default_locale)
			VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)
			RETURNING timezone, default_locale
		`
		if hasSupportedLocales {
			insert = `
				INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, timezone, default_locale, supported_locales)
				VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8::text[])
				RETURNING timezone, default_locale
			`
		}
		args := []any{params.ID, params.PublicID, params.Domain, params.AdminDomain, params.Name, params.Timezone, params.DefaultLocale}
		if hasSupportedLocales {
			args = append(args, pq.Array(locale.Supported))
		}
		err := tx.QueryRowContext(ctx, insert, args...).Scan(&tenant.Timezone, &tenant.DefaultLocale)
		return tenant, err
	})
}

func (e *PostgresEnv) seedTenant(
	t *testing.T,
	publicID, domain, name string,
	insert func(ctx context.Context, tx *sql.Tx, params dbmodels.CreateTenantParams) (dbmodels.Tenant, error),
) Tenant {
	t.Helper()
	if e.DB == nil {
		t.Fatal("postgres env db is nil; call Reset first if needed")
	}

	publicID = defaultIfEmpty(publicID, "TENANT001")
	domain = defaultIfEmpty(domain, "tenant.example.com")
	name = defaultIfEmpty(name, "Tenant")
	adminDomain := "admin-" + domain

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	tx, err := e.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin seed tenant %s: %v", publicID, err)
	}
	defer tx.Rollback() //nolint:errcheck

	tenant, err := insert(ctx, tx, dbmodels.CreateTenantParams{
		ID:            uuid.Must(uuid.NewV7()),
		PublicID:      publicID,
		Domain:        domain,
		AdminDomain:   sql.NullString{String: adminDomain, Valid: true},
		Name:          name,
		Timezone:      tenanttz.Default,
		DefaultLocale: "ja",
	})
	if err != nil {
		t.Fatalf("CreateTenant %s: %v", publicID, err)
	}
	if err := creatorroles.CreateDefaults(ctx, tx, tenant.ID); err != nil {
		t.Fatalf("creatorroles.CreateDefaults %s: %v", publicID, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit seed tenant %s: %v", publicID, err)
	}

	return Tenant{
		ID:            tenant.ID,
		PublicID:      tenant.PublicID,
		Domain:        tenant.Domain,
		AdminDomain:   adminDomain,
		Name:          tenant.Name,
		DefaultLocale: tenant.DefaultLocale,
		TimeZone:      tenant.Timezone,
	}
}

// SetTenantStatus moves the tenant to status, the way SuspendTenant and
// ResumeTenant do, without the audit entry they file.
func (e *PostgresEnv) SetTenantStatus(t *testing.T, tenantID uuid.UUID, status string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.DB).UpdateTenantStatus(ctx, dbmodels.UpdateTenantStatusParams{ID: tenantID, Status: status}); err != nil {
		t.Fatalf("UpdateTenantStatus %s %s: %v", tenantID, status, err)
	}
}

// SeedTenantAdmin inserts an active user holding the tenant_admin role, the
// account the admin console signs in as.
func (e *PostgresEnv) SeedTenantAdmin(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()
	return e.SeedTenantUser(t, tenantID, publicID, email, name, auth.RoleTenantAdmin)
}

// SeedEndUser inserts a member of the tenant's public site: an active user with
// a verified address and no tenant role, which is the only shape the public API
// lets sign in. It is the state a sign-up leaves once its confirmation link is
// followed, so its password is not proven: whoever filled in the form chose it.
func (e *PostgresEnv) SeedEndUser(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()

	user := e.seedUser(t, tenantID, publicID, email, name)
	e.markUserVerified(t, tenantID, user.ID)
	return user
}

// SeedEndUserOnOlderSchema is [PostgresEnv.SeedEndUser] for a test that
// migrated back past a column users gained later, such as password_proven_at.
// The generated CreateUser names every column users has on the newest schema,
// so the row is inserted by hand with the columns it has had since the initial
// schema instead.
func (e *PostgresEnv) SeedEndUserOnOlderSchema(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()

	passwordHash, err := seededPasswordHash()
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	user := TenantUser{ID: uuid.Must(uuid.NewV7()), TenantID: tenantID, PublicID: publicID, Email: email, Name: name}
	if err := e.DB.QueryRowContext(ctx, `
		INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, email_verified_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW())
		RETURNING credentials_version
	`, user.ID, tenantID, publicID, email, passwordHash, name).Scan(&user.CredentialsVersion); err != nil {
		t.Fatalf("insert user %s on an older schema: %v", publicID, err)
	}
	return user
}

// SeedProvenEndUser inserts the account [PostgresEnv.SeedEndUser] does, with
// its password set by a proven holder of the address, as a password reset
// through the mailed link leaves it.
func (e *PostgresEnv) SeedProvenEndUser(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()

	user := e.SeedEndUser(t, tenantID, publicID, email, name)
	e.markPasswordProven(t, tenantID, user.ID)
	return user
}

// SeedUnverifiedEndUser inserts the state signup leaves behind before the
// address is confirmed: inactive, with email_verified_at still null.
func (e *PostgresEnv) SeedUnverifiedEndUser(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()

	user := e.seedUser(t, tenantID, publicID, email, name)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.DB).UpdateUserStatusByID(ctx, dbmodels.UpdateUserStatusByIDParams{
		TenantID: tenantID,
		ID:       user.ID,
		Status:   "inactive",
	}); err != nil {
		t.Fatalf("UpdateUserStatusByID %s: %v", publicID, err)
	}
	return user
}

func (e *PostgresEnv) markUserVerified(t *testing.T, tenantID, userID uuid.UUID) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.DB).UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenantID,
		ID:              userID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		t.Fatalf("UpdateUserEmailVerifiedAtByID %s: %v", userID, err)
	}
}

// markPasswordProven records the account's password as set by a proven holder
// of its address, through the query a password reset writes it with.
func (e *PostgresEnv) markPasswordProven(t *testing.T, tenantID, userID uuid.UUID) {
	t.Helper()

	passwordHash, err := seededPasswordHash()
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.DB).ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{
		TenantID:     tenantID,
		ID:           userID,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
	}); err != nil {
		t.Fatalf("ResetUserPasswordHashByID %s: %v", userID, err)
	}
}

// SeedTenantUser inserts an active user in the tenant with a verified address
// and a proven password, the shape every way of giving a console role leaves,
// and grants it one tenant role (tenant_admin / tenant_editor /
// tenant_auditor).
func (e *PostgresEnv) SeedTenantUser(t *testing.T, tenantID uuid.UUID, publicID, email, name, role string) TenantUser {
	t.Helper()

	user := e.seedUser(t, tenantID, publicID, email, name)
	e.markUserVerified(t, tenantID, user.ID)
	e.markPasswordProven(t, tenantID, user.ID)
	e.SeedTenantUserRole(t, tenantID, user.ID, role)

	user.Role = role
	return user
}

// SetUserStatus moves an account to one of the three statuses users.status
// accepts: active, suspended, or inactive.
func (e *PostgresEnv) SetUserStatus(t *testing.T, userID uuid.UUID, status string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := e.DB.ExecContext(ctx, `UPDATE users SET status = $2 WHERE id = $1`, userID, status); err != nil {
		t.Fatalf("set status %s for %s: %v", status, userID, err)
	}
}

// SeedTenantUserRole grants an existing account one of the three staff roles
// in tenant_user_roles, the only strings the table accepts.
func (e *PostgresEnv) SeedTenantUserRole(t *testing.T, tenantID, userID uuid.UUID, role string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := dbmodels.New(e.DB).CreateTenantUserRole(ctx, dbmodels.CreateTenantUserRoleParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: tenantID,
		UserID:   userID,
		Role:     role,
	}); err != nil {
		t.Fatalf("CreateTenantUserRole %s for %s: %v", role, userID, err)
	}
}

// seedUser inserts the users row shared by every kind of account in a tenant.
// The caller decides what the account is by what it adds on top: a tenant role,
// a verified address, or neither.
func (e *PostgresEnv) seedUser(t *testing.T, tenantID uuid.UUID, publicID, email, name string) TenantUser {
	t.Helper()
	if e.DB == nil {
		t.Fatal("postgres env db is nil; call Reset first if needed")
	}

	publicID = defaultIfEmpty(publicID, "TENANTUSER01")
	// Stored as every path that writes an address stores it, which the
	// database holds it to.
	email = emailaddress.Normalize(defaultIfEmpty(email, "admin@example.com"))
	name = defaultIfEmpty(name, "Tenant Admin")

	passwordHash, err := seededPasswordHash()
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	user, err := dbmodels.New(e.DB).CreateUser(ctx, dbmodels.CreateUserParams{
		ID:           uuid.Must(uuid.NewV7()),
		TenantID:     uuid.NullUUID{UUID: tenantID, Valid: true},
		PublicID:     publicID,
		Email:        email,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
		Name:         name,
	})
	if err != nil {
		t.Fatalf("CreateUser %s: %v", publicID, err)
	}

	return TenantUser{
		ID:                 user.ID,
		TenantID:           tenantID,
		PublicID:           user.PublicID,
		Email:              user.Email,
		Name:               user.Name,
		CredentialsVersion: user.CredentialsVersion,
	}
}
