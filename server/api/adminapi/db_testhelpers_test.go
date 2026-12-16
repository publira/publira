package adminapi

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/creatorroles"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/paymentprovider"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/testutil"
)

// adminDBEnv is an admin API server backed by a real PostgreSQL (Testcontainers).
// The handler connects as publira_admin, the role tenant isolation policies apply
// to, so anything these tests read or write goes through RLS the way production
// does. The sqlmock-based tests in this package cannot see that layer at all.
type adminDBEnv struct {
	Server *httptest.Server
	PG     *testutil.PostgresEnv
	// sessionOnly reaches Server without the step-up token
	// reauthenticatedTransport adds, for the tests of the step-up itself.
	sessionOnly *http.Client
}

// reauthenticatedTransport stands in for an operator who has confirmed it's
// them. A request to one of stepUpProcedures that carries a session and no
// step-up token goes out with one earned on that session, so a test of what
// such an RPC does is not also a test of the re-authentication in front of it.
// A request that names a step-up token of its own is sent as it is.
type reauthenticatedTransport struct {
	base http.RoundTripper
}

func (t reauthenticatedTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if _, stepUp := stepUpProcedures[req.URL.Path]; !stepUp || req.Header.Get(StepUpHeader) != "" {
		return t.base.RoundTrip(req)
	}
	bearer, ok := auth.BearerToken(req.Header.Get("Authorization"))
	if !ok {
		return t.base.RoundTrip(req)
	}
	claims, err := testutil.TokenManager().Verify(bearer, auth.AudienceAdmin)
	if err != nil {
		return t.base.RoundTrip(req)
	}
	sessionID, _, ok := claims.SessionID()
	if !ok {
		return t.base.RoundTrip(req)
	}
	token, _, err := testutil.TokenManager().IssueStepUpToken(claims.Subject, claims.TenantID, sessionID, claims.CredentialsVersion, time.Now())
	if err != nil {
		return nil, err
	}
	req = req.Clone(req.Context())
	req.Header.Set(StepUpHeader, token)
	return t.base.RoundTrip(req)
}

// newAdminDBEnv starts a server on a database of the test's own. Nothing is
// seeded; tests add tenants through [adminDBEnv.seedTenantWithAdmin].
func newAdminDBEnv(t *testing.T) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWithMailGuard(t, openMailGuard())
}

// newAdminDBEnvWithMailGuard is newAdminDBEnv for the cases that are about the
// limit on the mail a form causes and need it tight enough to reach.
func newAdminDBEnvWithMailGuard(t *testing.T, mail *mailguard.Guard) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, mail, nil, nil)
}

// newAdminDBEnvWithStorage is newAdminDBEnv for the cases that are about what
// a handler leaves behind when the object store refuses an upload.
func newAdminDBEnvWithStorage(t *testing.T, provider storage.Provider) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, provider, openMailGuard(), nil, nil)
}

// newAdminDBEnvWithServiceToken is newAdminDBEnv for the cases that are about
// a web app calling in with its own credential.
func newAdminDBEnvWithServiceToken(t *testing.T, serviceToken *auth.ServiceToken) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), serviceToken, nil)
}

// newAdminDBEnvWithLoginGuard is newAdminDBEnv for the cases that are about
// the limit on the passwords tried at sign-in.
func newAdminDBEnvWithLoginGuard(t *testing.T, login *loginguard.Guard) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, login)
}

// newAdminDBEnvWithPaymentProviders is newAdminDBEnv for the cases that call
// a payment provider, which registry points at a fake of its API.
func newAdminDBEnvWithPaymentProviders(t *testing.T, registry *paymentprovider.Registry) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.paymentProviders = registry
	})
}

