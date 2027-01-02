package platformapi

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

// newSetupEnv starts the server with the platform service token, which the
// Platform Console's setup screen creates the first operator with.
func newSetupEnv(t *testing.T) (*httptest.Server, *testutil.PostgresEnv) {
	t.Helper()
	return newDBIntegrationEnvWithServiceToken(t, testutil.ServiceToken(t, testPlatformServiceToken))
}

// withSetupToken carries the platform service token, as the setup screen's call
// does.
func withSetupToken(ctx context.Context) context.Context {
	return testutil.WithBearer(ctx, testPlatformServiceToken)
}

// Whoever reaches the server first would otherwise claim the platform, so
// creating the first operator is refused to whoever lacks the platform service
// token, before the handler runs:
// no bearer, another bearer, an operator's access token, or any bearer on a
// server given no token at all. Whether setup is complete stays readable to
// anyone, since the setup screen asks it before anyone has signed in.
func TestDBCreateInitialUserTakesTheWebServiceTokenAlone(t *testing.T) {
	t.Parallel()

	request := &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}
	operatorToken, _, err := testutil.TokenManager().Issue("PLATADMIN001", auth.AudiencePlatform, "", auth.RolePlatformSuperAdmin, 0, time.Now())
	if err != nil {
		t.Fatalf("issue an operator token: %v", err)
	}
	for name, tc := range map[string]struct {
		configured *auth.ServiceToken
		ctx        context.Context
	}{
		"no bearer":                  {testutil.ServiceToken(t, testPlatformServiceToken), context.Background()},
		"a different token":          {testutil.ServiceToken(t, testPlatformServiceToken), testutil.WithBearer(context.Background(), "not-"+testPlatformServiceToken)},
		"an operator's access token": {testutil.ServiceToken(t, testPlatformServiceToken), testutil.WithBearer(context.Background(), operatorToken)},
		"a server with no token":     {nil, withSetupToken(context.Background())},
	} {
		t.Run(name, func(t *testing.T) {
			ts, pg := newDBIntegrationEnvWithServiceToken(t, tc.configured)
			setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

			if _, err := setup.CreateInitialUser(tc.ctx, request); connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Fatalf("CreateInitialUser code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
			}
			if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 0 {
				t.Fatalf("platform_users rows = %d, want the refused setup to add none", got)
			}
			status, err := setup.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
			if err != nil {
				t.Fatalf("CheckSetupStatus: %v", err)
			}
			if status.SetupCompleted {
				t.Fatal("setup_completed = true after a refused setup, want false")
			}
		})
	}
}

func TestDBInitialSetupCreatesLoginableSuperAdmin(t *testing.T) {
	t.Parallel()

	ts, _ := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	status, err := setup.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	if status.SetupCompleted {
		t.Fatal("setup_completed = true on an empty database, want false")
	}

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	status, err = setup.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus after setup: %v", err)
	}
	if !status.SetupCompleted {
		t.Fatal("setup_completed = false after the initial user was created, want true")
	}

	// The role row has to be committed with the user, otherwise the account exists
	// but cannot authenticate.
	loginResp, err := authClient.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "initial-admin@example.com",
		Password: "initial-admin-password",
	})
	if err != nil {
		t.Fatalf("Login as the initial user: %v", err)
	}
	if loginResp.User.Role != auth.RolePlatformSuperAdmin {
		t.Fatalf("role = %q, want %s", loginResp.User.Role, auth.RolePlatformSuperAdmin)
	}

	me, err := authClient.GetMe(
		testutil.WithBearer(context.Background(), loginResp.AccessToken.Token),
		&publiraplatformv1.PlatformAuthServiceGetMeRequest{},
	)
	if err != nil {
		t.Fatalf("GetMe with the login token: %v", err)
	}
	if me.User.PublicId != loginResp.User.PublicId {
		t.Fatalf("GetMe public_id = %q, want %q", me.User.PublicId, loginResp.User.PublicId)
	}
}

func TestDBCreateInitialUserRejectsSecondSetup(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Second Admin",
		Email:         "second-admin@example.com",
		Password:      "second-admin-password",
		DefaultLocale: "en",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateInitialUser code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want the rejected setup to leave 1", got)
	}
}

// Setup completion is decided by the platform_users count, so even a row that
// carries no platform role closes the setup endpoint.
func TestDBCreateInitialUserRejectsWhenRolelessPlatformUserExists(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	seedPlatformUserWithoutRole(t, pg, "PLATNOROLE01", "no-role@example.com", "No Role")

	_, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateInitialUser code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want the rejected setup to add none", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_roles"); got != 0 {
		t.Fatalf("platform_user_roles rows = %d, want 0", got)
	}
}

