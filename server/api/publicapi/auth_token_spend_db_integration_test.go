package publicapi

import (
	"context"
	"database/sql"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A mailed link is spent in the transaction that makes the change it
// authorizes. These cases hold a request at the claim, or fail it just after,
// against a real database, because both are about what PostgreSQL does with
// the token row.

// requestReaderResetLink asks for a reset link for email and returns its
// secret, read from the mail the worker queued.
func requestReaderResetLink(t *testing.T, env *publicDBEnv, tenant testutil.Tenant, email string) string {
	t.Helper()

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publirav1.RequestPasswordResetRequest{
		Tenant: tenantContext(tenant),
		Email:  email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processReaderAuthRequests(t)

	var token string
	if err := env.PG.DB.QueryRow(`
		SELECT payload ->> 'token' FROM outbox_events
		WHERE event_type = 'reader_password_reset_email'
	`).Scan(&token); err != nil {
		t.Fatalf("read the queued reset link: %v", err)
	}
	return token
}

// failUserUpdates makes every update of a users row fail until the test ends,
// standing in for a database that refuses the write after the link is claimed.
func failUserUpdates(t *testing.T, env *publicDBEnv) {
	t.Helper()

	if _, err := env.PG.DB.Exec(`
		CREATE FUNCTION refuse_user_update() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN RAISE EXCEPTION 'the write failed'; END $$;
		CREATE TRIGGER refuse_user_update BEFORE UPDATE ON users
			FOR EACH ROW EXECUTE FUNCTION refuse_user_update();`); err != nil {
		t.Fatalf("make the write fail: %v", err)
	}
}

// restoreUserUpdates removes what failUserUpdates installed.
func restoreUserUpdates(t *testing.T, env *publicDBEnv) {
	t.Helper()

	if _, err := env.PG.DB.Exec(`
		DROP TRIGGER refuse_user_update ON users;
		DROP FUNCTION refuse_user_update();`); err != nil {
		t.Fatalf("drop the failing write: %v", err)
	}
}

func credentialsVersion(t *testing.T, env *publicDBEnv, userID uuid.UUID) int {
	t.Helper()

	return countRows(t, env, `SELECT credentials_version FROM users WHERE id = $1`, userID)
}

// Two requests carrying the same link both find it unspent, because the read
// takes no lock. Holding the token row until both wait on their claim puts
// both of them inside that race every run; the claim then lets one through.
func TestDBConfirmPasswordResetLetsOnlyOneOfTwoConcurrentResetsThrough(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, user.Email)
	versionBefore := credentialsVersion(t, env, user.ID)
	client := env.authClient()

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the link: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM user_password_reset_tokens WHERE user_id = $1 FOR UPDATE`, user.ID); err != nil {
		t.Fatalf("hold the link row: %v", err)
	}

	candidates := []string{"first-new-password", "second-new-password"}
	errs := make(chan error, len(candidates))
	var wg sync.WaitGroup
	for _, candidate := range candidates {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
				Tenant:      tenantContext(tenant),
				Token:       link,
				NewPassword: candidate,
			})
			errs <- err
		}()
	}
	testutil.WaitForBlockedBackends(t, env.PG.DB, len(candidates))
	if err := held.Rollback(); err != nil {
		t.Fatalf("release the link row: %v", err)
	}
	wg.Wait()
	close(errs)

	// The request that lost the claim is answered as a replay of a spent link
	// is: confirmed, with its password never applied.
	for err := range errs {
		if err != nil {
			t.Fatalf("ConfirmPasswordReset: %v", err)
		}
	}

	signedIn := 0
	for _, candidate := range candidates {
		_, err := client.Login(context.Background(), &publirav1.LoginRequest{
			Tenant:   tenantContext(tenant),
			Email:    user.Email,
			Password: candidate,
		})
		switch {
		case err == nil:
			signedIn++
		case connect.CodeOf(err) != connect.CodeUnauthenticated:
			t.Fatalf("Login with %q: %v", candidate, err)
		}
	}
	if signedIn != 1 {
		t.Fatalf("passwords that sign in = %d, want exactly one of the two resets applied", signedIn)
	}
	if got := credentialsVersion(t, env, user.ID); got != versionBefore+1 {
		t.Fatalf("credentials_version = %d, want %d: one reset ends the sessions once", got, versionBefore+1)
	}
	if got := passwordChangedNotices(t, env, user.ID); got != 1 {
		t.Fatalf("queued password changed notices = %d, want 1 for the one reset applied", got)
	}
}

// passwordChangedNotices counts the password changed notices queued for the
// account.
func passwordChangedNotices(t *testing.T, env *publicDBEnv, userID uuid.UUID) int {
	t.Helper()

	return countRows(t, env, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_password_changed_notice_email'
		AND payload ->> 'user_id' = $1
	`, userID.String())
}

