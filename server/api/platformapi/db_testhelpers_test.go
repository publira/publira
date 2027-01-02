package platformapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

// newDBIntegrationEnv starts an httptest server talking as publira_platform to
// a PostgreSQL database (Testcontainers) of the test's own. Nothing is seeded,
// so tests that need operators or end users seed them through the returned env.
//
// No SMTP anything: the auth mails are outbox_events rows the resident worker
// picks up, so the RPCs under test never resolve settings or dial a server.
func newDBIntegrationEnv(t *testing.T) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()

	return newDBIntegrationEnvWithMailGuard(t, openMailGuard())
}

// newDBIntegrationEnvWithMailGuard is newDBIntegrationEnv for the cases that are
// about the limit on the mail a form causes and need it tight enough to reach.
func newDBIntegrationEnvWithMailGuard(t *testing.T, mail *mailguard.Guard) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()

	return newDBIntegrationEnvWith(t, mail, nil, nil)
}

// newDBIntegrationEnvWithServiceToken is newDBIntegrationEnv for the cases that
// are about a web app calling in with its own credential.
func newDBIntegrationEnvWithServiceToken(t *testing.T, serviceToken *auth.ServiceToken) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()

	return newDBIntegrationEnvWith(t, openMailGuard(), serviceToken, nil)
}

// newDBIntegrationEnvWithLoginGuard is newDBIntegrationEnv for the cases that
// are about the limit on the passwords tried at sign-in.
func newDBIntegrationEnvWithLoginGuard(t *testing.T, login *loginguard.Guard) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()

	return newDBIntegrationEnvWith(t, openMailGuard(), nil, login)
}

// newDBIntegrationEnvWith starts the server, over login when it is not nil. A
// nil login keeps the built-in limits over counters of the server's own. Each
// of configure changes the server before it starts serving.
func newDBIntegrationEnvWith(t *testing.T, mail *mailguard.Guard, serviceToken *auth.ServiceToken, login *loginguard.Guard, configure ...func(*platformServer)) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)

	api := newAPI(db, dbmodels.New(db), slog.Default(), nil, nil, testutil.TokenManager(), nil, mail, nil)
	api.server.serviceToken = serviceToken
	if login != nil {
		api.server.login = login
	}
	for _, configure := range configure {
		configure(api.server)
	}
	server := newPlatformTestServer(handlerFromServer(api.server))
	t.Cleanup(server.Close)
	return server, pg
}

// newDBIntegrationTestServer starts an httptest server on a PostgreSQL database
// (Testcontainers) of the test's own, seeds one platform operator, and returns
// the server with that operator, whose metadata the auth tokens are issued from.
func newDBIntegrationTestServer(t *testing.T) (*httptest.Server, testutil.PlatformOperator) {
	t.Helper()

	server, pg := newDBIntegrationEnv(t)
	return server, pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
}

// newDBIntegrationSuperAdminServer seeds a platform_super_admin, the role every
// operator management RPC requires.
func newDBIntegrationSuperAdminServer(t *testing.T) (*httptest.Server, *testutil.PostgresEnv, testutil.PlatformOperator) {
	t.Helper()

	server, pg := newDBIntegrationEnv(t)
	return server, pg, pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
}

func issueDBIntegrationToken(operator testutil.PlatformOperator) string {
	token, _, err := testutil.TokenManager().Issue(
		operator.PublicID,
		auth.AudiencePlatform,
		"",
		operator.Role,
		operator.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		panic(err)
	}
	return token
}

// platformOutboxToken pulls the link secret out of the queued mail event, which
// is where a confirmation token waits until the worker renders it.
func platformOutboxToken(t *testing.T, pg *testutil.PostgresEnv, eventType, idempotencyKeySuffix string) string {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var payload []byte
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT payload
		FROM outbox_events
		WHERE event_type = $1
			AND idempotency_key LIKE '%' || $2
		ORDER BY id DESC
		LIMIT 1
	`, eventType, idempotencyKeySuffix).Scan(&payload); err != nil {
		t.Fatalf("load %s outbox event: %v", eventType, err)
	}

	var body struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode %s payload: %v", eventType, err)
	}
	if body.Token == "" {
		t.Fatalf("%s payload carries no token", eventType)
	}
	return body.Token
}

// countOutboxEvents counts the queued mail of one kind, which is how a test says
// "and nothing was mailed": the RPCs send no mail themselves.
func countOutboxEvents(t *testing.T, pg *testutil.PostgresEnv, eventType string) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var count int
	if err := pg.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM outbox_events WHERE event_type = $1`, eventType).Scan(&count); err != nil {
		t.Fatalf("count %s outbox events: %v", eventType, err)
	}
	return count
}

// processPasswordResetRequests does what the worker does with the requests the
// password reset form records, connected as the worker's own role. The form
// writes nothing else, so a case that asserts what a reset leads to calls this
// first.
func processPasswordResetRequests(t *testing.T, pg *testutil.PostgresEnv) {
	t.Helper()

	cfg := outbox.HandlerConfig{DB: pg.OpenOutboxDB(t)}
	pg.ProcessPendingOutboxEvents(t, map[string]func(context.Context, dbmodels.OutboxEvent) error{
		outbox.EventTypePlatformPasswordResetRequest: outbox.NewPlatformPasswordResetRequestHandler(cfg),
	})
}

