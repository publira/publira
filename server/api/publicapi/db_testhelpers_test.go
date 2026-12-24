package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/disposabledomains"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/testutil"
)

// publicDBEnv is a public API server backed by a real PostgreSQL (Testcontainers).
// The handler connects as publira_public, the RLS-bound role the storefront runs
// as, so every row these tests read passes both the handler's own published /
// unpublished filtering and the tenant isolation policies. The sqlmock-based
// tests in this package replay canned rows and can see neither layer.
type publicDBEnv struct {
	Server *httptest.Server
	PG     *testutil.PostgresEnv
}

// newPublicDBEnv starts a server on a database of the test's own. Nothing is
// seeded; tests add tenants through [publicDBEnv.seedTenant].
func newPublicDBEnv(t *testing.T) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvWithGuards(t, openReaderGuards())
}

// newPublicDBEnvWithGuards is newPublicDBEnv for the cases that are about the
// reader flood control itself and need it tight enough to reach.
func newPublicDBEnvWithGuards(t *testing.T, guards readerGuards) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvWith(t, guards, openMailGuard(), nil)
}

// newPublicDBEnvWithMailGuard is newPublicDBEnv for the cases that are about
// the limit on the mail a form causes.
func newPublicDBEnvWithMailGuard(t *testing.T, mail *mailguard.Guard) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvWith(t, openReaderGuards(), mail, nil)
}

// newPublicDBEnvWithLoginGuard is newPublicDBEnv for the cases that are about
// the limit on the passwords tried at sign-in.
func newPublicDBEnvWithLoginGuard(t *testing.T, login *loginguard.Guard) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvWith(t, openReaderGuards(), openMailGuard(), login)
}

// newPublicDBEnvAt is newPublicDBEnv for the cases that are about a calendar
// day: the server's clock is held at now.
func newPublicDBEnvAt(t *testing.T, now time.Time) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvConfigured(t, openReaderGuards(), openMailGuard(), func(api *apiServer, _ *sql.DB) {
		api.now = func() time.Time { return now }
	})
}

// newPublicDBEnvWith starts the server over guards and mail, and over login
// when it is not nil. A nil login keeps openLoginGuard.
func newPublicDBEnvWith(t *testing.T, guards readerGuards, mail *mailguard.Guard, login *loginguard.Guard) *publicDBEnv {
	t.Helper()

	return newPublicDBEnvConfigured(t, guards, mail, func(api *apiServer, _ *sql.DB) {
		if login != nil {
			api.login = login
		}
	})
}

// newPublicDBEnvConfigured starts the server over guards and mail, once
// configure has set whatever else a case is about on it. configure is handed
// the pool the server runs on too.
func newPublicDBEnvConfigured(t *testing.T, guards readerGuards, mail *mailguard.Guard, configure func(*apiServer, *sql.DB)) *publicDBEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPublicDB(t)

	// Secret decryption belongs to the payment flows, which these tests seed
	// around rather than drive. The auth mails are outbox rows the public API
	// writes and never sends, so no SMTP client takes part here.
	//
	// The guards are built here rather than read from the environment: the
	// counters would otherwise be the deployment's shared Redis, where one run
	// of these tests would charge the budget of the next.
	api := newAPIServer(db, dbmodels.New(db), nil, testutil.TokenManager(), nil, slog.Default(), guards, mail, nil)
	api.login = openLoginGuard()
	allowLoopbackDisposableList(api)
	configure(api, db)
	server := httptest.NewServer(handlerFromServer(api))
	t.Cleanup(server.Close)
	return &publicDBEnv{Server: server, PG: pg}
}

// allowLoopbackDisposableList lets api read a disposable-domain list from the
// loopback address httptest serves one on, which the list refuses unless the
// operator allows it, as the E2E stack does.
func allowLoopbackDisposableList(api *apiServer) {
	api.disposable = disposabledomains.New(api.guards.policy, []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}, api.logger)
}

