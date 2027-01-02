package mfachallenges

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBRunDeletesOnlyExpiredChallenges(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	cutoff := time.Date(2026, time.September, 3, 12, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "MFAPURGETEN1", "mfa-purge.example.com", "MFA Purge Tenant")
	otherTenant := pg.SeedTenant(t, "MFAPURGETEN2", "other-mfa-purge.example.com", "Other MFA Purge Tenant")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "MFAPURGEADM1", "admin@mfa-purge.example.com", "MFA Purge Admin")
	otherAdmin := pg.SeedTenantAdmin(t, otherTenant.ID, "MFAPURGEADM2", "admin@other-mfa-purge.example.com", "Other MFA Purge Admin")
	operator := pg.SeedPlatformOperator(t, "MFAPURGEOPR1", "operator@mfa-purge.example.com", "MFA Purge Operator")

	// Three expired tenant rows across two tenants and two expired operator
	// rows, plus three that must survive: one of each kind expiring exactly at
	// the cutoff (the window is exclusive) and one after.
	expired := []uuid.UUID{
		insertUsedChallenge(t, pg.DB, tenant.ID, admin.ID, cutoff.Add(-time.Hour)),
		insertUsedChallenge(t, pg.DB, tenant.ID, admin.ID, cutoff.Add(-time.Second)),
		insertUsedChallenge(t, pg.DB, otherTenant.ID, otherAdmin.ID, cutoff.Add(-5*time.Minute)),
		insertOperatorUsedChallenge(t, pg.DB, operator.ID, cutoff.Add(-time.Hour)),
		insertOperatorUsedChallenge(t, pg.DB, operator.ID, cutoff.Add(-time.Second)),
	}
	retained := []uuid.UUID{
		insertUsedChallenge(t, pg.DB, tenant.ID, admin.ID, cutoff),
		insertUsedChallenge(t, pg.DB, otherTenant.ID, otherAdmin.ID, cutoff.Add(time.Minute)),
		insertOperatorUsedChallenge(t, pg.DB, operator.ID, cutoff),
	}
	// A passkey ceremony left unfinished past its expiry goes the same way,
	// and one still open stays.
	expiredCeremony := insertWebauthnCeremony(t, pg.DB, tenant.ID, admin.ID, cutoff.Add(-time.Minute))
	openCeremony := insertWebauthnCeremony(t, pg.DB, otherTenant.ID, otherAdmin.ID, cutoff)
	expiredOperatorCeremony := insertOperatorWebauthnCeremony(t, pg.DB, operator.ID, cutoff.Add(-time.Minute))
	openOperatorCeremony := insertOperatorWebauthnCeremony(t, pg.DB, operator.ID, cutoff)
	// So does a signed-out session whose token has expired, on either side,
	// and one whose token has not stays.
	expiredSessions := []uuid.UUID{
		insertSignedOutSession(t, pg.DB, tenant.ID, admin.ID, cutoff.Add(-time.Minute)),
		insertOperatorSignedOutSession(t, pg.DB, operator.ID, cutoff.Add(-time.Minute)),
	}
	retainedSessions := []uuid.UUID{
		insertSignedOutSession(t, pg.DB, otherTenant.ID, otherAdmin.ID, cutoff),
		insertOperatorSignedOutSession(t, pg.DB, operator.ID, cutoff.Add(time.Minute)),
	}

	// The worker runs the purge as publira_content_stats, which reaches no
	// other platform_ table.
	purger := New(pg.OpenContentStatsDB(t))

	// A dry run reports the candidates and leaves every row in place.
	dry, err := purger.Run(context.Background(), Options{Cutoff: cutoff, DryRun: true})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if want := (Result{RowCount: 9, DryRun: true}); dry != want {
		t.Fatalf("dry run result = %+v, want %+v", dry, want)
	}
	if got := countUsedChallenges(t, pg.DB); got != 16 {
		t.Fatalf("rows after dry run = %d, want 16", got)
	}

	// ChunkSize below the candidate count forces the loop to iterate: two
	// chunks drain the tenant table's three rows, two more the operator
	// table's two, the second of which finds the end, one each the single
	// rows of the two ceremony and the two signed-out session tables, and one
	// each probes the five empty one-time link tables.
	result, err := purger.Run(context.Background(), Options{Cutoff: cutoff, ChunkSize: 2})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (Result{RowCount: 9, ChunkCount: 13}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if webauthnCeremonyExists(t, pg.DB, expiredCeremony) || webauthnCeremonyExists(t, pg.DB, expiredOperatorCeremony) {
		t.Fatal("an expired passkey ceremony survived the purge")
	}
	if !webauthnCeremonyExists(t, pg.DB, openCeremony) || !webauthnCeremonyExists(t, pg.DB, openOperatorCeremony) {
		t.Fatal("an open passkey ceremony was purged")
	}
	for _, jti := range expired {
		if usedChallengeExists(t, pg.DB, jti) {
			t.Fatalf("expired challenge %s survived the purge", jti)
		}
	}
	for _, jti := range retained {
		if !usedChallengeExists(t, pg.DB, jti) {
			t.Fatalf("retained challenge %s was purged", jti)
		}
	}
	for _, jti := range expiredSessions {
		if signedOutSessionExists(t, pg.DB, jti) {
			t.Fatalf("expired signed-out session %s survived the purge", jti)
		}
	}
	for _, jti := range retainedSessions {
		if !signedOutSessionExists(t, pg.DB, jti) {
			t.Fatalf("retained signed-out session %s was purged", jti)
		}
	}

	// Re-running finds nothing left to delete but still probes each table
	// once.
	again, err := purger.Run(context.Background(), Options{Cutoff: cutoff, ChunkSize: 2})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (Result{ChunkCount: 11}); again != want {
		t.Fatalf("second result = %+v, want %+v", again, want)
	}
}