// A platform user carrying no platform role cannot be authenticated even though
// the credentials themselves are valid.
func TestDBLoginRejectsPlatformUserWithoutRole(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	seedPlatformUserWithoutRole(t, pg, "PLATNOROLE01", "no-role@example.com", "No Role")
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := authClient.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "no-role@example.com",
		Password: testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// The locale and the currency the operator picks on the setup screen are the
// platform defaults from the moment setup finishes, so the console has a
// language to render in before anyone opens the settings screen, and no tenant
// starts selling in a currency nobody chose.
func TestDBInitialSetupSavesTheChosenDefaults(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	settings := publiraplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Initial Admin",
		Email:           "initial-admin@example.com",
		Password:        "initial-admin-password",
		DefaultLocale:   "en",
		DefaultCurrency: "EUR",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_config WHERE default_locale = 'en' AND default_currency = 'EUR'`); got != 1 {
		t.Fatalf("platform_config rows with default_locale = en and default_currency = EUR: %d, want 1", got)
	}

	loginResp, err := authClient.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "initial-admin@example.com",
		Password: "initial-admin-password",
	})
	if err != nil {
		t.Fatalf("Login as the initial user: %v", err)
	}

	resp, err := settings.GetPlatformSettings(
		testutil.WithBearer(context.Background(), loginResp.AccessToken.Token),
		&publiraplatformv1.GetPlatformSettingsRequest{},
	)
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	if resp.Settings.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.Settings.DefaultLocale)
	}
	if resp.Settings.DefaultCurrency != "EUR" {
		t.Fatalf("default_currency = %q, want EUR", resp.Settings.DefaultCurrency)
	}
}

// A setup that names no currency starts the platform on the built-in one, as a
// platform settings save that names none would.
func TestDBInitialSetupWithoutACurrencyStartsOnTheBuiltInOne(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_config WHERE default_currency = '`+platformconfig.DefaultCurrency+`'`); got != 1 {
		t.Fatalf("platform_config rows with default_currency = %s: %d, want 1", platformconfig.DefaultCurrency, got)
	}
}

// Three letters that name no currency are refused before any write, as the
// platform settings save refuses them, so a rejected setup leaves no
// administrator and no settings row behind.
func TestDBCreateInitialUserRejectsACodeThatNamesNoCurrency(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Initial Admin",
		Email:           "initial-admin@example.com",
		Password:        "initial-admin-password",
		DefaultLocale:   "en",
		DefaultCurrency: "ABC",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateInitialUser code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 0 {
		t.Fatalf("platform_users rows = %d, want 0", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_config"); got != 0 {
		t.Fatalf("platform_config rows = %d, want 0", got)
	}
}

// The zone chosen at setup is the platform default, so a tenant created
// afterwards without one starts on it.
func TestDBInitialSetupSavesTheChosenTimezoneForNewTenants(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	tenants := publiraplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Initial Admin",
		Email:           "initial-admin@example.com",
		Password:        "initial-admin-password",
		DefaultLocale:   "en",
		DefaultTimezone: "America/Los_Angeles",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_config WHERE default_timezone = 'America/Los_Angeles'`); got != 1 {
		t.Fatalf("platform_config rows with default_timezone = America/Los_Angeles: %d, want 1", got)
	}

	loginResp, err := authClient.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "initial-admin@example.com",
		Password: "initial-admin-password",
	})
	if err != nil {
		t.Fatalf("Login as the initial user: %v", err)
	}
	created, err := tenants.CreateTenant(testutil.WithBearer(context.Background(), loginResp.AccessToken.Token), &publiraplatformv1.CreateTenantRequest{
		DefaultLocale: "en",
		Name:          "First Tenant",
		Domain:        "first.example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	if got := tenantTimezoneByPublicID(t, pg, created.Tenant.PublicId); got != "America/Los_Angeles" {
		t.Fatalf("stored tenants.timezone = %q, want America/Los_Angeles", got)
	}
}

// A setup that names no zone starts the platform on the built-in one.
func TestDBInitialSetupWithoutATimezoneStartsOnTheBuiltInOne(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_config WHERE default_timezone = '`+tenanttz.Default+`'`); got != 1 {
		t.Fatalf("platform_config rows with default_timezone = %s: %d, want 1", tenanttz.Default, got)
	}
}

