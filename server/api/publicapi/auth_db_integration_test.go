package publicapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// Member sign-in is decided by three columns the sqlmock tests can only assert
// about indirectly: the tenant a users row belongs to, its status and
// email_verified_at, and the credentials_version an issued token was minted
// against. These cases drive them against a real database.

func TestDBLoginIssuesTokenAcceptedByGetMe(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	login, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	if login.User.PublicId != user.PublicID {
		t.Fatalf("login public_id = %q, want %q", login.User.PublicId, user.PublicID)
	}
	if login.AccessToken.GetToken() == "" {
		t.Fatal("login access_token is empty")
	}

	me, err := client.GetMe(testutil.WithBearer(context.Background(), login.AccessToken.Token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)})
	if err != nil {
		t.Fatalf("GetMe with the login token: %v", err)
	}
	if me.User.PublicId != user.PublicID {
		t.Fatalf("GetMe public_id = %q, want %q", me.User.PublicId, user.PublicID)
	}
}

func TestDBLoginRejectsWrongPasswordAndUnknownEmail(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	cases := []struct {
		name     string
		email    string
		password string
	}{
		{"wrong_password", user.Email, "not-the-password"},
		{"unknown_email", "nobody@tenant-a.example.com", testutil.SeededPassword},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := client.Login(context.Background(), &publirav1.LoginRequest{
				Tenant:   tenantContext(tenant),
				Email:    tc.email,
				Password: tc.password,
			})
			if connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Fatalf("Login code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
			}
		})
	}
}

// recordSignInAudit sends the audit records of sign-ins to a buffer for the
// rest of the test, and answers what was written since it last answered. It
// swaps the slog default, so a test that calls it cannot run in parallel.
func recordSignInAudit(t *testing.T) func() string {
	t.Helper()
	var (
		mu  sync.Mutex
		buf bytes.Buffer
	)
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&lockedWriter{mu: &mu, w: &buf}, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return func() string {
		mu.Lock()
		defer mu.Unlock()
		defer buf.Reset()
		return buf.String()
	}
}

type lockedWriter struct {
	mu *sync.Mutex
	w  io.Writer
}

func (w *lockedWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.w.Write(p)
}

// assertSignInAudited fails unless records hold a failed action for user,
// recorded with reason.
func assertSignInAudited(t *testing.T, records, action string, user testutil.TenantUser, reason string) {
	t.Helper()
	want := fmt.Sprintf("action=%s outcome=failure tenant_public_id=", action)
	for line := range strings.Lines(records) {
		if strings.Contains(line, want) && strings.Contains(line, " user_public_id="+user.PublicID+" reason="+reason+" ") {
			return
		}
	}
	t.Fatalf("audit records = %q, want %s refused for %s with %s", records, action, user.PublicID, reason)
}

// unverifyAddress leaves user active with an address that is not confirmed.
func (e *publicDBEnv) unverifyAddress(t *testing.T, user testutil.TenantUser) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(context.Background(),
		"UPDATE users SET status = 'active', email_verified_at = NULL WHERE id = $1", user.ID); err != nil {
		t.Fatalf("unverify the address: %v", err)
	}
}

// Signup leaves the account inactive until the address is confirmed, and the
// password alone must not get past that, nor past a suspension. A suspended
// reader is told so rather than sent to confirm an address that is already
// confirmed, and the audit tells the two apart.
func TestDBLoginRefusesAnAccountThatCannotSignIn(t *testing.T) {
	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	suspended := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "suspended@tenant-a.example.com", "Suspended Member")
	env.suspendUser(t, suspended)
	inactive := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0002", "pending@tenant-a.example.com", "Pending Member")
	unverified := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0003", "unverified@tenant-a.example.com", "Unverified Member")
	env.unverifyAddress(t, unverified)
	audit := recordSignInAudit(t)

	cases := []struct {
		name        string
		user        testutil.TenantUser
		reason      string
		auditReason string
	}{
		{"suspended", suspended, rpcerrors.ReasonAccountSuspended, "account_suspended"},
		{"inactive", inactive, rpcerrors.ReasonAccountUnconfirmed, "email_not_verified"},
		{"unverified", unverified, rpcerrors.ReasonAccountUnconfirmed, "email_not_verified"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := env.authClient().Login(context.Background(), &publirav1.LoginRequest{
				Tenant:   tenantContext(tenant),
				Email:    tc.user.Email,
				Password: testutil.SeededPassword,
			})
			assertFailedPreconditionReason(t, "Login", err, tc.reason)
			assertSignInAudited(t, audit(), "login", tc.user, tc.auditReason)
		})
	}
}