func TestDBRunDeletesExpiredOneTimeLinksButAnEmailChangeItsNoticeStillNeeds(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	cutoff := time.Date(2026, time.December, 16, 12, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "LINKPURGETN1", "link-purge.example.com", "Link Purge Tenant")
	otherTenant := pg.SeedTenant(t, "LINKPURGETN2", "other-link-purge.example.com", "Other Link Purge Tenant")
	account := pg.SeedTenantAdmin(t, tenant.ID, "LINKPURGEAC1", "admin@link-purge.example.com", "Link Purge Admin")
	otherAccount := pg.SeedTenantAdmin(t, otherTenant.ID, "LINKPURGEAC2", "admin@other-link-purge.example.com", "Other Link Purge Admin")

	type link struct {
		table string
		id    uuid.UUID
	}
	var purged, kept []link
	for _, table := range []string{"user_email_verification_tokens", "user_password_reset_tokens", "user_email_change_tokens"} {
		// A spent link and an unspent one, both expired, across two tenants.
		purged = append(purged,
			link{table, insertOneTimeLink(t, pg.DB, table, tenant.ID, account.ID, cutoff.Add(-time.Second), true)},
			link{table, insertOneTimeLink(t, pg.DB, table, otherTenant.ID, otherAccount.ID, cutoff.Add(-30*24*time.Hour), false)},
		)
		// One expiring exactly at the cutoff (the window is exclusive), and an
		// unspent one still open.
		kept = append(kept,
			link{table, insertOneTimeLink(t, pg.DB, table, otherTenant.ID, otherAccount.ID, cutoff, true)},
			link{table, insertOneTimeLink(t, pg.DB, table, tenant.ID, account.ID, cutoff.Add(time.Hour), false)},
		)
	}
	// An expired change request whose notice the outbox still owes stays, on
	// either side and in every state the notice can be owed in. One whose
	// notice was sent goes.
	for _, notice := range []struct {
		key    func(uuid.UUID) string
		status string
	}{
		{outbox.ReaderEmailChangedNoticeEmailIdempotencyKey, "pending"},
		{outbox.ReaderEmailChangedNoticeEmailIdempotencyKey, "processing"},
		{outbox.AdminEmailChangedNoticeEmailIdempotencyKey, "dead"},
	} {
		id := insertOneTimeLink(t, pg.DB, "user_email_change_tokens", tenant.ID, account.ID, cutoff.Add(-60*24*time.Hour), true)
		insertNoticeEvent(t, pg.DB, tenant.ID, notice.key(id), notice.status)
		kept = append(kept, link{"user_email_change_tokens", id})
	}
	sent := insertOneTimeLink(t, pg.DB, "user_email_change_tokens", tenant.ID, account.ID, cutoff.Add(-time.Hour), true)
	insertNoticeEvent(t, pg.DB, tenant.ID, outbox.ReaderEmailChangedNoticeEmailIdempotencyKey(sent), "done")
	purged = append(purged, link{"user_email_change_tokens", sent})

	purger := New(pg.OpenContentStatsDB(t))

	dry, err := purger.Run(context.Background(), Options{Cutoff: cutoff, DryRun: true})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if want := (Result{RowCount: int64(len(purged)), DryRun: true}); dry != want {
		t.Fatalf("dry run result = %+v, want %+v", dry, want)
	}
	for _, l := range purged {
		if !oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("the dry run deleted %s %s", l.table, l.id)
		}
	}

	result, err := purger.Run(context.Background(), Options{Cutoff: cutoff})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if result.RowCount != int64(len(purged)) {
		t.Fatalf("deleted %d rows, want %d", result.RowCount, len(purged))
	}
	for _, l := range purged {
		if oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("%s %s survived the purge", l.table, l.id)
		}
	}
	for _, l := range kept {
		if !oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("%s %s was purged", l.table, l.id)
		}
	}
}