// A password set from a reset link is a change the owner may not have made —
// someone who read the mailbox long enough to follow the link — so it is
// reported to the account's address as a change from the account settings is.
// A second click on the same link changes nothing, and reports nothing.
func TestDBConfirmPasswordResetQueuesOnePasswordChangedNotice(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, user.Email)
	client := env.authClient()

	for attempt := range 2 {
		if _, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
			Tenant:      tenantContext(tenant),
			Token:       link,
			NewPassword: "brand-new-password",
		}); err != nil {
			t.Fatalf("ConfirmPasswordReset %d: %v", attempt+1, err)
		}
	}

	if got := passwordChangedNotices(t, env, user.ID); got != 1 {
		t.Fatalf("queued password changed notices = %d, want 1", got)
	}
	var tenantID string
	if err := env.PG.DB.QueryRow(`
		SELECT payload ->> 'tenant_id' FROM outbox_events
		WHERE event_type = 'reader_password_changed_notice_email'
	`).Scan(&tenantID); err != nil {
		t.Fatalf("read the queued notice: %v", err)
	}
	if tenantID != tenant.ID.String() {
		t.Fatalf("notice tenant_id = %q, want %q", tenantID, tenant.ID)
	}
}

// replaceLinkWhileARequestWaits stands in for the worker issuing a new link
// while a request carrying the old one is on its way: it locks the account row
// as the worker does, waits for the request started by send to queue behind it,
// deletes the unspent links the way the worker does before inserting a new one,
// and commits. It returns the request's error.
func replaceLinkWhileARequestWaits(t *testing.T, env *publicDBEnv, userID uuid.UUID, deleteUnspent string, send func() error) error {
	t.Helper()

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction replacing the link: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, userID); err != nil {
		t.Fatalf("lock the account: %v", err)
	}

	errs := make(chan error, 1)
	go func() { errs <- send() }()
	testutil.WaitForBlockedBackends(t, env.PG.DB, 1)
	if _, err := held.Exec(deleteUnspent, userID); err != nil {
		t.Fatalf("withdraw the link: %v", err)
	}
	if err := held.Commit(); err != nil {
		t.Fatalf("commit the withdrawal: %v", err)
	}
	return <-errs
}

// A reset request that arrives while the worker replaces its link waits for
// the account row rather than holding the link the worker is about to delete,
// so neither waits on the other. The link is gone by the time the request gets
// the account, and it is answered as a link that does not exist.
func TestDBConfirmPasswordResetRefusesALinkReplacedWhileItWaits(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, user.Email)
	client := env.authClient()

	err := replaceLinkWhileARequestWaits(t, env, user.ID,
		`DELETE FROM user_password_reset_tokens WHERE user_id = $1 AND completed_at IS NULL`,
		func() error {
			_, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
				Tenant:      tenantContext(tenant),
				Token:       link,
				NewPassword: "brand-new-password",
			})
			return err
		})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with a replaced link code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the password from before the refused reset: %v", err)
	}
}