// Two storefronts share one users table, so the credentials of one tenant's
// member must be worthless at another tenant's login form.
func TestDBLoginRejectsMemberOfAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)
	theirMember := env.PG.SeedEndUser(t, second.ID, "ENDUSERB0001", "member@tenant-b.example.com", "Tenant B Member")

	_, err := env.authClient().Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(first),
		Email:    theirMember.Email,
		Password: testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login across tenants code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// A password reset or an account deletion bumps credentials_version, which is
// what makes the tokens already handed out stop working.
func TestDBAccessTokenStopsWorkingAfterCredentialsVersionBump(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	login, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	issuedToken := login.AccessToken.Token

	env.bumpCredentialsVersion(t, user)

	_, err = client.GetMe(testutil.WithBearer(context.Background(), issuedToken), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with the pre-bump token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	// The password itself is untouched, so a fresh login must still work and hand
	// back a token minted against the new version.
	relogin, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login after the bump: %v", err)
	}
	if _, err := client.GetMe(testutil.WithBearer(context.Background(), relogin.AccessToken.Token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe with the reissued token: %v", err)
	}
}

func TestDBAccessTokenStopsWorkingWhenAccountIsSuspended(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := tokenFor(t, tenant, user)
	client := env.authClient()

	if _, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe before suspension: %v", err)
	}

	env.suspendUser(t, user)

	_, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe while suspended code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// The confirmation password on account deletion is form input, not credentials.
// Getting it wrong must not read as "your session ended" — clients turn
// Unauthenticated into a forced re-login, which would log a reader out over a
// typo.
func TestDBDeleteMeRejectsWrongPasswordAsInvalidArgument(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := tokenFor(t, tenant, user)
	client := env.authClient()

	_, err := client.DeleteMe(testutil.WithBearer(context.Background(), token), &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: "not-the-password"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("DeleteMe with a wrong password code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertPublicBadRequestField(t, err, "password")

	// The session is untouched, so the reader can correct the field and retry.
	if _, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe after a rejected DeleteMe: %v", err)
	}
}

// The notice that an account was deleted goes to the address the account had,
// once, and a refused deletion announces nothing. The worker finds the address
// in the event alone, so it is read from there.
func TestDBDeleteMeQueuesOneNoticeToTheAddressTheAccountHad(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "reader@tenant-a.example.com", "Reader")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader))
	notices := func() int {
		t.Helper()
		return env.countRows(t,
			"SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2",
			tenant.ID, outbox.EventTypeReaderAccountDeletedNoticeEmail,
		)
	}

	_, err := env.authClient().DeleteMe(ctx, &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: "not-the-password"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("DeleteMe with a wrong password code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if got := notices(); got != 0 {
		t.Fatalf("a refused DeleteMe queued %d notices, want none", got)
	}

	before := time.Now()
	if _, err := env.authClient().DeleteMe(ctx, &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe: %v", err)
	}
	after := time.Now()
	if _, err := env.authClient().DeleteMe(ctx, &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: testutil.SeededPassword}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("DeleteMe for a deleted account code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if got := notices(); got != 1 {
		t.Fatalf("queued %d notices, want 1", got)
	}

	var raw []byte
	if err := env.PG.DB.QueryRowContext(context.Background(),
		"SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = $2",
		tenant.ID, outbox.EventTypeReaderAccountDeletedNoticeEmail,
	).Scan(&raw); err != nil {
		t.Fatalf("read the notice: %v", err)
	}
	var payload outbox.ReaderAccountDeletedNoticeEmailPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("decode the notice: %v", err)
	}
	if payload.TenantID != tenant.ID.String() || payload.UserID != reader.ID.String() || payload.Email != reader.Email {
		t.Errorf("payload = %+v, want the account's tenant, id and address", payload)
	}
	deletedAt, err := time.Parse(time.RFC3339Nano, payload.DeletedAt)
	if err != nil {
		t.Fatalf("parse deleted_at: %v", err)
	}
	if deletedAt.Before(before) || deletedAt.After(after) {
		t.Errorf("deleted_at = %s, want it between %s and %s", deletedAt, before, after)
	}
}

