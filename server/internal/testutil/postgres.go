// Package testutil provides shared helpers for integration tests that need a real PostgreSQL.
package testutil

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	"github.com/google/uuid"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbmigrate"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/emailaddress"
)

const (
	// Keep the database name aligned with db/seeds/baseline role grants (GRANT CONNECT ON DATABASE publira).
	// Must not be the system database name "postgres" so Snapshot/Restore can work.
	defaultDatabase = "publira"
	defaultUser     = "postgres"
	defaultPassword = "password"

	// The image compose.yaml runs as the database, so a test talks to the server
	// the Dev Container does. CI runs the tests on the other major a release
	// supports through postgresImage. The annotation is what Renovate reads to
	// move it on the branch that moves the compose files.
	// renovate: datasource=docker
	defaultPostgresImage = "postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5"

	// templateDatabase holds the post-migration snapshot that Reset restores
	// and that every database of StartIsolatedPostgres is created from.
	templateDatabase = "publira_template"

	// Every test that runs in parallel holds pools of its own, so the default
	// of 100 connections is used up by a dozen of them at once.
	maxConnections = "500"

	platformDBUser     = "publira_platform"
	platformDBPassword = "platformpass"

	// The admin API role deliberately does not reach every tenant: every
	// statement it runs is filtered by the tenant isolation policies.
	adminDBUser     = "publira_admin"
	adminDBPassword = "adminpass"

	// The public API role is likewise RLS-bound, so a catalog query that forgets
	// its tenant predicate still cannot reach another tenant's rows.
	publicDBUser     = "publira_public"
	publicDBPassword = "publicpass"

	// The ticker role spans every tenant like the platform role, but holds no
	// blanket grant: the seed names the tables it may touch one by one, which is
	// what the tests opening this connection are there to exercise.
	tickerDBUser     = "publira_ticker"
	tickerDBPassword = "tickerpass"

	// The outbox worker's own login. It carries the blanket grant like the API
	// roles, minus the platform console's tables, of which the seed grants back
	// by name the five the mail paths read.
	outboxDBUser     = "publira_outbox"
	outboxDBPassword = "outboxpass"

	// The nightly batches' login. It reads and writes the catalog across every
	// tenant and has no business with the platform console's tables at all.
	contentStatsDBUser     = "publira_content_stats"
	contentStatsDBPassword = "contentstatspass"
)

// SeededPassword is the plaintext behind the password hash of every user seeded
// by this package. Tests that drive a real Login need the cleartext.
const SeededPassword = "password-for-tests-only"

// seededPasswordHash is the one hash every seeded user stores. bcrypt spends
// tens of milliseconds of CPU on each hash by design, and seeding a fresh one
// per user made it the largest share of a database test package's CPU time.
var seededPasswordHash = sync.OnceValues(func() (string, error) {
	return auth.HashPassword(SeededPassword)
})

// PostgresEnv holds a shared Testcontainers PostgreSQL instance prepared with
// migrations and application roles. Prefer [StartPostgres] from tests.
type PostgresEnv struct {
	Container *postgres.PostgresContainer
	// Superuser DSN (sslmode=disable).
	URL string
	// Application (platform API) DSN using publira_platform.
	PlatformURL string
	// Application (admin API) DSN using publira_admin, which is subject to RLS.
	AdminURL string
	// Application (public API) DSN using publira_public, which is subject to RLS.
	PublicURL string
	// Ticker job DSN using publira_ticker, the login that reaches every tenant
	// through per-table grants.
	TickerURL string
	// Outbox worker DSN using publira_outbox.
	OutboxURL string
	// Batch job DSN using publira_content_stats.
	ContentStatsURL string

	// Superuser pool used for setup and seeding.
	DB *sql.DB
}

var (
	sharedMu  sync.Mutex
	sharedEnv *PostgresEnv
	sharedErr error
	// maintenanceDB connects to the postgres database of the shared container,
	// which Reset never drops, to create and drop the isolated databases.
	maintenanceDB *sql.DB
)