// processReaderAuthRequests does what the worker does with the requests the
// sign-up, password reset, and verification resend forms record, connected as
// the worker's own role. Those forms write nothing else, so a case that asserts
// what they lead to calls this first.
func (e *publicDBEnv) processReaderAuthRequests(t *testing.T) {
	t.Helper()

	cfg := outbox.EmailHandlerConfig{DB: e.PG.OpenOutboxDB(t)}
	e.PG.ProcessPendingOutboxEvents(t, map[string]func(context.Context, dbmodels.OutboxEvent) error{
		outbox.EventTypeReaderSignupRequest:            outbox.NewReaderSignupRequestHandler(cfg),
		outbox.EventTypeReaderPasswordResetRequest:     outbox.NewReaderPasswordResetRequestHandler(cfg),
		outbox.EventTypeReaderEmailVerificationRequest: outbox.NewReaderEmailVerificationRequestHandler(cfg),
	})
}

// openPolicy allows far more than any case that is not about a limit reaches,
// so those cases assert the behaviour they are about rather than the limit they
// happen to sit under. Every case in this package shares one loopback address,
// which is what the per-client and per-origin allowances are keyed on.
func openPolicy() platformpolicy.Policy {
	open := platformpolicy.MinuteDay{PerMinute: 1000, PerDay: 1000}
	openHourly := platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}
	policy := platformpolicy.Defaults()
	policy.PasswordVerification = open
	policy.MailRequestsPerAddress = openHourly
	policy.MailRequestsPerSource = openHourly
	policy.Community.CommentPost = open
	policy.Community.CommentReport = open
	policy.Community.EpisodeRating = open
	policy.Community.ContactMessagePerAccount = openHourly
	policy.Community.ContactMessagePerClient = openHourly
	policy.Community.ViewerPreferencesUpdate = open
	policy.Community.NotificationSettingsUpdate = open
	policy.StorePurchaseConfirmation = open
	policy.WaitFreeTicketUse = open
	policy.LegalPageAgreement = open
	policy.IdentityLink = open
	policy.IconChange = open
	policy.Passkey = open
	policy.SeriesRemainderCheckout = open
	policy.SubscriptionCheckout = open
	policy.CoinPayment = open
	policy.PurchaseCheckout = open
	policy.PromotionCodeAttempt = open
	policy.ContentViewPerClient = open
	policy.PushDevice = open
	policy.Follow = open
	policy.ProfileUpdate = open
	policy.MarkAsRead = open
	policy.ReadingProgress = open
	policy.CommentWithdrawal = open
	policy.PaymentWebhookPerClient = open
	policy.InboundEmailRepliesPerMessage = openHourly
	policy.InboundEmailRepliesPerTenant = openHourly
	policy.DataExport = platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}
	return policy
}

// openReaderGuards is openPolicy over in-process counters.
func openReaderGuards() readerGuards {
	return guardsWith(func(*platformpolicy.Policy) {})
}

// guardsWith is openPolicy with the values a case is about tightened by adjust.
func guardsWith(adjust func(*platformpolicy.Policy)) readerGuards {
	policy := openPolicy()
	adjust(&policy)
	return readerGuards{
		limiter: testutil.Limiter(),
		policy:  platformpolicy.Fixed(policy),
	}
}

// openLoginGuard is openPolicy over in-process counters for the login guard,
// which holds the step-up allowance as well as the sign-in limit: the cases
// that are not about either check passwords on top of a session far more often
// than the built-in step-up limit allows.
func openLoginGuard() *loginguard.Guard {
	return stepUpGuardWith(openPolicy().PasswordVerification)
}

// stepUpGuardWith is openLoginGuard with the step-up allowance at perAccount.
func stepUpGuardWith(perAccount platformpolicy.MinuteDay) *loginguard.Guard {
	policy := openPolicy()
	policy.PasswordVerification = perAccount
	return loginguard.New(testutil.Limiter(), platformpolicy.Fixed(policy), testutil.TokenManager(), nil)
}