// The confirmation of a sign-up link takes the account row before the link
// too, for the same reason, and a link replaced while it waited leaves the
// account unconfirmed.
func TestDBVerifyUserEmailRefusesALinkReplacedWhileItWaits(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	env.seedEmailVerificationToken(t, tenant.ID, user.ID, "verify-token", time.Now().Add(time.Hour))
	client := env.authClient()

	err := replaceLinkWhileARequestWaits(t, env, user.ID,
		`DELETE FROM user_email_verification_tokens WHERE user_id = $1 AND used_at IS NULL`,
		func() error {
			_, err := client.VerifyUserEmail(context.Background(), &publirav1.VerifyUserEmailRequest{
				Tenant: tenantContext(tenant),
				Token:  "verify-token",
			})
			return err
		})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("VerifyUserEmail with a replaced link code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	assertAccountConfirmed(t, env, user.ID, false)
}

// A reset that fails after it has claimed the link leaves the password, the
// sessions, and the link as they were, so the reader can follow the same link
// again once the database takes writes.
func TestDBConfirmPasswordResetRollsBackTheClaimWhenTheResetFails(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, user.Email)
	versionBefore := credentialsVersion(t, env, user.ID)
	client := env.authClient()

	failUserUpdates(t, env)
	_, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
		Tenant:      tenantContext(tenant),
		Token:       link,
		NewPassword: "brand-new-password",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ConfirmPasswordReset with the write failing code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	restoreUserUpdates(t, env)

	if spent := countRows(t, env, `
		SELECT count(*) FROM user_password_reset_tokens
		WHERE user_id = $1 AND completed_at IS NOT NULL
	`, user.ID); spent != 0 {
		t.Fatalf("spent links = %d, want the claim rolled back with the reset", spent)
	}
	if got := credentialsVersion(t, env, user.ID); got != versionBefore {
		t.Fatalf("credentials_version = %d, want %d", got, versionBefore)
	}
	if got := passwordChangedNotices(t, env, user.ID); got != 0 {
		t.Fatalf("queued password changed notices = %d, want none for a reset that did not take effect", got)
	}
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the password from before the failed reset: %v", err)
	}

	if _, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
		Tenant:      tenantContext(tenant),
		Token:       link,
		NewPassword: "brand-new-password",
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset with the same link again: %v", err)
	}
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    user.Email,
		Password: "brand-new-password",
	}); err != nil {
		t.Fatalf("Login with the password the retried reset set: %v", err)
	}
}

// A confirmation that fails after it has claimed the link leaves the link
// unspent, so the retry confirms the account rather than answering verified
// for one that is still waiting.
func TestDBVerifyUserEmailRollsBackTheClaimWhenActivationFails(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	env.seedEmailVerificationToken(t, tenant.ID, user.ID, "verify-token", time.Now().Add(time.Hour))
	client := env.authClient()

	failUserUpdates(t, env)
	_, err := client.VerifyUserEmail(context.Background(), &publirav1.VerifyUserEmailRequest{
		Tenant: tenantContext(tenant),
		Token:  "verify-token",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("VerifyUserEmail with the write failing code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	restoreUserUpdates(t, env)

	if spent := countRows(t, env, `
		SELECT count(*) FROM user_email_verification_tokens
		WHERE user_id = $1 AND used_at IS NOT NULL
	`, user.ID); spent != 0 {
		t.Fatalf("spent links = %d, want the claim rolled back with the confirmation", spent)
	}
	assertAccountConfirmed(t, env, user.ID, false)

	resp, err := client.VerifyUserEmail(context.Background(), &publirav1.VerifyUserEmailRequest{
		Tenant: tenantContext(tenant),
		Token:  "verify-token",
	})
	if err != nil {
		t.Fatalf("VerifyUserEmail with the same link again: %v", err)
	}
	if !resp.Verified {
		t.Fatal("verified = false, want true")
	}
	assertAccountConfirmed(t, env, user.ID, true)
}

// assertAccountConfirmed checks the two columns a followed sign-up link sets:
// the address confirmed, and the account active.
func assertAccountConfirmed(t *testing.T, env *publicDBEnv, userID uuid.UUID, want bool) {
	t.Helper()

	var verifiedAt sql.NullTime
	var status string
	if err := env.PG.DB.QueryRow(`SELECT email_verified_at, status FROM users WHERE id = $1`, userID).Scan(&verifiedAt, &status); err != nil {
		t.Fatalf("read the account: %v", err)
	}
	if verifiedAt.Valid != want || (status == "active") != want {
		t.Fatalf("email_verified_at set = %v, status = %q, want confirmed = %v", verifiedAt.Valid, status, want)
	}
}