// StartPostgres returns a process-wide PostgreSQL environment (container +
// migrations + app roles). Safe to call from multiple tests; the first call
// starts the container. Skips when -short is set or Docker is unavailable.
//
// Between tests, call [PostgresEnv.Reset] so each case sees a clean schema
// (roles and migrations remain; application data is wiped via Snapshot/Restore).
// A test that can run in parallel takes [StartIsolatedPostgres] instead.
func StartPostgres(t *testing.T) *PostgresEnv {
	t.Helper()
	requireDatabaseTestName(t)
	if testing.Short() {
		t.Skip("skipping PostgreSQL integration test in short mode")
	}

	sharedMu.Lock()
	defer sharedMu.Unlock()

	if sharedEnv != nil || sharedErr != nil {
		if sharedErr != nil {
			if isDockerUnavailable(sharedErr) {
				t.Skipf("skipping PostgreSQL integration test: Docker unavailable: %v", sharedErr)
			}
			t.Fatalf("postgres testcontainer: %v", sharedErr)
		}
		return sharedEnv
	}

	env, err := startPostgres(context.Background())
	if err != nil {
		sharedErr = err
		if isDockerUnavailable(err) {
			t.Skipf("skipping PostgreSQL integration test: Docker unavailable: %v", err)
		}
		t.Fatalf("postgres testcontainer: %v", err)
	}
	sharedEnv = env
	return sharedEnv
}

// postgresImage is the image every PostgreSQL container of this package runs:
// PUBLIRA_TEST_POSTGRES_IMAGE when that is set, and otherwise
// defaultPostgresImage.
func postgresImage() string {
	if image := strings.TrimSpace(os.Getenv("PUBLIRA_TEST_POSTGRES_IMAGE")); image != "" {
		return image
	}
	return defaultPostgresImage
}

// StartBarePostgres starts a PostgreSQL container of the test's own, with no
// migration applied and no role of this repository created, which roles being
// cluster-wide makes the shared one unable to stand in for. It returns the
// superuser URL and terminates the container when the test ends.
func StartBarePostgres(t *testing.T) string {
	t.Helper()
	requireDatabaseTestName(t)
	if testing.Short() {
		t.Skip("skipping PostgreSQL integration test in short mode")
	}
	container, err := runPostgres(t.Context())
	if err != nil {
		if isDockerUnavailable(err) {
			t.Skipf("skipping PostgreSQL integration test: Docker unavailable: %v", err)
		}
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := testcontainers.TerminateContainer(container); err != nil {
			t.Errorf("terminate postgres container: %v", err)
		}
	})
	connURL, err := container.ConnectionString(t.Context(), "sslmode=disable")
	if err != nil {
		t.Fatalf("connection string: %v", err)
	}
	return connURL
}

// runPostgres starts a container of postgresImage with the superuser and the
// database this package connects to, adding opts to it.
func runPostgres(ctx context.Context, opts ...testcontainers.ContainerCustomizer) (*postgres.PostgresContainer, error) {
	image := postgresImage()
	opts = append([]testcontainers.ContainerCustomizer{
		postgres.WithDatabase(defaultDatabase),
		postgres.WithUsername(defaultUser),
		postgres.WithPassword(defaultPassword),
		postgres.BasicWaitStrategies(),
	}, opts...)
	return startContainer(ctx, containerStartTimeout, func(ctx context.Context) (*postgres.PostgresContainer, error) {
		container, err := postgres.Run(ctx, image, opts...)
		if err != nil {
			_ = testcontainers.TerminateContainer(container)
			return nil, fmt.Errorf("start postgres container: %w", withPullError(ctx, image, err))
		}
		return container, nil
	})
}