// openMailGuard is openReaderGuards for the mail limit: the cases that are not
// about it drive forms that would otherwise spend an allowance meant for a
// person, and every one of them shares this process's loopback address.
func openMailGuard() *mailguard.Guard {
	return mailGuardWith(platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})
}

func (e *publicDBEnv) seedTenant(t *testing.T, publicID, domain, name string) testutil.Tenant {
	t.Helper()
	return e.PG.SeedTenant(t, publicID, domain, name)
}

// seedTwoTenants seeds the pair every cross-tenant case needs. Series, episode
// and user public IDs are unique database-wide, so no two seeds may share one.
func (e *publicDBEnv) seedTwoTenants(t *testing.T) (testutil.Tenant, testutil.Tenant) {
	t.Helper()

	first := e.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	second := e.seedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	return first, second
}

// tenantContext addresses the tenant the way the storefront does: by the tenant
// primary key carried in every request.
func tenantContext(tenant testutil.Tenant) *publirattypesv1.TenantContext {
	return &publirattypesv1.TenantContext{TenantId: tenant.ID.String()}
}

// tokenFor mints the access token the public API issues at login, so a test can
// exercise an authenticated read without driving Login first.
func tokenFor(t *testing.T, tenant testutil.Tenant, user testutil.TenantUser) string {
	t.Helper()

	token, _, err := testutil.TokenManager().Issue(
		user.PublicID,
		auth.AudiencePublic,
		tenant.ID.String(),
		user.Role,
		user.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		t.Fatalf("issue access token for %s: %v", user.PublicID, err)
	}
	return token
}

func (e *publicDBEnv) catalogClient() publirav1connect.CatalogServiceClient {
	return publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) episodeReadClient() publirav1connect.EpisodeReadServiceClient {
	return publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) contentViewClient() publirav1connect.ContentViewServiceClient {
	return publirav1connect.NewContentViewServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) followClient() publirav1connect.FollowServiceClient {
	return publirav1connect.NewFollowServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) ratingClient() publirav1connect.RatingServiceClient {
	return publirav1connect.NewRatingServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) waitFreeClient() publirav1connect.WaitFreeServiceClient {
	return publirav1connect.NewWaitFreeServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) commentClient() publirav1connect.CommentServiceClient {
	return publirav1connect.NewCommentServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) contactClient() publirav1connect.ContactServiceClient {
	return publirav1connect.NewContactServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) purchaseClient() publirav1connect.PurchaseServiceClient {
	return publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) authClient() publirav1connect.AuthServiceClient {
	return publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) notificationClient() publirav1connect.NotificationServiceClient {
	return publirav1connect.NewNotificationServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) pagesClient() publirav1connect.PublicPagesServiceClient {
	return publirav1connect.NewPublicPagesServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) tenantAPIClient() publirav1connect.TenantServiceClient {
	return publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func (e *publicDBEnv) domainClient() publirav1connect.DomainServiceClient {
	return publirav1connect.NewDomainServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

// withTenantConn hands fn a publira_public connection scoped to one tenant, the
// same way the request interceptor scopes handler queries. Use it to look at
// what RLS lets the storefront reach, rather than what a handler chose to return.
func (e *publicDBEnv) withTenantConn(t *testing.T, tenantID uuid.UUID, fn func(ctx context.Context, conn *sql.Conn)) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := e.PG.OpenPublicDB(t)
	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("public conn: %v", err)
	}
	defer conn.Close() //nolint:errcheck

	if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, false)", tenantID.String()); err != nil {
		t.Fatalf("set app.current_tenant_id: %v", err)
	}
	fn(ctx, conn)
}

// bumpCredentialsVersion invalidates every token already handed to the user, the
// way a password reset or an account deletion does.
func (e *publicDBEnv) bumpCredentialsVersion(t *testing.T, user testutil.TenantUser) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.PG.DB).BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: user.TenantID, ID: user.ID}); err != nil {
		t.Fatalf("BumpUserCredentialsVersion %s: %v", user.ID, err)
	}
}