func TestDBRunDeletesExpiredOperatorLinksButAnEmailChangeItsNoticeStillNeeds(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	cutoff := time.Date(2026, time.December, 17, 12, 0, 0, 0, time.UTC)
	operator := pg.SeedPlatformOperator(t, "LINKPURGEOP1", "operator@link-purge.example.com", "Link Purge Operator")
	otherOperator := pg.SeedPlatformOperator(t, "LINKPURGEOP2", "other-operator@link-purge.example.com", "Other Link Purge Operator")

	type link struct {
		table string
		id    uuid.UUID
	}
	var purged, kept []link
	for _, table := range []string{"platform_user_password_reset_tokens", "platform_user_email_change_tokens"} {
		// A spent link and an unspent one, both expired, of two operators.
		purged = append(purged,
			link{table, insertOperatorLink(t, pg.DB, table, operator.ID, cutoff.Add(-time.Second), true)},
			link{table, insertOperatorLink(t, pg.DB, table, otherOperator.ID, cutoff.Add(-30*24*time.Hour), false)},
		)
		// One expiring exactly at the cutoff (the window is exclusive), and an
		// unspent one still open.
		kept = append(kept,
			link{table, insertOperatorLink(t, pg.DB, table, otherOperator.ID, cutoff, true)},
			link{table, insertOperatorLink(t, pg.DB, table, operator.ID, cutoff.Add(time.Hour), false)},
		)
	}
	// An expired change request whose notice the outbox still owes stays, in
	// every state the notice can be owed in. One whose notice was sent goes.
	for _, status := range []string{"pending", "processing", "dead"} {
		id := insertOperatorLink(t, pg.DB, "platform_user_email_change_tokens", operator.ID, cutoff.Add(-60*24*time.Hour), true)
		insertOperatorNoticeEvent(t, pg.DB, outbox.PlatformEmailChangedNoticeEmailIdempotencyKey(id), status)
		kept = append(kept, link{"platform_user_email_change_tokens", id})
	}
	sent := insertOperatorLink(t, pg.DB, "platform_user_email_change_tokens", operator.ID, cutoff.Add(-time.Hour), true)
	insertOperatorNoticeEvent(t, pg.DB, outbox.PlatformEmailChangedNoticeEmailIdempotencyKey(sent), "done")
	purged = append(purged, link{"platform_user_email_change_tokens", sent})

	// The worker runs the purge as publira_content_stats, which reads no more
	// of these rows than their ids and expiries.
	purger := New(pg.OpenContentStatsDB(t))

	dry, err := purger.Run(context.Background(), Options{Cutoff: cutoff, DryRun: true})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if want := (Result{RowCount: int64(len(purged)), DryRun: true}); dry != want {
		t.Fatalf("dry run result = %+v, want %+v", dry, want)
	}
	for _, l := range purged {
		if !oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("the dry run deleted %s %s", l.table, l.id)
		}
	}

	result, err := purger.Run(context.Background(), Options{Cutoff: cutoff})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if result.RowCount != int64(len(purged)) {
		t.Fatalf("deleted %d rows, want %d", result.RowCount, len(purged))
	}
	for _, l := range purged {
		if oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("%s %s survived the purge", l.table, l.id)
		}
	}
	for _, l := range kept {
		if !oneTimeLinkExists(t, pg.DB, l.table, l.id) {
			t.Fatalf("%s %s was purged", l.table, l.id)
		}
	}
}