// newAdminDBEnvWith starts the server, over login when it is not nil. A nil
// login keeps the built-in limits over counters of the server's own. The API
// keys are charged on testutil.Limiter, whose clock never moves. Each of
// configure changes the server before it starts serving.
func newAdminDBEnvWith(t *testing.T, provider storage.Provider, mail *mailguard.Guard, serviceToken *auth.ServiceToken, login *loginguard.Guard, configure ...func(*adminServer)) *adminDBEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenAdminDB(t)

	api, err := newAPI(db, dbmodels.New(db), provider, slog.Default(), newAdminTestEncryptor(t), nil, testutil.TokenManager(), nil, nil, mail)
	if err != nil {
		t.Fatalf("new admin handler: %v", err)
	}
	api.server.serviceToken = serviceToken
	api.server.apiKeyLimiter = testutil.Limiter()
	if login != nil {
		api.server.login = login
	}
	for _, configure := range configure {
		configure(api.server)
	}
	server, sessionOnly := newReauthenticatedServer(t, handlerFromServer(api.server))
	return &adminDBEnv{Server: server, PG: pg, sessionOnly: sessionOnly}
}

// newReauthenticatedServer serves handler to a client whose requests go
// through reauthenticatedTransport, and answers beside it a client that sends
// them as they are.
func newReauthenticatedServer(t *testing.T, handler http.Handler) (*httptest.Server, *http.Client) {
	t.Helper()

	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := server.Client()
	sessionOnly := &http.Client{Transport: client.Transport}
	client.Transport = reauthenticatedTransport{base: client.Transport}
	return server, sessionOnly
}

// adminDBTenant pairs a seeded tenant with the user that signs requests for it.
// That user is the tenant_admin unless a test swaps it via [adminDBTenant.as].
type adminDBTenant struct {
	Tenant testutil.Tenant
	User   testutil.TenantUser
}

// seedTenantWithAdmin seeds one tenant and its tenant_admin. Cross-tenant cases
// call it twice, so every identifier is a parameter rather than a fixed value.
func (e *adminDBEnv) seedTenantWithAdmin(t *testing.T, tenantPublicID, domain, name, userPublicID, email string) adminDBTenant {
	t.Helper()

	tenant := e.PG.SeedTenant(t, tenantPublicID, domain, name)
	admin := e.PG.SeedTenantAdmin(t, tenant.ID, userPublicID, email, name+" Admin")
	return adminDBTenant{Tenant: tenant, User: admin}
}

// leadingCreatorRoleID is the role tenant creation puts first, which is what a
// series credited to one person is credited in. Tests that are about something
// other than the role itself take this one rather than seeding a vocabulary of
// their own.
func (e *adminDBEnv) leadingCreatorRoleID(t *testing.T, tenant adminDBTenant) string {
	t.Helper()
	return e.PG.CreatorRoleByName(t, tenant.Tenant.ID, creatorroles.Defaults[0].Name).ID.String()
}

// creatorCredits builds the credit list for a save from creator IDs, all in
// the tenant's leading role.
func (e *adminDBEnv) creatorCredits(t *testing.T, tenant adminDBTenant, creatorIDs ...string) []*publiraadminv1.SeriesCreatorCredit {
	t.Helper()

	roleID := e.leadingCreatorRoleID(t, tenant)
	credits := make([]*publiraadminv1.SeriesCreatorCredit, 0, len(creatorIDs))
	for _, creatorID := range creatorIDs {
		credits = append(credits, &publiraadminv1.SeriesCreatorCredit{
			CreatorId: creatorID,
			RoleId:    roleID,
		})
	}
	return credits
}

// recordID reads the internal ID of the row of table a test holds by the
// public ID a URL would name it by.
func (e *adminDBEnv) recordID(t *testing.T, table, publicID string) string {
	t.Helper()

	var id string
	if err := e.PG.DB.QueryRowContext(t.Context(), "SELECT id::text FROM "+table+" WHERE public_id = $1", publicID).Scan(&id); err != nil {
		t.Fatalf("read the id of %s %q: %v", table, publicID, err)
	}
	return id
}

func (e *adminDBEnv) seriesID(t *testing.T, publicID string) string {
	t.Helper()
	return e.recordID(t, "series", publicID)
}

func (e *adminDBEnv) episodeID(t *testing.T, publicID string) string {
	t.Helper()
	return e.recordID(t, "episodes", publicID)
}