// A name that is not a usable zone is refused before any write, as the platform
// settings save refuses it, so a rejected setup leaves no administrator and no
// settings row behind.
func TestDBCreateInitialUserRejectsANameThatIsNoTimezone(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Initial Admin",
		Email:           "initial-admin@example.com",
		Password:        "initial-admin-password",
		DefaultLocale:   "en",
		DefaultTimezone: "Mars/Olympus_Mons",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateInitialUser code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 0 {
		t.Fatalf("platform_users rows = %d, want 0", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_config"); got != 0 {
		t.Fatalf("platform_config rows = %d, want 0", got)
	}
}

// An unsupported code is rejected before any write, so a rejected setup leaves
// no administrator and no settings row behind.
func TestDBCreateInitialUserRejectsUnsupportedLocale(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "fr",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateInitialUser code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 0 {
		t.Fatalf("platform_users rows = %d, want 0", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_config"); got != 0 {
		t.Fatalf("platform_config rows = %d, want 0", got)
	}
}

// Two setups that both passed the fast path would otherwise both create an
// operator, and the later one's upsert would overwrite the locale the earlier
// one saved. Holding the setup lock from outside makes both reach it before
// either writes.
func TestDBConcurrentInitialSetupLeavesOneOperator(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	holder, err := pg.DB.Conn(ctx)
	if err != nil {
		t.Fatalf("open lock holder connection: %v", err)
	}
	defer holder.Close() //nolint:errcheck
	if _, err := holder.ExecContext(ctx, setupLockQuery("pg_advisory_lock")); err != nil {
		t.Fatalf("take the setup lock: %v", err)
	}

	requests := []*publiraplatformv1.CreateInitialUserRequest{
		{Name: "English Admin", Email: "en-admin@example.com", Password: "en-admin-password", DefaultLocale: "en"},
		{Name: "Japanese Admin", Email: "ja-admin@example.com", Password: "ja-admin-password", DefaultLocale: "ja"},
	}
	errs := make([]error, len(requests))
	var wg sync.WaitGroup
	for i, msg := range requests {
		wg.Go(func() {
			_, errs[i] = setup.CreateInitialUser(withSetupToken(ctx), msg)
		})
	}

	testutil.WaitForBlockedBackends(t, pg.DB, len(requests))
	if _, err := holder.ExecContext(ctx, setupLockQuery("pg_advisory_unlock")); err != nil {
		t.Fatalf("release the setup lock: %v", err)
	}
	wg.Wait()

	winner := -1
	for i, err := range errs {
		switch {
		case err == nil && winner < 0:
			winner = i
		case connect.CodeOf(err) == connect.CodeAlreadyExists:
		default:
			t.Fatalf("CreateInitialUser(%s) = %v, want one success and one already_exists", requests[i].Email, err)
		}
	}
	if winner < 0 {
		t.Fatalf("CreateInitialUser errors = %v, want one success", errs)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users WHERE email = $1", requests[winner].Email); got != 1 {
		t.Fatalf("platform_users rows for the winner %s = %d, want 1", requests[winner].Email, got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_roles"); got != 1 {
		t.Fatalf("platform_user_roles rows = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_config"); got != 1 {
		t.Fatalf("platform_config rows = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_config WHERE default_locale = $1", requests[winner].DefaultLocale); got != 1 {
		t.Fatalf("platform_config rows with the winner's locale %s = %d, want 1", requests[winner].DefaultLocale, got)
	}
}

// setupLockQuery calls fn on the key LockPlatformInitialSetup takes.
func setupLockQuery(fn string) string {
	return "SELECT " + fn + "(hashtextextended('platform_initial_setup', 0))"
}

// A settings row can outlive every operator, so setup completes over it: the
// chosen locale replaces the saved one and the saved time zone is kept.
func TestDBInitialSetupOverAnOrphanedSettingsRow(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone, default_locale)
		VALUES (TRUE, 'Asia/Tokyo', 'ja')
	`); err != nil {
		t.Fatalf("seed platform_config: %v", err)
	}

	if _, err := setup.CreateInitialUser(withSetupToken(ctx), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want 1", got)
	}
	if got := countRows(t, pg, `
		SELECT COUNT(*) FROM platform_config
		WHERE default_locale = 'en' AND default_timezone = 'Asia/Tokyo'
	`); got != 1 {
		t.Fatal("platform_config does not hold locale en with the saved time zone Asia/Tokyo")
	}
}

// initialSetup asks for the first operator and the defaults saved with it, from
// the client address source.
func initialSetup(ts *httptest.Server, source string) error {
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx, info := connect.NewClientContext(context.Background())
	info.RequestHeader().Set("Authorization", "Bearer "+testPlatformServiceToken)
	info.RequestHeader().Set("X-Forwarded-For", source)
	_, err := setup.CreateInitialUser(ctx, &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Initial Admin",
		Email:           "initial-admin@example.com",
		Password:        "initial-admin-password",
		DefaultLocale:   "en",
		DefaultCurrency: "EUR",
	})
	return err
}

// The platform audit log begins with the first operator: their account and the
// defaults saved with it are in the list and in the CSV export, filed under the
// operator themselves, with nothing from the recorder.
func TestDBInitialSetupIsInThePlatformAuditLog(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	api := newAPI(db, dbmodels.New(db), slog.Default(), nil, nil, testutil.TokenManager(), discardRecorder{}, openMailGuard(), nil)
	api.server.serviceToken = testutil.ServiceToken(t, testPlatformServiceToken)
	ts := newPlatformTestServer(clientip.New(clientip.Config{TrustedProxies: clientip.DefaultTrustedProxies}).Middleware(handlerFromServer(api.server)))
	t.Cleanup(ts.Close)

	if err := initialSetup(ts, "203.0.113.10"); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	login, err := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(transport)).Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "initial-admin@example.com",
		Password: "initial-admin-password",
	})
	if err != nil {
		t.Fatalf("Login as the initial user: %v", err)
	}
	ctx := testutil.WithBearer(context.Background(), login.AccessToken.Token)
	audit := publiraplatformv1connect.NewPlatformAuditLogServiceClient(connect.NewClient(transport))

	listed, err := audit.ListAuditLogs(ctx, &publiraplatformv1.ListAuditLogsRequest{})
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	entries := map[string]*publiraplatformv1.PlatformAuditLog{}
	for _, entry := range listed.AuditLogs {
		entries[entry.Action] = entry
		if entry.ActorUserPublicId != login.User.PublicId || entry.ActorRole != auth.RolePlatformSuperAdmin || entry.Outcome != auditlog.OutcomeSuccess || entry.ClientIp != "203.0.113.10" {
			t.Errorf("%s entry = %v, want a success of %s from 203.0.113.10", entry.Action, entry, login.User.PublicId)
		}
	}
	if len(listed.AuditLogs) != 2 || entries["operator_created"] == nil || entries["platform_settings_updated"] == nil {
		t.Fatalf("entries after setup = %v, want one operator_created and one platform_settings_updated", listed.AuditLogs)
	}
	created := entries["operator_created"]
	if created.TargetType != "operator" || created.TargetPublicId != login.User.PublicId || created.TargetName != "Initial Admin" || created.Reason != "role="+auth.RolePlatformSuperAdmin {
		t.Errorf("operator_created entry = %v, want it to name the operator created and the role", created)
	}

	day := created.CreatedAt[:len(time.DateOnly)]
	exported, err := audit.ExportAuditLogs(ctx, &publiraplatformv1.ExportAuditLogsRequest{StartDate: day, EndDate: day, Action: "operator_created"})
	if err != nil {
		t.Fatalf("ExportAuditLogs: %v", err)
	}
	row := "," + login.User.PublicId + ",Initial Admin,platform_super_admin,operator_created,success,role=platform_super_admin,operator," + created.TargetId + ",203.0.113.10,,," + login.User.PublicId + ",Initial Admin\r\n"
	if got := strings.Count(string(exported.Csv), row); got != 1 {
		t.Fatalf("csv =\n%s\nholds %d rows ending %q, want 1", exported.Csv, got, row)
	}
}

// A setup whose entry cannot be written creates no operator and saves no
// defaults, and the setup stays open.
func TestDBInitialSetupRollsBackWhenItsEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	for _, refused := range []string{"platform_settings_updated", "operator_created"} {
		ts, pg := newSetupEnv(t)
		refusePlatformAuditEntries(t, pg, "NEW.action = '"+refused+"'")
		if err := initialSetup(ts, "203.0.113.10"); connect.CodeOf(err) != connect.CodeInternal {
			t.Fatalf("CreateInitialUser without its %s entry code = %v, want internal (err=%v)", refused, connect.CodeOf(err), err)
		}
		for _, table := range []string{"platform_users", "platform_user_roles", "platform_config", "platform_audit_logs"} {
			if got := countRows(t, pg, "SELECT COUNT(*) FROM "+table); got != 0 {
				t.Errorf("%s rows without the %s entry = %d, want 0", table, refused, got)
			}
		}
	}
}

// Defaults that publiractl setup already saved are on record under that
// command, so a setup that keeps them files no second entry for them.
func TestDBInitialSetupThatKeepsTheSavedDefaultsFilesNoSettingsEntry(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO platform_config (singleton, default_timezone, default_locale, default_currency)
		VALUES (TRUE, 'Asia/Tokyo', 'en', 'EUR')
	`); err != nil {
		t.Fatalf("seed platform_config: %v", err)
	}

	if err := initialSetup(ts, "203.0.113.10"); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_audit_logs WHERE action = 'operator_created'"); got != 1 {
		t.Errorf("operator_created entries = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_audit_logs WHERE action = 'platform_settings_updated'"); got != 0 {
		t.Errorf("platform_settings_updated entries = %d, want none for unchanged defaults", got)
	}
}