// suspendUser sets the account status the public API must stop honouring.
func (e *publicDBEnv) suspendUser(t *testing.T, user testutil.TenantUser) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(e.PG.DB).UpdateUserStatusByID(ctx, dbmodels.UpdateUserStatusByIDParams{
		TenantID: user.TenantID,
		ID:       user.ID,
		Status:   "suspended",
	}); err != nil {
		t.Fatalf("UpdateUserStatusByID %s: %v", user.ID, err)
	}
}

// countRows runs a counting query on the superuser connection, which bypasses
// RLS, so assertions can look at rows the storefront must not see.
func (e *publicDBEnv) countRows(t *testing.T, query string, args ...any) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int
	if err := e.PG.DB.QueryRowContext(ctx, query, args...).Scan(&count); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return count
}

// mailGuardWith is a mail guard over in-process counters whose mail-request
// limits are the ones given, and whose other values are the built-in defaults.
func mailGuardWith(perAddress, perSource platformpolicy.HourDay) *mailguard.Guard {
	policy := platformpolicy.Defaults()
	policy.MailRequestsPerAddress = perAddress
	policy.MailRequestsPerSource = perSource
	return mailguard.New(testutil.Limiter(), platformpolicy.Fixed(policy), slog.Default())
}

// recordingRequester records the cache invalidations the server's writes owe
// on db, where revalidatedTags reads them back, and sends none of them. It sets
// an environment variable, so a test that uses it cannot run in parallel.
func recordingRequester(t *testing.T, db *sql.DB) *revalidate.Requester {
	t.Helper()

	// The client only has to exist for the requester to record: with no pool
	// to mark a send done on, the requester leaves every send to the worker.
	t.Setenv("PUBLIRA_WEB_STOREFRONT_INTERNAL_URL", "http://127.0.0.1:1")
	client, err := revalidate.NewClient("test-revalidate-token-at-least-32-bytes", slog.Default())
	if err != nil {
		t.Fatalf("revalidate.NewClient: %v", err)
	}
	return revalidate.NewRequester(revalidate.RequesterConfig{
		Client:  client,
		Queries: dbmodels.New(db),
	})
}

// revalidatedTags is every cache tag the tenant's writes have recorded an
// invalidation of.
func (e *publicDBEnv) revalidatedTags(t *testing.T, tenant testutil.Tenant) []string {
	t.Helper()

	rows, err := e.PG.DB.QueryContext(context.Background(),
		`SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`,
		tenant.ID, outbox.EventTypeNextCacheRevalidation,
	)
	if err != nil {
		t.Fatalf("list cache invalidations: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var tags []string
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatalf("scan cache invalidation: %v", err)
		}
		var payload outbox.NextCacheRevalidationPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode cache invalidation: %v", err)
		}
		tags = append(tags, payload.Tags...)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list cache invalidations: %v", err)
	}
	return tags
}

// revalidatedTagCount is how many recorded invalidations name tag. A record
// names each of its tags once, so this counts the writes that owed its drop.
func (e *publicDBEnv) revalidatedTagCount(t *testing.T, tenant testutil.Tenant, tag string) int {
	t.Helper()

	count := 0
	for _, recorded := range e.revalidatedTags(t, tenant) {
		if recorded == tag {
			count++
		}
	}
	return count
}

// requireUUIDv7RowIDs fails unless query, which selects row ids, answers at
// least one and every one is a UUIDv7: a list breaks a tie of its timestamps on
// the id, so a random one would put its row anywhere among them.
func requireUUIDv7RowIDs(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()

	rows, err := db.QueryContext(context.Background(), query, args...)
	if err != nil {
		t.Fatalf("read row ids: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	found := false
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan a row id: %v", err)
		}
		found = true
		if id.Version() != 7 {
			t.Errorf("row id %s is a UUIDv%d, want a UUIDv7", id, id.Version())
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read row ids: %v", err)
	}
	if !found {
		t.Fatalf("no row to check the id of: %s", query)
	}
}