func TestDBRunRejectsTenantScopedRole(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	pg.SeedTenant(t, "MFAPURGERLS1", "rls-mfa-purge.example.com", "RLS MFA Purge")

	_, err := New(pg.OpenAdminDB(t)).Run(context.Background(), Options{Cutoff: time.Now().UTC()})
	if err == nil || !strings.Contains(err.Error(), "reaches every tenant") {
		t.Fatalf("Run error = %v, want the every-tenant requirement", err)
	}
}

func TestDBChunkQueryHasEligibleIndex(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin explain transaction: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	// Small tables tempt the planner into a sequential scan; the purge only
	// stays chunk-sized on large ones, where the index scan is what matters.
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable sequential scans: %v", err)
	}
	for _, table := range usedChallengeTables {
		args := append([]any{time.Now().UTC(), 10}, noticeKeyPrefixes(table.noticeEvents)...)
		plan := explain(ctx, t, tx, deleteChunkSQL(table.name, table.key, table.noticeEvents), args...)
		if !strings.Contains(plan, table.index) {
			t.Fatalf("plan for %s does not use %s:\n%s", table.name, table.index, plan)
		}
		// The owed notice is looked up per row, so it has to be an index
		// probe rather than a scan of the whole outbox.
		if len(table.noticeEvents) > 0 && !strings.Contains(plan, "outbox_events_idempotency_key_key") {
			t.Fatalf("plan for %s does not look its notices up by idempotency key:\n%s", table.name, plan)
		}
	}
}

func explain(ctx context.Context, t *testing.T, tx *sql.Tx, query string, args ...any) string {
	t.Helper()
	rows, err := tx.QueryContext(ctx, "EXPLAIN (COSTS OFF) "+query, args...)
	if err != nil {
		t.Fatalf("explain chunk query: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var plan strings.Builder
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("scan plan: %v", err)
		}
		plan.WriteString(line)
		plan.WriteByte('\n')
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate plan: %v", err)
	}
	return plan.String()
}

func insertUsedChallenge(t *testing.T, db *sql.DB, tenantID, userID uuid.UUID, expiresAt time.Time) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	jti := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO user_mfa_used_challenges (jti, tenant_id, user_id, expires_at)
		VALUES ($1, $2, $3, $4)
	`, jti, tenantID, userID, expiresAt); err != nil {
		t.Fatalf("insert used challenge: %v", err)
	}
	return jti
}

func insertOperatorUsedChallenge(t *testing.T, db *sql.DB, platformUserID uuid.UUID, expiresAt time.Time) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	jti := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO platform_user_mfa_used_challenges (jti, platform_user_id, expires_at)
		VALUES ($1, $2, $3)
	`, jti, platformUserID, expiresAt); err != nil {
		t.Fatalf("insert operator used challenge: %v", err)
	}
	return jti
}

func countUsedChallenges(t *testing.T, db *sql.DB) int64 {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int64
	if err := db.QueryRowContext(ctx, `
		SELECT (SELECT count(*) FROM user_mfa_used_challenges)
			+ (SELECT count(*) FROM platform_user_mfa_used_challenges)
			+ (SELECT count(*) FROM user_webauthn_ceremonies)
			+ (SELECT count(*) FROM platform_user_webauthn_ceremonies)
			+ (SELECT count(*) FROM user_signed_out_sessions)
			+ (SELECT count(*) FROM platform_user_signed_out_sessions)
	`).Scan(&count); err != nil {
		t.Fatalf("count used challenges: %v", err)
	}
	return count
}