func (e *adminDBEnv) episodeIDs(t *testing.T, publicIDs []string) []string {
	t.Helper()
	ids := make([]string, 0, len(publicIDs))
	for _, publicID := range publicIDs {
		ids = append(ids, e.episodeID(t, publicID))
	}
	return ids
}

// as signs subsequent requests as another user of the same tenant, which is how
// role-restricted RPCs get exercised from a non-admin seat.
func (a adminDBTenant) as(user testutil.TenantUser) adminDBTenant {
	return adminDBTenant{Tenant: a.Tenant, User: user}
}

// tenantContext addresses the tenant the way the admin console does: by the
// tenant primary key carried in every request.
func (a adminDBTenant) tenantContext() *publirattypesv1.TenantContext {
	return &publirattypesv1.TenantContext{TenantId: a.Tenant.ID.String()}
}

func (a adminDBTenant) token() string {
	token, _, err := testutil.TokenManager().Issue(
		a.User.PublicID,
		auth.AudienceAdmin,
		a.Tenant.ID.String(),
		a.User.Role,
		a.User.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		panic(err)
	}
	return token
}

func (e *adminDBEnv) seriesClient() publiraadminv1connect.AdminSeriesServiceClient {
	return publiraadminv1connect.NewAdminSeriesServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) creatorClient() publiraadminv1connect.AdminCreatorServiceClient {
	return publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) labelClient() publiraadminv1connect.AdminLabelServiceClient {
	return publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) genreClient() publiraadminv1connect.AdminGenreServiceClient {
	return publiraadminv1connect.NewAdminGenreServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) creatorRoleClient() publiraadminv1connect.AdminCreatorRoleServiceClient {
	return publiraadminv1connect.NewAdminCreatorRoleServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) themeClient() publiraadminv1connect.TenantThemeServiceClient {
	return publiraadminv1connect.NewTenantThemeServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) brandMarkClient() publiraadminv1connect.TenantBrandMarkServiceClient {
	return publiraadminv1connect.NewTenantBrandMarkServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) tenantSettingsClient() publiraadminv1connect.TenantSettingsServiceClient {
	return publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) authClient() publiraadminv1connect.AdminAuthServiceClient {
	return publiraadminv1connect.NewAdminAuthServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) auditClient() publiraadminv1connect.AdminAuditLogServiceClient {
	return publiraadminv1connect.NewAdminAuditLogServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) notificationClient() publiraadminv1connect.AdminNotificationServiceClient {
	return publiraadminv1connect.NewAdminNotificationServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) userClient() publiraadminv1connect.AdminUserServiceClient {
	return publiraadminv1connect.NewAdminUserServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *adminDBEnv) commentClient() publiraadminv1connect.AdminCommentServiceClient {
	return publiraadminv1connect.NewAdminCommentServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

// withTenantConn hands fn a publira_admin connection scoped to one tenant, the
// same way the request interceptor scopes handler queries. Use it to look at
// what RLS lets that tenant reach, rather than what a handler chose to return.
func (e *adminDBEnv) withTenantConn(t *testing.T, tenantID uuid.UUID, fn func(ctx context.Context, conn *sql.Conn)) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := e.PG.OpenAdminDB(t)
	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("admin conn: %v", err)
	}
	defer conn.Close() //nolint:errcheck

	if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, false)", tenantID.String()); err != nil {
		t.Fatalf("set app.current_tenant_id: %v", err)
	}
	fn(ctx, conn)
}

