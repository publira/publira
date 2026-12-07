package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// insufficientPrivilege is the SQLSTATE PostgreSQL raises when a row would break
// a row-level security policy.
const insufficientPrivilege = "42501"

// These tests bypass the handlers and talk to PostgreSQL as publira_admin
// directly. The RPC-level cases prove the handlers filter by tenant; these prove
// the database refuses to hand over another tenant's rows even when a query
// forgets to, which is the guarantee the admin API leans on.

// seedSeriesOwnedBy inserts a series straight into the database (superuser, no
// RLS) so the row exists for a tenant nobody in the test is signed in as.
func seedSeriesOwnedBy(t *testing.T, env *adminDBEnv, tenantID uuid.UUID, publicID, title string) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	seriesID := uuid.Must(uuid.NewV7())
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO series (id, tenant_id, public_id)
		VALUES ($1, $2, $3)
	`, seriesID, tenantID, publicID); err != nil {
		t.Fatalf("insert series %s: %v", publicID, err)
	}
	env.PG.SeedSeriesTranslation(t, tenantID, seriesID, "ja", title, "")
	return seriesID
}

func TestDBRLSHidesRowsOfAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	mine := seedSeriesOwnedBy(t, env, first.Tenant.ID, "SERIESA0001", "Tenant A Series")
	theirs := seedSeriesOwnedBy(t, env, second.Tenant.ID, "SERIESB0001", "Tenant B Series")

	env.withTenantConn(t, first.Tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM series").Scan(&visible); err != nil {
			t.Fatalf("count series: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible series = %d, want only the one owned by tenant A", visible)
		}

		var title string
		err := conn.QueryRowContext(ctx, "SELECT title FROM series_translations WHERE series_id = $1", theirs).Scan(&title)
		if err == nil {
			t.Fatalf("read tenant B series as tenant A: got %q, want no rows", title)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read tenant B series error = %v, want sql.ErrNoRows", err)
		}

		if err := conn.QueryRowContext(ctx, "SELECT title FROM series_translations WHERE series_id = $1", mine).Scan(&title); err != nil {
			t.Fatalf("read own series: %v", err)
		}
		if title != "Tenant A Series" {
			t.Fatalf("own series title = %q, want Tenant A Series", title)
		}
	})
}

func TestDBRLSHidesNotificationsOfAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	mine := insertAdminNotification(t, env, first.Tenant.ID, first.User.ID, "episode_published", "episode:mine", `{"episode_id":"mine"}`)
	theirs := insertAdminNotification(t, env, second.Tenant.ID, second.User.ID, "episode_published", "episode:theirs", `{"episode_id":"theirs"}`)
	// A bell is one admin's own, so a second admin of the same tenant is hidden
	// as well as the other tenant.
	peer := env.PG.SeedTenantAdmin(t, first.Tenant.ID, "ADMINA000002", "peer@tenant-a.example.com", "Peer Admin")
	insertAdminNotification(t, env, first.Tenant.ID, peer.ID, "episode_published", "episode:peer", `{"episode_id":"peer"}`)

	env.withTenantConn(t, first.Tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, false)", first.User.ID.String()); err != nil {
			t.Fatalf("set app.current_user_id: %v", err)
		}
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM notifications").Scan(&visible); err != nil {
			t.Fatalf("count notifications: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible notifications = %d, want only the one filed for this admin", visible)
		}

		var notificationType string
		err := conn.QueryRowContext(ctx, "SELECT notification_type FROM notifications WHERE id = $1", theirs).Scan(&notificationType)
		if err == nil {
			t.Fatalf("read tenant B notification as tenant A: got %q, want no rows", notificationType)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read tenant B notification error = %v, want sql.ErrNoRows", err)
		}

		if err := conn.QueryRowContext(ctx, "SELECT notification_type FROM notifications WHERE id = $1", mine).Scan(&notificationType); err != nil {
			t.Fatalf("read own notification: %v", err)
		}
		if notificationType != "episode_published" {
			t.Fatalf("own notification type = %q, want episode_published", notificationType)
		}
	})
}

// The MFA tables hold an encrypted authenticator secret and the hashes of the
// codes that stand in for it, so what one tenant can reach of another's is
// worth stating on its own rather than leaving to the shared policy shape.
func TestDBRLSHidesMfaEnrollmentsOfAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	seedMfaEnrollmentOwnedBy(t, env, first.Tenant.ID, first.User.ID)
	seedMfaEnrollmentOwnedBy(t, env, second.Tenant.ID, second.User.ID)

	env.withTenantConn(t, first.Tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM user_mfa_totp").Scan(&visible); err != nil {
			t.Fatalf("count user_mfa_totp: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible user_mfa_totp rows = %d, want only the one owned by tenant A", visible)
		}

		var secret string
		err := conn.QueryRowContext(ctx, "SELECT secret_encrypted FROM user_mfa_totp WHERE user_id = $1", second.User.ID).Scan(&secret)
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read tenant B mfa secret as tenant A: err = %v, want sql.ErrNoRows", err)
		}

		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", second.User.ID).Scan(&visible); err != nil {
			t.Fatalf("count tenant B recovery codes: %v", err)
		}
		if visible != 0 {
			t.Fatalf("visible tenant B recovery codes = %d, want none", visible)
		}

		// Both policies carry a WITH CHECK, so planting an enrollment or a
		// recovery code on someone else's account is refused outright rather
		// than merely hidden afterwards.
		updated, err := conn.ExecContext(ctx, `
			UPDATE user_mfa_totp SET secret_encrypted = 'planted' WHERE user_id = $1
		`, second.User.ID)
		if err != nil {
			t.Fatalf("update tenant B mfa secret: %v", err)
		}
		if affected, _ := updated.RowsAffected(); affected != 0 {
			t.Fatalf("update of tenant B mfa secret affected %d rows, want 0", affected)
		}

		_, err = conn.ExecContext(ctx, `
			INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted, enabled_at)
			VALUES ($1, $2, $3, now())
		`, second.User.ID, second.Tenant.ID, "planted")
		assertInsufficientPrivilege(t, err, "insert user_mfa_totp for another tenant")

		_, err = conn.ExecContext(ctx, `
			INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash)
			VALUES ($1, $2, $3, $4)
		`, uuid.Must(uuid.NewV7()), second.Tenant.ID, second.User.ID, "planted")
		assertInsufficientPrivilege(t, err, "insert user_mfa_recovery_codes for another tenant")
	})

	if count := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE secret_encrypted = $1", "planted"); count != 0 {
		t.Fatalf("planted user_mfa_totp rows = %d, want 0", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE code_hash = $1", "planted"); count != 0 {
		t.Fatalf("planted user_mfa_recovery_codes rows = %d, want 0", count)
	}
}

// A completed read is one reader's to write, and the console's to read for
// its own tenant alone: a statement shares a subscription payment among the
// episodes its subscriber finished, and the console closes statements.
func TestDBRLSShowsTheConsoleItsOwnTenantsEpisodeReads(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	read := func(tenantID uuid.UUID, prefix string) (uuid.UUID, uuid.UUID) {
		t.Helper()
		series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: prefix + "SERIES1"})
		episode := env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: prefix + "EPISODE1", Status: testutil.EpisodeStatusPublished})
		reader := env.PG.SeedEndUser(t, tenantID, prefix+"READER01", "reader@"+prefix+".example.com", "Reader")
		if _, err := env.PG.DB.ExecContext(context.Background(),
			"INSERT INTO episode_reads (id, tenant_id, user_id, episode_id) VALUES ($1, $2, $3, $4)",
			uuid.Must(uuid.NewV7()), tenantID, reader.ID, episode.ID,
		); err != nil {
			t.Fatalf("insert the episode read of %s: %v", prefix, err)
		}
		return reader.ID, episode.ID
	}
	reader, episode := read(first.Tenant.ID, "RLSA")
	read(second.Tenant.ID, "RLSB")
	unread := env.PG.SeedEpisode(t, first.Tenant.ID, env.PG.SeedSeries(t, first.Tenant.ID, testutil.SeriesSeed{PublicID: "RLSASERIES2"}).ID,
		testutil.EpisodeSeed{PublicID: "RLSAEPISODE2", Status: testutil.EpisodeStatusPublished})

	env.withTenantConn(t, first.Tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM episode_reads").Scan(&visible); err != nil {
			t.Fatalf("count episode_reads: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible episode reads = %d, want only the one of this tenant", visible)
		}

		inserted, err := conn.ExecContext(ctx,
			"INSERT INTO episode_reads (id, tenant_id, user_id, episode_id) VALUES ($1, $2, $3, $4)",
			uuid.Must(uuid.NewV7()), first.Tenant.ID, reader, unread.ID,
		)
		if err == nil {
			t.Fatalf("write a reader's episode read succeeded: %#v", inserted)
		}
		assertInsufficientPrivilege(t, err, "write a reader's episode read")

		updated, err := conn.ExecContext(ctx, "UPDATE episode_reads SET read_at = now() WHERE episode_id = $1", episode)
		if err != nil {
			t.Fatalf("attempt to update a reader's episode read: %v", err)
		}
		if changed, err := updated.RowsAffected(); err != nil {
			t.Fatalf("update rows affected: %v", err)
		} else if changed != 0 {
			t.Fatalf("updated %d episode reads, want 0", changed)
		}
	})
}

func assertInsufficientPrivilege(t *testing.T, err error, what string) {
	t.Helper()

	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilege {
		t.Fatalf("%s error = %v, want SQLSTATE %s", what, err, insufficientPrivilege)
	}
}

// seedMfaEnrollmentOwnedBy writes an enrolled account straight into the
// database (superuser, no RLS) so the rows exist for a tenant nobody in the
// test is signed in as.
func seedMfaEnrollmentOwnedBy(t *testing.T, env *adminDBEnv, tenantID, userID uuid.UUID) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted, enabled_at)
		VALUES ($1, $2, $3, now())
	`, userID, tenantID, "enc:v1:k1:nonce:ciphertext"); err != nil {
		t.Fatalf("insert user_mfa_totp for %s: %v", userID, err)
	}
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash)
		VALUES ($1, $2, $3, $4)
	`, uuid.Must(uuid.NewV7()), tenantID, userID, "$2a$10$notarealhash"); err != nil {
		t.Fatalf("insert user_mfa_recovery_codes for %s: %v", userID, err)
	}
}

func TestDBRLSRefusesWritesToAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	theirs := seedSeriesOwnedBy(t, env, second.Tenant.ID, "SERIESB0001", "Tenant B Series")

	env.withTenantConn(t, first.Tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		// An UPDATE / DELETE that forgets its tenant predicate must not silently
		// reach across: the policy hides the row, so nothing matches.
		updated, err := conn.ExecContext(ctx, "UPDATE series_translations SET title = 'Hijacked' WHERE series_id = $1", theirs)
		if err != nil {
			t.Fatalf("update tenant B series: %v", err)
		}
		if affected, _ := updated.RowsAffected(); affected != 0 {
			t.Fatalf("update affected %d rows, want 0", affected)
		}

		deleted, err := conn.ExecContext(ctx, "DELETE FROM series WHERE id = $1", theirs)
		if err != nil {
			t.Fatalf("delete tenant B series: %v", err)
		}
		if affected, _ := deleted.RowsAffected(); affected != 0 {
			t.Fatalf("delete affected %d rows, want 0", affected)
		}

		// Writing a row stamped with someone else's tenant is rejected outright
		// by the policy's WITH CHECK clause.
		_, err = conn.ExecContext(ctx, `
			INSERT INTO series (id, tenant_id, public_id)
			VALUES ($1, $2, $3)
		`, uuid.Must(uuid.NewV7()), second.Tenant.ID, "SERIESB0002")
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilege {
			t.Fatalf("insert for another tenant error = %v, want SQLSTATE %s", err, insufficientPrivilege)
		}
	})

	if count := env.countRows(t, "SELECT count(*) FROM series_translations WHERE title = $1", "Tenant B Series"); count != 1 {
		t.Fatalf("tenant B series survived = %d, want 1", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series WHERE public_id = $1", "SERIESB0002"); count != 0 {
		t.Fatalf("planted series rows = %d, want 0", count)
	}
}

// TestDBRLSHidesEverythingWithoutTenantSetting pins the fail-closed direction:
// a connection that never set app.current_tenant_id sees nothing, so a code path
// that skips the tenant-scoping interceptor cannot leak data across tenants.
func TestDBRLSHidesEverythingWithoutTenantSetting(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	seedSeriesOwnedBy(t, env, first.Tenant.ID, "SERIESA0001", "Tenant A Series")
	seedSeriesOwnedBy(t, env, second.Tenant.ID, "SERIESB0001", "Tenant B Series")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := env.PG.OpenAdminDB(t)
	var visible int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM series").Scan(&visible); err != nil {
		t.Fatalf("count series: %v", err)
	}
	if visible != 0 {
		t.Fatalf("series visible without a tenant setting = %d, want 0", visible)
	}
}

// TestDBRLSAppliesToHandlerConnections is the same guarantee seen from the RPC
// side: a series only the database knows about shows up for its owner and for
// nobody else, without the test having created it through the API.
func TestDBRLSAppliesToHandlerConnections(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	seedSeriesOwnedBy(t, env, second.Tenant.ID, "SERIESB0001", "Tenant B Series")
	client := env.seriesClient()

	theirs, err := client.ListSeries(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: second.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListSeries for tenant B: %v", err)
	}
	if len(theirs.Series) != 1 {
		t.Fatalf("tenant B series count = %d, want 1", len(theirs.Series))
	}

	mine, err := client.ListSeries(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: first.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListSeries for tenant A: %v", err)
	}
	if len(mine.Series) != 0 {
		t.Fatalf("tenant A series count = %d, want 0", len(mine.Series))
	}
}