func usedChallengeExists(t *testing.T, db *sql.DB, jti uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM user_mfa_used_challenges WHERE jti = $1)
			OR EXISTS (SELECT 1 FROM platform_user_mfa_used_challenges WHERE jti = $1)
	`, jti).Scan(&exists); err != nil {
		t.Fatalf("look up used challenge: %v", err)
	}
	return exists
}

func insertWebauthnCeremony(t *testing.T, db *sql.DB, tenantID, userID uuid.UUID, expiresAt time.Time) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	challenge := uuid.Must(uuid.NewV7()).String()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO user_webauthn_ceremonies (challenge, tenant_id, user_id, relying_party, ceremony, rp_id, expires_at)
		VALUES ($1, $2, $3, 'admin_console', 'authentication', 'mfa-purge.example.com', $4)
	`, challenge, tenantID, userID, expiresAt); err != nil {
		t.Fatalf("insert webauthn ceremony: %v", err)
	}
	return challenge
}

func insertOperatorWebauthnCeremony(t *testing.T, db *sql.DB, platformUserID uuid.UUID, expiresAt time.Time) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	challenge := uuid.Must(uuid.NewV7()).String()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO platform_user_webauthn_ceremonies (challenge, platform_user_id, ceremony, rp_id, expires_at)
		VALUES ($1, $2, 'authentication', 'platform.example.com', $3)
	`, challenge, platformUserID, expiresAt); err != nil {
		t.Fatalf("insert operator webauthn ceremony: %v", err)
	}
	return challenge
}

func webauthnCeremonyExists(t *testing.T, db *sql.DB, challenge string) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM user_webauthn_ceremonies WHERE challenge = $1)
			OR EXISTS (SELECT 1 FROM platform_user_webauthn_ceremonies WHERE challenge = $1)
	`, challenge).Scan(&exists); err != nil {
		t.Fatalf("look up webauthn ceremony: %v", err)
	}
	return exists
}

func insertSignedOutSession(t *testing.T, db *sql.DB, tenantID, userID uuid.UUID, expiresAt time.Time) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	jti := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO user_signed_out_sessions (jti, tenant_id, user_id, expires_at)
		VALUES ($1, $2, $3, $4)
	`, jti, tenantID, userID, expiresAt); err != nil {
		t.Fatalf("insert signed-out session: %v", err)
	}
	return jti
}

func insertOperatorSignedOutSession(t *testing.T, db *sql.DB, platformUserID uuid.UUID, expiresAt time.Time) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	jti := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO platform_user_signed_out_sessions (jti, platform_user_id, expires_at)
		VALUES ($1, $2, $3)
	`, jti, platformUserID, expiresAt); err != nil {
		t.Fatalf("insert operator signed-out session: %v", err)
	}
	return jti
}

