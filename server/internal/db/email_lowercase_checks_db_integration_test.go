package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/testutil"
)

// The migration versions this file steps between: the one that lowercased the
// addresses accounts held, the ones that lowercase what it left, and the one
// that validates the constraints refusing any other form.
const (
	emailAddressesLowercasedRemainingVersion = 20261212154232
	validateEmailLowercaseChecksVersion      = 20261212154235
)

// What 20261211054201_email_addresses_lowercased left as stored, and what the
// release before it wrote as typed afterwards, is lowercased, and accounts
// whose addresses then differ only by case are moved apart first, so that
// afterwards no address differs from its lowercase and no two accounts of one
// tenant, or two operators, share one in any case.
func TestDBEmailAddressesLowercasedRemainingMigration(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	// Behind the migrations under test, so the rows seeded below are rows they
	// find rather than rows the constraints refuse.
	pg.MigrateTo(t, emailAddressesLowercasedVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenantA := pg.SeedTenantOnOlderSchema(t, "TENANTLRA", "lr-a.example.com", "Tenant A")
	tenantB := pg.SeedTenantOnOlderSchema(t, "TENANTLRB", "lr-b.example.com", "Tenant B")
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	type seeded struct {
		id       uuid.UUID
		publicID string
	}
	insertUser := func(tenantID uuid.UUID, publicID, email string, verified bool, createdAt time.Time) seeded {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		var verifiedAt any
		if verified {
			verifiedAt = createdAt
		}
		mustExec(t, ctx, db, `
			INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, created_at, email_verified_at)
			VALUES ($1, $2, $3, $4, 'x', 'Reader', $5, $6)
		`, id, tenantID, publicID, email, createdAt, verifiedAt)
		return seeded{id: id, publicID: publicID}
	}
	asTyped := insertUser(tenantA.ID, "AsTypedLr1", "Jane.Doe@Example.COM", true, start)
	lowered := insertUser(tenantA.ID, "LoweredLr2", "mary@example.com", true, start)
	// A pair the migration before passed over: the account that proved the
	// address keeps it, lowercased, though the other is older and already holds
	// the lowercase.
	unproven := insertUser(tenantA.ID, "UnprovenLr3", "john@example.com", false, start)
	keeper := insertUser(tenantA.ID, "KeeperLr4", "JOHN@example.com", true, start.Add(time.Hour))
	// The tag the moved account would take is held, so it takes the next one.
	tagHolder := insertUser(tenantA.ID, "TagHolderLr5", "john+unprovenlr3@example.com", true, start)
	// An address with no room for a tag.
	fullDomain := "@" + strings.Join([]string{strings.Repeat("a", 63), strings.Repeat("b", 63), strings.Repeat("c", 63), strings.Repeat("d", 60)}, ".")
	fullFirst := insertUser(tenantA.ID, "NoRoomLr6", "Y"+fullDomain, true, start)
	fullSecond := insertUser(tenantA.ID, "NoRoomLr7", "y"+fullDomain, true, start.Add(time.Hour))
	// The same address at another tenant is another account, not a collision.
	elsewhere := insertUser(tenantB.ID, "ElsewhereLr8", "John@Example.com", false, start)

	insertOperator := func(publicID, email string, createdAt time.Time) seeded {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO platform_users (id, public_id, email, password_hash, name, created_at)
			VALUES ($1, $2, $3, 'x', 'Operator', $4)
		`, id, publicID, email, createdAt)
		return seeded{id: id, publicID: publicID}
	}
	firstOperator := insertOperator("OpFirstLr9", "Ops@Example.com", start)
	secondOperator := insertOperator("OpSecondLr10", "ops@example.com", start.Add(time.Hour))
	aloneOperator := insertOperator("OpAloneLr11", "Admin@Example.com", start)

	// Email changes under way, which name the address they change from.
	insertUserChange := func(userID uuid.UUID, currentEmail string) uuid.UUID {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO user_email_change_tokens (id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
			VALUES ($1, $2, $3, $4, 'new@example.com', $5, $6, now() + interval '1 hour')
		`, id, tenantA.ID, userID, currentEmail, "current-"+id.String(), "new-"+id.String())
		return id
	}
	unprovenChange := insertUserChange(unproven.id, "john@example.com")
	noRoomChange := insertUserChange(fullSecond.id, "y"+fullDomain)
	operatorChange := uuid.Must(uuid.NewV7())
	mustExec(t, ctx, db, `
		INSERT INTO platform_user_email_change_tokens (id, platform_user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
		VALUES ($1, $2, 'ops@example.com', 'new@example.com', $3, $4, now() + interval '1 hour')
	`, operatorChange, secondOperator.id, "current-"+operatorChange.String(), "new-"+operatorChange.String())

	pg.MigrateTo(t, validateEmailLowercaseChecksVersion)

	for _, tc := range []struct {
		name  string
		table string
		id    uuid.UUID
		want  string
	}{
		{name: "a change under way follows the account to its tag", table: "user_email_change_tokens", id: unprovenChange, want: "john+unprovenlr3-1@example.com"},
		{name: "a change under way follows the account with no room for a tag", table: "user_email_change_tokens", id: noRoomChange, want: "noroomlr7@letter-case-collision.invalid"},
		{name: "a change under way follows the operator to its tag", table: "platform_user_email_change_tokens", id: operatorChange, want: "ops+opsecondlr10@example.com"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, `SELECT current_email FROM `+tc.table+` WHERE id = $1`, tc.id).Scan(&got); err != nil {
				t.Fatalf("read: %v", err)
			}
			if got != tc.want {
				t.Fatalf("current_email = %q, want %q", got, tc.want)
			}
		})
	}

	for _, tc := range []struct {
		name  string
		table string
		row   seeded
		want  string
	}{
		{name: "an address stored as typed is lowercased", table: "users", row: asTyped, want: "jane.doe@example.com"},
		{name: "a lowercased address stays as it is", table: "users", row: lowered, want: "mary@example.com"},
		{name: "the proven account keeps the address, lowercased", table: "users", row: keeper, want: "john@example.com"},
		{name: "an unproven account moves to the next free tag", table: "users", row: unproven, want: "john+unprovenlr3-1@example.com"},
		{name: "the account holding the tag keeps it", table: "users", row: tagHolder, want: "john+unprovenlr3@example.com"},
		{name: "another tenant's account is lowercased", table: "users", row: elsewhere, want: "john@example.com"},
		{name: "the older of two addresses with no room for a tag keeps it, lowercased", table: "users", row: fullFirst, want: "y" + fullDomain},
		{name: "an address with no room for a tag moves to the reserved domain", table: "users", row: fullSecond, want: "noroomlr7@letter-case-collision.invalid"},
		{name: "the oldest operator keeps the address, lowercased", table: "platform_users", row: firstOperator, want: "ops@example.com"},
		{name: "a later operator moves to a tag", table: "platform_users", row: secondOperator, want: "ops+opsecondlr10@example.com"},
		{name: "an operator's address stored as typed is lowercased", table: "platform_users", row: aloneOperator, want: "admin@example.com"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, `SELECT email FROM `+tc.table+` WHERE id = $1`, tc.row.id).Scan(&got); err != nil {
				t.Fatalf("read %s: %v", tc.row.publicID, err)
			}
			if got != tc.want {
				t.Fatalf("%s email = %q, want %q", tc.row.publicID, got, tc.want)
			}
			// The mail sender parses the address the same way before sending.
			if _, err := mail.ParseAddress(got); err != nil {
				t.Fatalf("%s email %q is not an address mail can be sent to: %v", tc.row.publicID, got, err)
			}
		})
	}

	var asStored, collisions int
	if err := db.QueryRowContext(ctx, `
		SELECT count(*) FROM (
			SELECT email FROM users
			UNION ALL
			SELECT email FROM platform_users
		) addresses
		WHERE email <> lower(email COLLATE pg_c_utf8)
	`).Scan(&asStored); err != nil {
		t.Fatalf("count addresses not lowercased: %v", err)
	}
	if asStored != 0 {
		t.Fatalf("addresses not lowercased = %d, want 0", asStored)
	}
	if err := db.QueryRowContext(ctx, `
		SELECT count(*) FROM (
			SELECT 1 FROM users WHERE tenant_id IS NOT NULL
			GROUP BY tenant_id, lower(email COLLATE pg_c_utf8) HAVING count(*) > 1
			UNION ALL
			SELECT 1 FROM platform_users
			GROUP BY lower(email COLLATE pg_c_utf8) HAVING count(*) > 1
		) shared
	`).Scan(&collisions); err != nil {
		t.Fatalf("count shared addresses: %v", err)
	}
	if collisions != 0 {
		t.Fatalf("addresses two accounts of one tenant, or two operators, share = %d, want 0", collisions)
	}
}