// startPostgres prepares the shared container. Only starting it is attempted
// twice: a migration or a role that fails once fails the same way again.
func startPostgres(ctx context.Context) (*PostgresEnv, error) {
	container, err := runPostgres(
		ctx,
		postgres.WithSQLDriver("pgx"),
		testcontainers.WithCmdArgs("-c", "max_connections="+maxConnections),
	)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()

	connURL, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("connection string: %w", err)
	}

	if err := runMigrations(connURL); err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("migrate: %w", err)
	}

	db, err := sql.Open("pgx", connURL)
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("open db: %w", err)
	}
	configurePool(db)

	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("ping db: %w", err)
	}

	if err := applyAppRoles(ctx, db); err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("apply app roles: %w", err)
	}

	// Snapshot after migrations + roles so Restore returns a clean empty schema.
	// Close connections before snapshot so no session blocks DROP DATABASE.
	if err := db.Close(); err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("close db before snapshot: %w", err)
	}
	if err := container.Snapshot(ctx, postgres.WithSnapshotName(templateDatabase)); err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("snapshot: %w", err)
	}

	db, err = sql.Open("pgx", connURL)
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("reopen db after snapshot: %w", err)
	}
	configurePool(db)

	platformURL, err := appConnectionString(connURL, platformDBUser, platformDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	adminURL, err := appConnectionString(connURL, adminDBUser, adminDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	publicURL, err := appConnectionString(connURL, publicDBUser, publicDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	tickerURL, err := appConnectionString(connURL, tickerDBUser, tickerDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	outboxURL, err := appConnectionString(connURL, outboxDBUser, outboxDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	contentStatsURL, err := appConnectionString(connURL, contentStatsDBUser, contentStatsDBPassword)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	maintenanceURL, err := databaseConnectionString(connURL, "postgres")
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, err
	}
	maintenanceDB, err = sql.Open("pgx", maintenanceURL)
	if err != nil {
		_ = db.Close()
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("open maintenance db: %w", err)
	}

	return &PostgresEnv{
		Container:       container,
		URL:             connURL,
		PlatformURL:     platformURL,
		AdminURL:        adminURL,
		PublicURL:       publicURL,
		TickerURL:       tickerURL,
		OutboxURL:       outboxURL,
		ContentStatsURL: contentStatsURL,
		DB:              db,
	}, nil
}

// Reset restores the database to the post-migration snapshot (no application data).
// Call at the start of each integration test (or in Cleanup) for isolation.
// Do not run tests that call Reset in parallel against the shared env.
func (e *PostgresEnv) Reset(t *testing.T) {
	t.Helper()
	if e == nil {
		t.Fatal("postgres env is nil")
	}
	if e.Container == nil {
		t.Fatal("Reset restores the shared database of StartPostgres; a database of StartIsolatedPostgres starts clean and is the test's own")
	}

	// Drop pooled connections so Restore can recreate the database.
	if e.DB != nil {
		_ = e.DB.Close()
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	if err := e.Container.Restore(ctx); err != nil {
		t.Fatalf("restore postgres snapshot: %v", err)
	}

	db, err := sql.Open("pgx", e.URL)
	if err != nil {
		t.Fatalf("reopen db after restore: %v", err)
	}
	configurePool(db)
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		t.Fatalf("ping db after restore: %v", err)
	}
	e.DB = db
}

// StartIsolatedPostgres returns an environment on a database of the test's
// own, created in the shared container from the post-migration snapshot and
// dropped when the test ends. No other test connects to it, so a test that
// uses nothing else of the container may call t.Parallel. The roles are the
// shared container's, since roles are cluster-wide: a test that changes one
// still runs alone, on [StartPostgres].
func StartIsolatedPostgres(t *testing.T) *PostgresEnv {
	t.Helper()
	shared := StartPostgres(t)

	name := "isolated_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	if _, err := maintenanceDB.ExecContext(ctx, "CREATE DATABASE "+name+" TEMPLATE "+templateDatabase); err != nil {
		t.Fatalf("create database %s: %v", name, err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if _, err := maintenanceDB.ExecContext(ctx, "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Errorf("drop database %s: %v", name, err)
		}
	})

	env := &PostgresEnv{}
	for _, dsn := range []struct {
		shared string
		own    *string
	}{
		{shared.URL, &env.URL},
		{shared.PlatformURL, &env.PlatformURL},
		{shared.AdminURL, &env.AdminURL},
		{shared.PublicURL, &env.PublicURL},
		{shared.TickerURL, &env.TickerURL},
		{shared.OutboxURL, &env.OutboxURL},
		{shared.ContentStatsURL, &env.ContentStatsURL},
	} {
		own, err := databaseConnectionString(dsn.shared, name)
		if err != nil {
			t.Fatal(err)
		}
		*dsn.own = own
	}

	db, err := sql.Open("pgx", env.URL)
	if err != nil {
		t.Fatalf("open database %s: %v", name, err)
	}
	configurePool(db)
	t.Cleanup(func() { _ = db.Close() })
	if err := db.PingContext(ctx); err != nil {
		t.Fatalf("ping database %s: %v", name, err)
	}
	env.DB = db
	return env
}

// CreateEmptyDatabase creates a database no migration has touched in the
// shared container, drops it when the test ends, and returns its superuser URL.
func (e *PostgresEnv) CreateEmptyDatabase(t *testing.T) string {
	t.Helper()
	name := "empty_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := e.DB.ExecContext(t.Context(), "CREATE DATABASE "+name); err != nil {
		t.Fatalf("create database %s: %v", name, err)
	}
	t.Cleanup(func() {
		if _, err := e.DB.ExecContext(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Errorf("drop database %s: %v", name, err)
		}
	})
	u, err := url.Parse(e.URL)
	if err != nil {
		t.Fatalf("parse postgres url: %v", err)
	}
	u.Path = "/" + name
	return u.String()
}

// OpenPlatformDB opens a connection as publira_platform, which reaches every
// tenant.
// The connection is closed via t.Cleanup.
func (e *PostgresEnv) OpenPlatformDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.PlatformURL, platformDBUser)
}