// A purchase is a commerce record rather than an entitlement: a past day's
// revenue figures are recomputed from the purchases table long after the buyer
// closes their account. Closing it therefore takes the buyer off the row and
// leaves the row where it is.
func TestDBDeleteMeKeepsThePurchasesWithoutTheBuyer(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	buyer := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "buyer@tenant-a.example.com", "Buyer")
	staying := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "reader@tenant-a.example.com", "Reader")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODE00001",
		Price:    300,
		Status:   testutil.EpisodeStatusPublished,
	})
	env.PG.SeedPurchase(t, tenant.ID, buyer.ID, episode.ID, 300)

	if _, err := env.authClient().DeleteMe(testutil.WithBearer(context.Background(), tokenFor(t, tenant, buyer)), &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe for a reader who bought an episode: %v", err)
	}

	if count := env.countRows(t,
		"SELECT count(*) FROM purchases WHERE tenant_id = $1 AND episode_id = $2",
		tenant.ID, episode.ID,
	); count != 1 {
		t.Fatalf("purchases of the episode after the delete = %d, want 1", count)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM purchases WHERE tenant_id = $1 AND user_id IS NOT NULL",
		tenant.ID,
	); count != 0 {
		t.Fatalf("purchases still naming their buyer = %d, want 0", count)
	}

	// The row is in no library now, so the tenant's remaining reader must not
	// find it in theirs.
	library, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(context.Background(), tokenFor(t, tenant, staying)), &publirav1.ListMyPurchasesRequest{Tenant: tenantContext(tenant)})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	if len(library.Purchases) != 0 {
		t.Fatalf("purchases in another reader's library = %d, want 0", len(library.Purchases))
	}
}