// A row a transaction holds is waited for rather than passed over, since the
// constraint the next migrations validate would refuse an address left as
// stored: the migration locks the table, which waits for the transaction to
// end, and then lowercases the row.
func TestDBEmailAddressesLowercasedRemainingMigrationWaitsForAHeldRow(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, emailAddressesLowercasedVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTLRC", "lr-c.example.com", "Tenant C")
	heldID := uuid.Must(uuid.NewV7())
	mustExec(t, ctx, db, `
		INSERT INTO users (id, tenant_id, public_id, email, password_hash, name)
		VALUES ($1, $2, 'HeldLr12', 'Held@Example.com', 'x', 'Reader')
	`, heldID, tenant.ID)

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, `UPDATE users SET name = 'Renamed' WHERE id = $1`, heldID); err != nil {
		t.Fatalf("hold the row: %v", err)
	}

	committed := make(chan error, 1)
	go func() {
		committed <- commitOnceTheTableLockWaits(ctx, db, tx)
	}()

	pg.MigrateTo(t, emailAddressesLowercasedRemainingVersion)
	if err := <-committed; err != nil {
		t.Fatal(err)
	}

	var got string
	if err := db.QueryRowContext(ctx, `SELECT email FROM users WHERE id = $1`, heldID).Scan(&got); err != nil {
		t.Fatalf("read: %v", err)
	}
	if got != "held@example.com" {
		t.Fatalf("email = %q, want %q", got, "held@example.com")
	}
}