// OpenAdminDB opens a connection as publira_admin, the RLS-bound role the admin
// API runs as. Statements only see rows of the tenant the session set through
// app.current_tenant_id. The connection is closed via t.Cleanup.
func (e *PostgresEnv) OpenAdminDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.AdminURL, adminDBUser)
}

// OpenPublicDB opens a connection as publira_public, the RLS-bound role the
// public API runs as. Like the admin role it only sees rows of the tenant the
// session set through app.current_tenant_id, so a public catalog query is
// filtered by the database as well as by its own WHERE clause. The connection
// is closed via t.Cleanup.
func (e *PostgresEnv) OpenPublicDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.PublicURL, publicDBUser)
}

// OpenTickerDB opens a connection as publira_ticker, the login the three
// ticker jobs run as, which reaches every tenant. Unlike the other app roles it
// holds no blanket table grant, so a job reading a table the seed never named
// fails here rather than in production. The connection is closed via
// t.Cleanup.
func (e *PostgresEnv) OpenTickerDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.TickerURL, tickerDBUser)
}

// OpenOutboxDB opens a connection as publira_outbox, the login the outbox
// worker runs as. It reaches every tenant and owns River's schema, and the platform
// console's tables reach it only through the grants the seed names. The
// connection is closed via t.Cleanup.
func (e *PostgresEnv) OpenOutboxDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.OutboxURL, outboxDBUser)
}

// OpenContentStatsDB opens a connection as publira_content_stats, the login the
// nightly batches run as. The connection is closed via t.Cleanup.
func (e *PostgresEnv) OpenContentStatsDB(t *testing.T) *sql.DB {
	t.Helper()
	return e.openAppDB(t, e.ContentStatsURL, contentStatsDBUser)
}