// A staff account closing itself on the storefront is deleted like any other,
// even after it has acted in the console: the tenant's audit entries keep its
// name and public ID, and the page versions it wrote stop naming it. Another
// administrator stays, so the tenant still has someone to run its console.
func TestDBDeleteMeDeletesAStaffAccountTheRecordNames(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "STAFFA000001", "staff@tenant-a.example.com", "Staff")
	env.PG.SeedTenantAdmin(t, tenant.ID, "STAFFA000002", "other@tenant-a.example.com", "Other")
	page := env.PG.SeedPage(t, tenant.ID, testutil.PageSeed{Slug: "about", Title: "About", Published: true})
	ctx := context.Background()
	if _, err := env.PG.DB.ExecContext(ctx,
		"UPDATE page_versions SET author_user_id = $2 WHERE id = $1", page.VersionID, staff.ID,
	); err != nil {
		t.Fatalf("name the staff account as the page version's author: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_role, action, target_type, target_id, outcome)
		VALUES ($1, $2, $3, 'tenant_admin', 'page_version_published', 'page_version', $4, 'success')
	`, uuid.Must(uuid.NewV7()), tenant.ID, staff.ID, page.VersionID.String()); err != nil {
		t.Fatalf("file an audit entry under the staff account: %v", err)
	}

	if _, err := env.authClient().DeleteMe(testutil.WithBearer(ctx, tokenFor(t, tenant, staff)), &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("DeleteMe for a staff account the record names: %v", err)
	}

	if count := env.countRows(t, "SELECT count(*) FROM users WHERE id = $1", staff.ID); count != 0 {
		t.Fatalf("users rows for the deleted staff account = %d, want 0", count)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id IS NULL AND actor_public_id = $2 AND actor_name = $3",
		tenant.ID, staff.PublicID, "Staff",
	); count != 1 {
		t.Fatalf("audit entries keeping the deleted staff account = %d, want 1", count)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM page_versions WHERE id = $1 AND author_user_id IS NULL", page.VersionID,
	); count != 1 {
		t.Fatalf("page versions left without their author = %d, want 1", count)
	}
}

// The tenant's last active tenant_admin cannot close its own account, as
// DeleteReader cannot delete it: nobody would be left to sign in to the
// console. The refusal leaves the account and its role as they were.
func TestDBDeleteMeRefusesTheLastTenantAdmin(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	admin := env.PG.SeedTenantAdmin(t, tenant.ID, "STAFFA000001", "admin@tenant-a.example.com", "Admin")
	env.PG.SeedTenantUser(t, tenant.ID, "STAFFA000002", "editor@tenant-a.example.com", "Editor", auth.RoleTenantEditor)

	_, err := env.authClient().DeleteMe(testutil.WithBearer(context.Background(), tokenFor(t, tenant, admin)), &publirav1.DeleteMeRequest{Tenant: tenantContext(tenant), Password: testutil.SeededPassword})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("DeleteMe for the last tenant_admin code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || !slices.ContainsFunc(connectErr.Details(), func(detail *connect.ErrorDetail) bool {
		value, valueErr := connectproto.UnmarshalErrorDetail(detail)
		info, ok := value.(*errdetails.ErrorInfo)
		return valueErr == nil && ok && info.GetReason() == rpcerrors.ReasonLastTenantAdmin
	}) {
		t.Fatalf("missing %s ErrorInfo on %v", rpcerrors.ReasonLastTenantAdmin, err)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM tenant_user_roles WHERE user_id = $1 AND role = $2", admin.ID, auth.RoleTenantAdmin,
	); count != 1 {
		t.Fatal("the refused deletion took the last tenant_admin's account or role")
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypeReaderAccountDeletedNoticeEmail,
	); count != 0 {
		t.Fatalf("the refused deletion queued %d notices, want none", count)
	}
}

func assertPublicBadRequestField(t *testing.T, err error, wantField string) {
	t.Helper()
	publicFieldViolation(t, err, wantField)
}

// publicFieldViolation is the one field violation err carries, on wantField.
func publicFieldViolation(t *testing.T, err error, wantField string) *errdetails.BadRequest_FieldViolation {
	t.Helper()
	rpcError, ok := errors.AsType[*connect.Error](err)
	if !ok {
		t.Fatalf("error type = %T, want *connect.Error", err)
	}
	if len(rpcError.Details()) != 1 {
		t.Fatalf("detail count = %d, want 1", len(rpcError.Details()))
	}
	detail, detailErr := connectproto.UnmarshalErrorDetail(rpcError.Details()[0])
	if detailErr != nil {
		t.Fatalf("detail = %v", detailErr)
	}
	badRequest, ok := detail.(*errdetails.BadRequest)
	if !ok || len(badRequest.FieldViolations) != 1 || badRequest.FieldViolations[0].Field != wantField {
		t.Fatalf("field violations = %#v, want %q", badRequest, wantField)
	}
	return badRequest.FieldViolations[0]
}

// A valid session at one storefront must not carry over to another, even though
// both are served by the same process and the same signing key.
func TestDBGetMeRejectsTokenMintedForAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)
	theirMember := env.PG.SeedEndUser(t, second.ID, "ENDUSERB0001", "member@tenant-b.example.com", "Tenant B Member")
	theirToken := tokenFor(t, second, theirMember)

	_, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), theirToken), &publirav1.GetMeRequest{Tenant: tenantContext(first)})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with another tenant's token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// The state of one account, as far as a sign-up for its address may touch it.
type storedAccount struct {
	name               string
	passwordHash       string
	credentialsVersion int32
	verified           bool
}

func readStoredAccount(t *testing.T, env *publicDBEnv, email string) storedAccount {
	t.Helper()

	var account storedAccount
	err := env.PG.DB.QueryRow(`
		SELECT name, password_hash, credentials_version, email_verified_at IS NOT NULL
		FROM users
		WHERE email = $1
	`, email).Scan(&account.name, &account.passwordHash, &account.credentialsVersion, &account.verified)
	if err != nil {
		t.Fatalf("read the account for %s: %v", email, err)
	}
	return account
}

// A sign-up must not answer whether the address it names already has an
// account. Both cases end in the same response, and what separates them is the
// mail the outbox carries.
func TestDBCreateUserAnswersARegisteredAddressLikeAFreeOne(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	before := readStoredAccount(t, env, member.Email)
	client := env.authClient()

	free, err := client.CreateUser(context.Background(), &publirav1.CreateUserRequest{
		Tenant:   tenantContext(tenant),
		Name:     "Newcomer",
		Email:    "newcomer@tenant-a.example.com",
		Password: "newcomer-password",
	})
	if err != nil {
		t.Fatalf("CreateUser with a free address: %v", err)
	}

	taken, err := client.CreateUser(context.Background(), &publirav1.CreateUserRequest{
		Tenant:   tenantContext(tenant),
		Name:     "Impersonating Signup",
		Email:    member.Email,
		Password: "another-password",
	})
	if err != nil {
		t.Fatalf("CreateUser with a registered address: %v", err)
	}
	if !taken.Accepted || taken.Accepted != free.Accepted {
		t.Fatalf("accepted = %v for the registered address and %v for the free one, want both true",
			taken.Accepted, free.Accepted)
	}
	env.processReaderAuthRequests(t)

	if count := env.countRows(t, `SELECT count(*) FROM users WHERE email = $1`, "newcomer@tenant-a.example.com"); count != 1 {
		t.Fatalf("accounts for the free address = %d, want 1", count)
	}

	if count := env.countRows(t, `SELECT count(*) FROM users WHERE email = $1`, member.Email); count != 1 {
		t.Fatalf("accounts for %s = %d, want 1", member.Email, count)
	}
	if after := readStoredAccount(t, env, member.Email); after != before {
		t.Fatalf("account after the sign-up = %+v, want %+v", after, before)
	}
	if count := env.countRows(t,
		`SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, member.ID); count != 0 {
		t.Fatalf("verification tokens for the registered account = %d, want none", count)
	}
}