// Once the migrations have run, the database refuses an address in any form
// but the lowercased one, on either table, whether written by a new row or by
// a change to one.
func TestDBEmailLowercaseChecksRefuseAnotherCase(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	db := pg.DB

	tenant := mustInsertTenant(t, ctx, db, "TENANTLRD", "lr-d.example.com", "admin-lr-d.example.com", "Tenant D")
	userID := mustInsertUser(t, ctx, db, tenant, "ReaderLr13", "reader@example.com", "Reader")
	operatorID := uuid.Must(uuid.NewV7())
	mustExec(t, ctx, db, `
		INSERT INTO platform_users (id, public_id, email, password_hash, name)
		VALUES ($1, 'OperatorLr14', 'operator@example.com', 'x', 'Operator')
	`, operatorID)

	for _, tc := range []struct {
		name       string
		constraint string
		statement  string
		args       []any
	}{
		{
			name:       "a new account",
			constraint: "users_email_lowercase_check",
			statement: `INSERT INTO users (id, tenant_id, public_id, email, password_hash, name)
				VALUES ($1, $2, 'ReaderLr15', 'Reader@Example.com', 'x', 'Reader')`,
			args: []any{uuid.Must(uuid.NewV7()), tenant},
		},
		{
			name:       "an account's address changed",
			constraint: "users_email_lowercase_check",
			statement:  `UPDATE users SET email = 'READER@example.com' WHERE id = $1`,
			args:       []any{userID},
		},
		{
			name:       "a letter outside ASCII",
			constraint: "users_email_lowercase_check",
			statement:  `UPDATE users SET email = 'émile@MÜNCHEN.de' WHERE id = $1`,
			args:       []any{userID},
		},
		{
			name:       "a new operator",
			constraint: "platform_users_email_lowercase_check",
			statement: `INSERT INTO platform_users (id, public_id, email, password_hash, name)
				VALUES ($1, 'OperatorLr16', 'Ops@Example.com', 'x', 'Operator')`,
			args: []any{uuid.Must(uuid.NewV7())},
		},
		{
			name:       "an operator's address changed",
			constraint: "platform_users_email_lowercase_check",
			statement:  `UPDATE platform_users SET email = 'OPERATOR@example.com' WHERE id = $1`,
			args:       []any{operatorID},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := db.ExecContext(ctx, tc.statement, tc.args...)
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || pgErr.Code != "23514" || pgErr.ConstraintName != tc.constraint {
				t.Fatalf("err = %v, want a violation of %s", err, tc.constraint)
			}
		})
	}

	// What emailaddress.Normalize answers is what the constraint keeps.
	for _, address := range []string{"Émile@München.de", "  Writer@Example.com ", "İSTANBUL@example.com.tr"} {
		if _, err := db.ExecContext(ctx, `UPDATE users SET email = $2 WHERE id = $1`, userID, emailaddress.Normalize(address)); err != nil {
			t.Fatalf("store %q normalized: %v", address, err)
		}
	}
}

// Every path that writes an address stores what emailaddress.Normalize
// answers, so the constraint has to keep whatever strings.ToLower makes of any
// letter: a letter whose lowercase the database's case mapping would lower
// again is an address that could not be stored at all.
func TestDBNormalizeAnswersWhatTheEmailLowercaseChecksKeep(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	lowered := make([]string, 0, unicode.MaxRune)
	for r := rune(1); r <= unicode.MaxRune; r++ {
		// PostgreSQL text holds neither NUL nor a surrogate.
		if utf8.ValidRune(r) {
			lowered = append(lowered, strings.ToLower(string(r)))
		}
	}

	rows, err := pg.DB.QueryContext(ctx, `
		SELECT address
		FROM unnest($1::text[]) AS address
		WHERE address <> lower(address COLLATE pg_c_utf8)
	`, lowered)
	if err != nil {
		t.Fatalf("compare: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var address string
		if err := rows.Scan(&address); err != nil {
			t.Fatalf("scan: %v", err)
		}
		t.Errorf("strings.ToLower answers %q (%U), which lower(... COLLATE pg_c_utf8) lowers again", address, []rune(address))
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read: %v", err)
	}
}

// commitOnceTheTableLockWaits commits tx once a session of the database waits
// for a lock on a table, which is the migration waiting for tx to end.
func commitOnceTheTableLockWaits(ctx context.Context, db *sql.DB, tx *sql.Tx) error {
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		var waiting bool
		if err := db.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM pg_stat_activity
				WHERE datname = current_database()
					AND wait_event_type = 'Lock'
					AND wait_event = 'relation'
			)
		`).Scan(&waiting); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("look for the migration waiting on the table: %w", err)
		}
		if waiting {
			if err := tx.Commit(); err != nil {
				return fmt.Errorf("commit the held row: %w", err)
			}
			return nil
		}
		select {
		case <-ctx.Done():
			_ = tx.Rollback()
			return fmt.Errorf("the migration never waited on the table: %w", ctx.Err())
		case <-ticker.C:
		}
	}
}