// seedPlatformUserWithoutRole inserts a platform_users row that holds no platform
// role, the shape authentication has to reject.
func seedPlatformUserWithoutRole(t *testing.T, pg *testutil.PostgresEnv, publicID, email, name string) dbmodels.PlatformUser {
	t.Helper()

	passwordHash, err := auth.HashPassword(testutil.SeededPassword)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	user, err := dbmodels.New(pg.DB).CreatePlatformUser(ctx, dbmodels.CreatePlatformUserParams{
		ID:           uuid.Must(uuid.NewV7()),
		PublicID:     publicID,
		Email:        email,
		PasswordHash: passwordHash,
		Name:         name,
	})
	if err != nil {
		t.Fatalf("CreatePlatformUser: %v", err)
	}
	return user
}

func platformUserByPublicID(t *testing.T, pg *testutil.PostgresEnv, publicID string) dbmodels.PlatformUser {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	user, err := dbmodels.New(pg.DB).GetPlatformUserByPublicID(ctx, publicID)
	if err != nil {
		t.Fatalf("GetPlatformUserByPublicID %s: %v", publicID, err)
	}
	return user
}

func seedTenant(t *testing.T, pg *testutil.PostgresEnv, publicID, domain, name string) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tenant, err := dbmodels.New(pg.DB).CreateTenant(ctx, dbmodels.CreateTenantParams{
		ID:               uuid.Must(uuid.NewV7()),
		PublicID:         publicID,
		Domain:           domain,
		AdminDomain:      sql.NullString{String: "admin-" + domain, Valid: true},
		Name:             name,
		Timezone:         tenanttz.Default,
		DefaultLocale:    "ja",
		SupportedLocales: []string{"ja"},
	})
	if err != nil {
		t.Fatalf("CreateTenant %s: %v", publicID, err)
	}
	return tenant.ID
}

// seedEndUser inserts a confirmed user that holds no tenant role, which is what
// the platform console calls an end user.
func seedEndUser(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, publicID, email, name string) dbmodels.User {
	t.Helper()

	passwordHash, err := auth.HashPassword(testutil.SeededPassword)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	user, err := dbmodels.New(pg.DB).CreateUser(ctx, dbmodels.CreateUserParams{
		ID:           uuid.Must(uuid.NewV7()),
		TenantID:     tenantID,
		PublicID:     publicID,
		Email:        email,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
		Name:         name,
	})
	if err != nil {
		t.Fatalf("CreateUser %s: %v", publicID, err)
	}
	user, err = dbmodels.New(pg.DB).UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenantID,
		ID:              user.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	})
	if err != nil {
		t.Fatalf("UpdateUserEmailVerifiedAtByID %s: %v", publicID, err)
	}
	return user
}

// seedTenantMember turns a seeded user into a tenant member; platform end-user
// management must refuse to touch those.
func seedTenantMember(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, userID uuid.UUID, role string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(pg.DB).CreateTenantUserRole(ctx, dbmodels.CreateTenantUserRoleParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: tenantID,
		UserID:   userID,
		Role:     role,
	}); err != nil {
		t.Fatalf("CreateTenantUserRole: %v", err)
	}
}

func userByPublicID(t *testing.T, pg *testutil.PostgresEnv, publicID string) (dbmodels.GetUserByPublicIDAcrossTenantsRow, bool) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	user, err := dbmodels.New(pg.DB).GetUserByPublicIDAcrossTenants(ctx, publicID)
	if err != nil {
		// Only a missing row means "deleted"; anything else would let a broken
		// query pass for a successful deletion.
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetUserByPublicIDAcrossTenantsRow{}, false
		}
		t.Fatalf("GetUserByPublicIDAcrossTenants %s: %v", publicID, err)
	}
	return user, true
}

func countRows(t *testing.T, pg *testutil.PostgresEnv, query string, args ...any) int {
	t.Helper()
	return scanInt(t, pg, query, args...)
}

// scanInt runs a query that yields a single integer on the superuser connection,
// so assertions can look at rows the API never returns.
func scanInt(t *testing.T, pg *testutil.PostgresEnv, query string, args ...any) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var value int
	if err := pg.DB.QueryRowContext(ctx, query, args...).Scan(&value); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return value
}

// refusePlatformAuditEntries makes the writes to platform_audit_logs that meet
// the trigger condition when fail from here on.
func refusePlatformAuditEntries(t *testing.T, pg *testutil.PostgresEnv, when string) {
	t.Helper()

	if _, err := pg.DB.ExecContext(context.Background(), `
		CREATE FUNCTION refuse_platform_audit_log() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'platform_audit_logs refuses the entry';
		END
		$$;
		CREATE TRIGGER refuse_platform_audit_log BEFORE INSERT ON platform_audit_logs
			FOR EACH ROW WHEN (`+when+`) EXECUTE FUNCTION refuse_platform_audit_log();
	`); err != nil {
		t.Fatalf("refuse platform_audit_logs: %v", err)
	}
}