// tenantRows reads every row the tenant holds, on the superuser connection:
// its row of tenants and its rows of every table with a tenant_id column, the
// audit log and the outbox among them, keyed by table. Two readings compare
// equal only when nothing of the tenant's was written in between.
func (e *adminDBEnv) tenantRows(t *testing.T, tenantID uuid.UUID) map[string][]string {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var tables string
	if err := e.PG.DB.QueryRowContext(ctx, `
		SELECT string_agg(format('SELECT %L, r::text FROM %I r WHERE tenant_id = $1', c.relname, c.relname), ' UNION ALL ' ORDER BY c.relname)
		FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			JOIN pg_attribute a ON a.attrelid = c.oid
		WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
			AND a.attname = 'tenant_id' AND NOT a.attisdropped
	`).Scan(&tables); err != nil {
		t.Fatalf("list the tables that hold a tenant's rows: %v", err)
	}
	rows, err := e.PG.DB.QueryContext(ctx, "SELECT 'tenants', r::text FROM tenants r WHERE id = $1 UNION ALL "+tables+" ORDER BY 1, 2", tenantID)
	if err != nil {
		t.Fatalf("read the rows of tenant %s: %v", tenantID, err)
	}
	defer rows.Close() //nolint:errcheck

	held := make(map[string][]string)
	for rows.Next() {
		var table, row string
		if err := rows.Scan(&table, &row); err != nil {
			t.Fatalf("scan a row of tenant %s: %v", tenantID, err)
		}
		held[table] = append(held[table], row)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the rows of tenant %s: %v", tenantID, err)
	}
	return held
}

// assertRefusedAcrossTenants makes call, a request that names a record of one
// tenant's on behalf of another, and fails unless it is refused with want and
// leaves every row of tenant's as it was. tenant is the one whose rows the
// request would have written: the owner of the record when another tenant's
// admin names it, the caller when its admin names another tenant's record.
func (e *adminDBEnv) assertRefusedAcrossTenants(t *testing.T, tenant adminDBTenant, want connect.Code, call func() error) {
	t.Helper()

	e.assertLeavesTenantAsItWas(t, tenant, func() {
		if err := call(); connect.CodeOf(err) != want {
			t.Errorf("error = %v, want %v", err, want)
		}
	})
}

// assertLeavesTenantAsItWas makes call and fails unless every row of
// tenant's, the audit log and the outbox included, is as it was before.
func (e *adminDBEnv) assertLeavesTenantAsItWas(t *testing.T, tenant adminDBTenant, call func()) {
	t.Helper()

	before := e.tenantRows(t, tenant.Tenant.ID)
	call()
	after := e.tenantRows(t, tenant.Tenant.ID)
	for table, rows := range after {
		if !slices.Equal(before[table], rows) {
			t.Errorf("rows of %s changed:\nbefore %v\nafter  %v", table, before[table], rows)
		}
	}
	for table, rows := range before {
		if _, ok := after[table]; !ok {
			t.Errorf("rows of %s removed: %v", table, rows)
		}
	}
}

// countRows runs a counting query on the superuser connection, which bypasses
// RLS, so assertions can look at rows the tenant under test must not see.
func (e *adminDBEnv) countRows(t *testing.T, query string, args ...any) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int
	if err := e.PG.DB.QueryRowContext(ctx, query, args...).Scan(&count); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return count
}

// createDBEpisodeWithAPage creates an episode with one page and saves
// scheduledAt on it, the way the console publishes an episode once its pages
// are uploaded: a time that has passed publishes it, a time ahead schedules
// it, and an empty one leaves it a draft. ctx carries the caller's
// credentials.
func (e *adminDBEnv) createDBEpisodeWithAPage(t *testing.T, ctx context.Context, tenant adminDBTenant, seriesID, title, scheduledAt string) *publirattypesv1.Episode {
	t.Helper()

	client := e.seriesClient()
	created, err := client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: seriesID,
		Title:    title,
	})
	if err != nil {
		t.Fatalf("CreateEpisode %q: %v", title, err)
	}
	e.PG.SeedEpisodeImage(t, tenant.Tenant.ID, uuid.MustParse(created.Episode.Id), 1)
	if scheduledAt == "" {
		return created.Episode
	}
	saved, err := client.UpdateEpisodePublishSchedule(ctx, &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      tenant.tenantContext(),
		EpisodeId:   created.Episode.Id,
		ScheduledAt: scheduledAt,
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule %q at %s: %v", title, scheduledAt, err)
	}
	return saved.Episode
}