func signedOutSessionExists(t *testing.T, db *sql.DB, jti uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM user_signed_out_sessions WHERE jti = $1)
			OR EXISTS (SELECT 1 FROM platform_user_signed_out_sessions WHERE jti = $1)
	`, jti).Scan(&exists); err != nil {
		t.Fatalf("look up signed-out session: %v", err)
	}
	return exists
}

// insertOneTimeLink writes a row of one of the one-time link tables, spent or
// not. Every token hash is unique in its table, so each row derives its hashes
// from its id.
func insertOneTimeLink(t *testing.T, db *sql.DB, table string, tenantID, userID uuid.UUID, expiresAt time.Time, spent bool) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	id := uuid.Must(uuid.NewV7())
	var spentAt sql.NullTime
	if spent {
		spentAt = sql.NullTime{Time: expiresAt.Add(-time.Minute), Valid: true}
	}
	var query string
	switch table {
	case "user_email_verification_tokens":
		query = `
			INSERT INTO user_email_verification_tokens (id, tenant_id, user_id, token_hash, expires_at, used_at)
			VALUES ($1, $2, $3, $4, $5, $6)`
	case "user_password_reset_tokens":
		query = `
			INSERT INTO user_password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at, completed_at)
			VALUES ($1, $2, $3, $4, $5, $6)`
	case "user_email_change_tokens":
		query = `
			INSERT INTO user_email_change_tokens (
				id, tenant_id, user_id, current_email, new_email,
				current_email_token_hash, new_email_token_hash, expires_at, completed_at
			)
			VALUES ($1, $2, $3, 'old@link-purge.example.com', 'new@link-purge.example.com',
				'current-' || $4, 'new-' || $4, $5, $6)`
	default:
		t.Fatalf("no one-time link table %s", table)
	}
	if _, err := db.ExecContext(ctx, query, id, tenantID, userID, id.String(), expiresAt, spentAt); err != nil {
		t.Fatalf("insert into %s: %v", table, err)
	}
	return id
}

// oneTimeLinkExists takes the table name from the test's own list, never from
// input, which is what makes formatting it into the statement safe.
func oneTimeLinkExists(t *testing.T, db *sql.DB, table string, id uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM `+table+` WHERE id = $1)`, id).Scan(&exists); err != nil {
		t.Fatalf("look up %s: %v", table, err)
	}
	return exists
}

// insertNoticeEvent writes an outbox event of the email change notice under
// key, in status.
func insertNoticeEvent(t *testing.T, db *sql.DB, tenantID uuid.UUID, key, status string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	eventType, _, _ := strings.Cut(key, ":")
	if _, err := db.ExecContext(ctx, `
		INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key, status)
		VALUES ($1, $2, $3, jsonb_build_object('tenant_id', $6::text), $4, $5)
	`, uuid.Must(uuid.NewV7()), tenantID, eventType, key, status, tenantID.String()); err != nil {
		t.Fatalf("insert notice event: %v", err)
	}
}

// insertOperatorLink writes a row of one of the operators' one-time link
// tables, spent or not, deriving its unique token hashes from its id as
// insertOneTimeLink does.
func insertOperatorLink(t *testing.T, db *sql.DB, table string, platformUserID uuid.UUID, expiresAt time.Time, spent bool) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	id := uuid.Must(uuid.NewV7())
	var completedAt sql.NullTime
	if spent {
		completedAt = sql.NullTime{Time: expiresAt.Add(-time.Minute), Valid: true}
	}
	var query string
	switch table {
	case "platform_user_password_reset_tokens":
		query = `
			INSERT INTO platform_user_password_reset_tokens (id, platform_user_id, token_hash, expires_at, completed_at)
			VALUES ($1, $2, $3, $4, $5)`
	case "platform_user_email_change_tokens":
		query = `
			INSERT INTO platform_user_email_change_tokens (
				id, platform_user_id, current_email, new_email,
				current_email_token_hash, new_email_token_hash, expires_at, completed_at
			)
			VALUES ($1, $2, 'old@link-purge.example.com', 'new@link-purge.example.com',
				'current-' || $3, 'new-' || $3, $4, $5)`
	default:
		t.Fatalf("no operator link table %s", table)
	}
	if _, err := db.ExecContext(ctx, query, id, platformUserID, id.String(), expiresAt, completedAt); err != nil {
		t.Fatalf("insert into %s: %v", table, err)
	}
	return id
}

// insertOperatorNoticeEvent writes an outbox event of the operator's email
// change notice under key, in status. The platform console's mail belongs to
// no tenant.
func insertOperatorNoticeEvent(t *testing.T, db *sql.DB, key, status string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	eventType, tokenID, _ := strings.Cut(key, ":")
	if _, err := db.ExecContext(ctx, `
		INSERT INTO outbox_events (id, event_type, payload, idempotency_key, status)
		VALUES ($1, $2, jsonb_build_object('token_id', $5::text), $3, $4)
	`, uuid.Must(uuid.NewV7()), eventType, key, status, tokenID); err != nil {
		t.Fatalf("insert notice event: %v", err)
	}
}