// The account's owner is the one told what happened, because a sign-up they
// made themselves after forgetting the account would otherwise dead-end.
func TestDBCreateUserMailsTheOwnerOfARegisteredAddress(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	for attempt := range 2 {
		if _, err := env.authClient().CreateUser(context.Background(), &publirav1.CreateUserRequest{
			Tenant:   tenantContext(tenant),
			Name:     "Impersonating Signup",
			Email:    member.Email,
			Password: "another-password",
		}); err != nil {
			t.Fatalf("CreateUser attempt %d: %v", attempt+1, err)
		}
	}
	env.processReaderAuthRequests(t)

	// One notice per attempt: a reader targeted again has to hear about it,
	// which is why the events are keyed by the attempt and not by the account.
	notices := env.countRows(t, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_signup_attempt_notice_email'
		AND payload ->> 'user_id' = $1
	`, member.ID.String())
	if notices != 2 {
		t.Fatalf("queued notices = %d, want 2", notices)
	}
	verifications := env.countRows(t, `
		SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'
	`)
	if verifications != 0 {
		t.Fatalf("queued verification mails = %d, want none", verifications)
	}
}

// seedEmailVerificationToken puts the row a sign-up leaves behind on an account
// the helpers seed without one, so a resend has an earlier link to supersede.
func (e *publicDBEnv) seedEmailVerificationToken(
	t *testing.T,
	tenantID, userID uuid.UUID,
	token string,
	expiresAt time.Time,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatalf("generate verification token id: %v", err)
	}
	if _, err := dbmodels.New(e.PG.DB).CreateUserEmailVerificationToken(ctx, dbmodels.CreateUserEmailVerificationTokenParams{
		ID:        id,
		TenantID:  tenantID,
		UserID:    userID,
		TokenHash: auth.HashToken(token),
		ExpiresAt: expiresAt,
	}); err != nil {
		t.Fatalf("CreateUserEmailVerificationToken %s: %v", userID, err)
	}
	return id
}

// A reader whose first link expired asks for another one and gets it. The
// expired row is replaced rather than joined, so the account keeps a single
// live link, and nothing on the account itself is written to.
func TestDBRequestEmailVerificationReplacesAnExpiredLink(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	pending := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "pending@tenant-a.example.com", "Pending")
	expired := env.seedEmailVerificationToken(t, tenant.ID, pending.ID, "expired-token", time.Now().Add(-time.Hour))
	before := readStoredAccount(t, env, pending.Email)

	resp, err := env.authClient().RequestEmailVerification(context.Background(), &publirav1.RequestEmailVerificationRequest{
		Tenant: tenantContext(tenant),
		Email:  pending.Email,
	})
	if err != nil {
		t.Fatalf("RequestEmailVerification: %v", err)
	}
	if !resp.Requested {
		t.Fatal("requested = false, want true")
	}
	env.processReaderAuthRequests(t)

	if count := env.countRows(t,
		`SELECT count(*) FROM user_email_verification_tokens WHERE id = $1`, expired); count != 0 {
		t.Fatalf("the expired token still exists (%d rows), want it replaced", count)
	}
	live := env.countRows(t, `
		SELECT count(*) FROM user_email_verification_tokens
		WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
	`, pending.ID)
	if live != 1 {
		t.Fatalf("live verification tokens = %d, want 1", live)
	}
	mails := env.countRows(t, `
		SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'
	`)
	if mails != 1 {
		t.Fatalf("queued verification mails = %d, want 1", mails)
	}
	if after := readStoredAccount(t, env, pending.Email); after != before {
		t.Fatalf("account after the request = %+v, want %+v", after, before)
	}
}

// The form says nothing about who is registered: an unverified account, a
// confirmed one, and an address with no account at all are answered alike, and
// only the first is mailed anything.
func TestDBRequestEmailVerificationAnswersEveryAddressAlike(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	pending := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "pending@tenant-a.example.com", "Pending")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	for _, email := range []string{pending.Email, member.Email, "stranger@tenant-a.example.com"} {
		resp, err := client.RequestEmailVerification(context.Background(), &publirav1.RequestEmailVerificationRequest{
			Tenant: tenantContext(tenant),
			Email:  email,
		})
		if err != nil {
			t.Fatalf("RequestEmailVerification for %s: %v", email, err)
		}
		if !resp.Requested {
			t.Fatalf("requested = false for %s, want true", email)
		}
	}
	env.processReaderAuthRequests(t)

	if count := env.countRows(t,
		`SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, member.ID); count != 0 {
		t.Fatalf("verification tokens for the confirmed account = %d, want none", count)
	}
	mails := env.countRows(t, `
		SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'
	`)
	if mails != 1 {
		t.Fatalf("queued verification mails = %d, want only the one for the unverified address", mails)
	}
}