func (e *PostgresEnv) openAppDB(t *testing.T, dsn, role string) *sql.DB {
	t.Helper()
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatalf("open %s db: %v", role, err)
	}
	db.SetMaxOpenConns(5)
	db.SetMaxIdleConns(2)
	db.SetConnMaxLifetime(time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		t.Fatalf("ping %s db: %v", role, err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

// PlatformOperator is a seeded platform_users row used for authenticated API tests.
type PlatformOperator struct {
	ID                 uuid.UUID
	PublicID           string
	Email              string
	Name               string
	Role               string
	CredentialsVersion int32
}

// SeedPlatformOperator inserts an active platform operator (default role: platform_operator).
// Uses the superuser connection so it works even before app-user grants are exercised.
func (e *PostgresEnv) SeedPlatformOperator(t *testing.T, publicID, email, name string) PlatformOperator {
	t.Helper()
	return e.seedPlatformUser(t, publicID, email, name, auth.RolePlatformOperator)
}

// SeedPlatformSuperAdmin inserts an active platform_super_admin user.
func (e *PostgresEnv) SeedPlatformSuperAdmin(t *testing.T, publicID, email, name string) PlatformOperator {
	t.Helper()
	return e.seedPlatformUser(t, publicID, email, name, auth.RolePlatformSuperAdmin)
}

// SeedPlatformAuditor inserts an active read-only platform_auditor user.
func (e *PostgresEnv) SeedPlatformAuditor(t *testing.T, publicID, email, name string) PlatformOperator {
	t.Helper()
	return e.seedPlatformUser(t, publicID, email, name, auth.RolePlatformAuditor)
}

func (e *PostgresEnv) seedPlatformUser(t *testing.T, publicID, email, name, role string) PlatformOperator {
	t.Helper()
	if e.DB == nil {
		t.Fatal("postgres env db is nil; call Reset first if needed")
	}

	publicID = defaultIfEmpty(publicID, "PLATUSER001")
	// Stored as every path that writes an address stores it, which the
	// database holds it to.
	email = emailaddress.Normalize(defaultIfEmpty(email, "platform@example.com"))
	name = defaultIfEmpty(name, "Platform Operator")

	passwordHash, err := seededPasswordHash()
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}

	userID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}
	roleID, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("uuid: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	queries := dbmodels.New(e.DB)
	user, err := queries.CreatePlatformUser(ctx, dbmodels.CreatePlatformUserParams{
		ID:           userID,
		PublicID:     publicID,
		Email:        email,
		PasswordHash: passwordHash,
		Name:         name,
	})
	if err != nil {
		t.Fatalf("CreatePlatformUser: %v", err)
	}
	if _, err := queries.CreatePlatformUserRole(ctx, dbmodels.CreatePlatformUserRoleParams{
		ID:             roleID,
		PlatformUserID: user.ID,
		Role:           role,
	}); err != nil {
		t.Fatalf("CreatePlatformUserRole: %v", err)
	}

	return PlatformOperator{
		ID:                 user.ID,
		PublicID:           user.PublicID,
		Email:              user.Email,
		Name:               user.Name,
		Role:               role,
		CredentialsVersion: user.CredentialsVersion,
	}
}

func configurePool(db *sql.DB) {
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(time.Minute)
}

// MigrateTo takes the schema to one version of db/migrations, running the
// `down` of every migration applied after it. It is what a test of a
// migration's own effect on data needs: the shared container is migrated to
// the head before any test runs, so the only way to watch a migration act on
// rows that were already there is to take the schema back behind it, seed
// them, and let [PostgresEnv.MigrateUp] apply it again.
func (e *PostgresEnv) MigrateTo(t *testing.T, version uint) {
	t.Helper()

	if err := e.TryMigrateTo(t, version); err != nil {
		t.Fatalf("migrate to version %d: %v", version, err)
	}
}

// TryMigrateTo is [PostgresEnv.MigrateTo] for a test of a migration that
// refuses to run, whose error it returns. As on an install, the schema is then
// recorded dirty at the version of the migration refused.
func (e *PostgresEnv) TryMigrateTo(t *testing.T, version uint) error {
	t.Helper()

	m, err := newMigrate(e.URL)
	if err != nil {
		t.Fatalf("migrate to version %d: %v", version, err)
	}
	defer m.Close() //nolint:errcheck

	if err := m.Migrate(version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

// MigrateUp applies every pending migration, which is how a test that called
// [PostgresEnv.MigrateTo] leaves the schema where the rest of the suite
// expects it.
func (e *PostgresEnv) MigrateUp(t *testing.T) {
	t.Helper()

	m, err := newMigrate(e.URL)
	if err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	defer m.Close() //nolint:errcheck

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatalf("migrate up: %v", err)
	}
}

// MigrateUpWith applies every pending migration of db/migrations together with
// extra, a set of migration files keyed by file name, the way a deployment
// applies a migration that arrived after the seed ran. The schema then records a
// version db/migrations does not have, so call [PostgresEnv.Reset] afterwards.
// What the migrations create reaches no app role until [PostgresEnv.ApplyRoles]
// runs, as on an upgrade until db roles runs.
func (e *PostgresEnv) MigrateUpWith(t *testing.T, extra map[string]string) {
	t.Helper()

	migrationsDir, err := findMigrationsDir()
	if err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	entries, err := os.ReadDir(migrationsDir)
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	dir := t.TempDir()
	for _, entry := range entries {
		if err := os.Symlink(filepath.Join(migrationsDir, entry.Name()), filepath.Join(dir, entry.Name())); err != nil {
			t.Fatalf("link migration %s: %v", entry.Name(), err)
		}
	}
	for name, content := range extra {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatalf("write migration %s: %v", name, err)
		}
	}

	m, err := dbmigrate.New(dir, e.URL)
	if err != nil {
		t.Fatalf("migrate up: %v", err)
	}
	defer m.Close() //nolint:errcheck

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatalf("migrate up: %v", err)
	}
}