// The link the resend mails activates the account, which is the whole point of
// asking for one: the reader who lost the first mail reaches a working link.
func TestDBRequestEmailVerificationIssuesALinkThatActivatesTheAccount(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	pending := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "pending@tenant-a.example.com", "Pending")
	env.seedEmailVerificationToken(t, tenant.ID, pending.ID, "expired-token", time.Now().Add(-time.Hour))
	client := env.authClient()

	if _, err := client.RequestEmailVerification(context.Background(), &publirav1.RequestEmailVerificationRequest{
		Tenant: tenantContext(tenant),
		Email:  pending.Email,
	}); err != nil {
		t.Fatalf("RequestEmailVerification: %v", err)
	}
	env.processReaderAuthRequests(t)

	// The row stores only the hash, so the mail's payload is the one readable
	// form of the link — the same place the outbox worker reads it from.
	var token string
	if err := env.PG.DB.QueryRow(`
		SELECT payload ->> 'token' FROM outbox_events
		WHERE event_type = 'reader_email_verification_email'
	`).Scan(&token); err != nil {
		t.Fatalf("read the queued verification link: %v", err)
	}

	verified, err := client.VerifyUserEmail(context.Background(), &publirav1.VerifyUserEmailRequest{
		Tenant: tenantContext(tenant),
		Token:  token,
	})
	if err != nil {
		t.Fatalf("VerifyUserEmail with the resent link: %v", err)
	}
	if !verified.Verified {
		t.Fatal("verified = false, want true")
	}
	if account := readStoredAccount(t, env, pending.Email); !account.verified {
		t.Fatal("the account is still unconfirmed after its resent link was opened")
	}

	// The expired link the resend replaced cannot be spent afterwards.
	if _, err := client.VerifyUserEmail(context.Background(), &publirav1.VerifyUserEmailRequest{
		Tenant: tenantContext(tenant),
		Token:  "expired-token",
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("VerifyUserEmail with the replaced link = %v, want not_found", err)
	}
}

// One outstanding address change per account, however many requests arrive at
// once: a second live request would leave the reader two pairs of links, each
// pointing at an address change the other one does not know about.
func TestDBRequestEmailChangeKeepsOneRequestUnderConcurrentRequests(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := tokenFor(t, tenant, member)
	client := env.authClient()

	for range testutil.ConcurrentBursts {
		testutil.RunConcurrently(t, testutil.ConcurrentRequests, func() error {
			_, err := client.RequestEmailChange(testutil.WithBearer(context.Background(), token), &publirav1.RequestEmailChangeRequest{
				Tenant:          tenantContext(tenant),
				CurrentEmail:    member.Email,
				NewEmail:        "moved@tenant-a.example.com",
				CurrentPassword: testutil.SeededPassword,
			})
			return err
		})
		// Every burst is checked on its own: the next burst would replace the
		// tokens a race left behind, and the account would look untouched at the
		// end.
		live := env.countRows(t, `
			SELECT count(*) FROM user_email_change_tokens
			WHERE user_id = $1 AND completed_at IS NULL
		`, member.ID)
		if live != 1 {
			t.Fatalf("live email change requests = %d, want 1", live)
		}
	}

	// The events a superseded request left behind name a token that is gone and
	// are dropped unsent, and the one live request invites both of its addresses
	// to confirm.
	if mails := env.countRows(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_change_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = 'reader_email_change_confirmation_email'
	`); mails != 2 {
		t.Fatalf("confirmation mails with a request to announce = %d, want the 2 of one request", mails)
	}
}

// A password set while an address change waits for the account lock ends that
// change: it was authorized by a password the account no longer has, and the
// lock is where it finds that out. Holding the row from the test is what makes
// the order a step rather than a race.
func TestDBRequestEmailChangeEndsWhenThePasswordChangesWhileItWaits(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := tokenFor(t, tenant, member)

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the account: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, member.ID); err != nil {
		t.Fatalf("hold the account row: %v", err)
	}

	errs := make(chan error, 1)
	go func() {
		_, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), token), &publirav1.RequestEmailChangeRequest{
			Tenant:          tenantContext(tenant),
			CurrentEmail:    member.Email,
			NewEmail:        "moved@tenant-a.example.com",
			CurrentPassword: testutil.SeededPassword,
		})
		errs <- err
	}()
	testutil.WaitForBlockedBackend(t, env.PG.DB)

	newHash, err := auth.HashPassword("a-brand-new-password")
	if err != nil {
		t.Fatalf("hash the replacement password: %v", err)
	}
	if _, err := held.Exec(`
		UPDATE users SET password_hash = $2, credentials_version = credentials_version + 1
		WHERE id = $1
	`, member.ID, newHash); err != nil {
		t.Fatalf("set the replacement password: %v", err)
	}
	if err := held.Commit(); err != nil {
		t.Fatalf("commit the replacement password: %v", err)
	}

	// Unauthenticated, not invalid_argument: the session the request carried is
	// the thing that ended, and the caller has to sign in again.
	if err := <-errs; connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("RequestEmailChange code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, `
		SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1
	`, member.ID); count != 0 {
		t.Fatalf("email change requests = %d, want none", count)
	}
	if count := env.countRows(t, `SELECT count(*) FROM outbox_events`); count != 0 {
		t.Fatalf("queued mails = %d, want none", count)
	}
}

// The current password is the whole authorization for a change: a session
// someone walked away from must not be enough to take the account over.
func TestDBChangePasswordRejectsAWrongCurrentPassword(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	before := readStoredAccount(t, env, user.Email)
	token := tokenFor(t, tenant, user)
	client := env.authClient()

	_, err := client.ChangePassword(testutil.WithBearer(context.Background(), token), &publirav1.ChangePasswordRequest{
		Tenant:          tenantContext(tenant),
		CurrentPassword: "not-the-password",
		NewPassword:     "a-brand-new-password",
	})
	// Invalid_argument, not unauthenticated: a typo in the confirmation field
	// must not read as "your session ended" and log the reader out.
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ChangePassword with a wrong current password code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertPublicBadRequestField(t, err, "current_password")

	after := readStoredAccount(t, env, user.Email)
	if after.passwordHash != before.passwordHash {
		t.Fatal("the stored password hash changed on a refused request")
	}
	if after.credentialsVersion != before.credentialsVersion {
		t.Fatalf("credentials_version = %d, want %d — a refused request must end no session", after.credentialsVersion, before.credentialsVersion)
	}
	if notices := env.countRows(t, `
		SELECT count(*) FROM outbox_events WHERE event_type = 'reader_password_changed_notice_email'
	`); notices != 0 {
		t.Fatalf("queued notices after a refused request = %d, want none", notices)
	}

	// The session is untouched, so the reader can correct the field and retry.
	if _, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe after a rejected ChangePassword: %v", err)
	}
}

// A reader who repeats the password they already have would lose every other
// session for nothing, and keep the password whoever prompted the change may
// already know.
func TestDBChangePasswordRejectsTheCurrentPasswordAsTheNewOne(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	before := readStoredAccount(t, env, user.Email)

	_, err := env.authClient().ChangePassword(testutil.WithBearer(context.Background(), tokenFor(t, tenant, user)), &publirav1.ChangePasswordRequest{
		Tenant:          tenantContext(tenant),
		CurrentPassword: testutil.SeededPassword,
		NewPassword:     testutil.SeededPassword,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ChangePassword with an unchanged password code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertPublicBadRequestField(t, err, "new_password")

	if after := readStoredAccount(t, env, user.Email); after.credentialsVersion != before.credentialsVersion {
		t.Fatalf("credentials_version = %d, want %d", after.credentialsVersion, before.credentialsVersion)
	}
}

// The change ends every session minted before it, which includes the one that
// carried the request. The reader who made the change is handed the replacement
// rather than signed out of the device they made it from.
func TestDBChangePasswordKeepsTheCallerSignedInAndEndsTheOtherSessions(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	callingToken := tokenFor(t, tenant, user)
	otherDeviceToken := tokenFor(t, tenant, user)
	client := env.authClient()

	const newPassword = "a-brand-new-password"
	changed, err := client.ChangePassword(testutil.WithBearer(context.Background(), callingToken), &publirav1.ChangePasswordRequest{
		Tenant:          tenantContext(tenant),
		CurrentPassword: testutil.SeededPassword,
		NewPassword:     newPassword,
	})
	if err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	if changed.AccessToken.GetToken() == "" {
		t.Fatal("ChangePassword returned no replacement access token")
	}

	if _, err := client.GetMe(testutil.WithBearer(context.Background(), changed.AccessToken.Token), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe with the replacement token: %v", err)
	}
	for name, stale := range map[string]string{"calling": callingToken, "other_device": otherDeviceToken} {
		_, err := client.GetMe(testutil.WithBearer(context.Background(), stale), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)})
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("GetMe with the %s token minted before the change code = %v, want unauthenticated (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	// The new password is what signs in now, and the old one no longer does.
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: newPassword,
	}); err != nil {
		t.Fatalf("Login with the new password: %v", err)
	}
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the old password code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// Two changes submitted at once must not both take effect. Without the lock on
// the account row both verify the same old password and both commit, so the
// account ends on the loser's password while the winner has been told its own
// took, and the winner's replacement token is dead on arrival. Exactly one
// request succeeds, and the password it set is the one stored.
//
// The race this is about is two requests that both got past their session
// check before either committed; one that arrives after the winner committed
// is refused at the session instead, which is a different case. Holding the
// row from the test until both requests wait on it is what puts both of them
// inside the race every run, rather than only when the scheduler lets them.
func TestDBChangePasswordLetsOnlyOneOfTwoConcurrentChangesThrough(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := tokenFor(t, tenant, user)
	client := env.authClient()

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the account: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, user.ID); err != nil {
		t.Fatalf("hold the account row: %v", err)
	}

	candidates := []string{"first-new-password", "second-new-password"}
	results := make(chan struct {
		password string
		token    string
		err      error
	}, len(candidates))
	var wg sync.WaitGroup
	for _, candidate := range candidates {
		wg.Add(1)
		go func() {
			defer wg.Done()
			resp, err := client.ChangePassword(testutil.WithBearer(context.Background(), token), &publirav1.ChangePasswordRequest{
				Tenant:          tenantContext(tenant),
				CurrentPassword: testutil.SeededPassword,
				NewPassword:     candidate,
			})
			token := ""
			if err == nil {
				token = resp.AccessToken.GetToken()
			}
			results <- struct {
				password string
				token    string
				err      error
			}{candidate, token, err}
		}()
	}
	// Both requests are past their session check once both wait on the row, so
	// letting go of it leaves the lock as the only thing ordering them.
	testutil.WaitForBlockedBackends(t, env.PG.DB, len(candidates))
	if err := held.Rollback(); err != nil {
		t.Fatalf("release the account row: %v", err)
	}
	wg.Wait()
	close(results)

	accepted := 0
	acceptedPassword := ""
	acceptedToken := ""
	for result := range results {
		if result.err == nil {
			accepted++
			acceptedPassword = result.password
			acceptedToken = result.token
			continue
		}
		// The loser verified a password that was no longer the account's by the
		// time it held the lock, which is the same answer a wrong one gets.
		if connect.CodeOf(result.err) != connect.CodeInvalidArgument {
			t.Fatalf("the refused change code = %v, want invalid_argument (err=%v)", connect.CodeOf(result.err), result.err)
		}
		assertPublicBadRequestField(t, result.err, "current_password")
	}
	if accepted != 1 {
		t.Fatalf("accepted changes = %d, want 1", accepted)
	}

	// The stored password is the accepted one, and the token that change handed
	// back is still the caller's session.
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: acceptedPassword,
	}); err != nil {
		t.Fatalf("Login with the accepted password %q: %v", acceptedPassword, err)
	}
	if _, err := client.GetMe(testutil.WithBearer(context.Background(), acceptedToken), &publirav1.GetMeRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("GetMe with the replacement token of the accepted change: %v", err)
	}

	// One change took effect, so the account was told about it once.
	notices := env.countRows(t, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_password_changed_notice_email'
		AND payload ->> 'user_id' = $1
	`, user.ID.String())
	if notices != 1 {
		t.Fatalf("queued notices = %d, want 1", notices)
	}
}

// A change the account's owner did not make is the one this mail exists for, so
// every change queues its own notice — the version the change left behind is
// what keeps two of them apart.
func TestDBChangePasswordQueuesOneNoticePerChange(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	client := env.authClient()

	current := testutil.SeededPassword
	for attempt, next := range []string{"first-new-password", "second-new-password"} {
		changed, err := client.ChangePassword(testutil.WithBearer(context.Background(), tokenFor(t, tenant, user)), &publirav1.ChangePasswordRequest{
			Tenant:          tenantContext(tenant),
			CurrentPassword: current,
			NewPassword:     next,
		})
		if err != nil {
			t.Fatalf("ChangePassword %d: %v", attempt+1, err)
		}
		if changed.AccessToken.GetToken() == "" {
			t.Fatalf("ChangePassword %d returned no replacement access token", attempt+1)
		}
		current = next
		// The next request needs a session minted against the version this
		// change left behind.
		user.CredentialsVersion++
	}

	notices := env.countRows(t, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_password_changed_notice_email'
		AND payload ->> 'user_id' = $1
	`, user.ID.String())
	if notices != 2 {
		t.Fatalf("queued notices = %d, want 2", notices)
	}
}