// ApplyRoles applies db/seeds/baseline again, the way publiractl db roles does
// on every upgrade right after the migrations, leaving every password as it
// is.
func (e *PostgresEnv) ApplyRoles(t *testing.T) {
	t.Helper()
	dir, err := dbroles.RepoDir()
	if err != nil {
		t.Fatalf("apply roles: %v", err)
	}
	if _, err := dbroles.Apply(t.Context(), e.DB, dir, nil); err != nil {
		t.Fatalf("apply roles: %v", err)
	}
}

func newMigrate(postgresURL string) (*migrate.Migrate, error) {
	migrationsDir, err := findMigrationsDir()
	if err != nil {
		return nil, err
	}
	return dbmigrate.New(migrationsDir, postgresURL)
}

func runMigrations(postgresURL string) error {
	m, err := newMigrate(postgresURL)
	if err != nil {
		return err
	}
	defer m.Close() //nolint:errcheck

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("migrate up: %w", err)
	}
	return nil
}

// applyAppRoles creates the login roles the way publiractl db roles does, with
// the development passwords every URL above connects with.
func applyAppRoles(ctx context.Context, db *sql.DB) error {
	dir, err := dbroles.RepoDir()
	if err != nil {
		return err
	}
	_, err = dbroles.Apply(ctx, db, dir, map[string]string{
		platformDBUser:     platformDBPassword,
		adminDBUser:        adminDBPassword,
		publicDBUser:       publicDBPassword,
		tickerDBUser:       tickerDBPassword,
		outboxDBUser:       outboxDBPassword,
		contentStatsDBUser: contentStatsDBPassword,
	})
	return err
}

func findMigrationsDir() (string, error) {
	return dbmigrate.RepoDir()
}

func appConnectionString(superuserURL, user, password string) (string, error) {
	u, err := url.Parse(superuserURL)
	if err != nil {
		return "", fmt.Errorf("parse postgres url: %w", err)
	}
	u.User = url.UserPassword(user, password)
	return u.String(), nil
}

func databaseConnectionString(dsn, database string) (string, error) {
	u, err := url.Parse(dsn)
	if err != nil {
		return "", fmt.Errorf("parse postgres url: %w", err)
	}
	u.Path = "/" + database
	return u.String(), nil
}

func defaultIfEmpty(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

func isDockerUnavailable(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	// A daemon that answered is running, whatever its answer says: a registry
	// it cannot resolve reads "no such host", as a missing daemon does.
	if strings.Contains(msg, "error response from daemon") {
		return false
	}
	for _, needle := range []string{
		"cannot connect to the docker daemon",
		"permission denied while trying to connect to the docker daemon",
		"is the docker daemon running",
		"docker provider failed",
		"no such host",
	} {
		if strings.Contains(msg, needle) {
			return true
		}
	}
	return false
}
