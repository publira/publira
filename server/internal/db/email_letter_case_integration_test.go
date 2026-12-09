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

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/testutil"
)

// The migration versions this file steps between: the last one before
// addresses that differ only by case were taken apart, and the one that took
// them apart.
const (
	beforeEmailLetterCaseCollisionsVersion = 20261208161227
	emailLetterCaseCollisionsVersion       = 20261208225213
)

// Invitations, member accounts, and operators are stored as
// emailaddress.Normalize answers, while the migration and the lookups lowercase
// with lower(... COLLATE pg_c_utf8) alone. The server trims every address it
// stores, so on a trimmed address the two must map each letter the same way,
// or a lookup would miss a row one of them wrote. The addresses below are
// trimmed for that reason: lower() does not trim.
func TestNormalizeMatchesTheDatabaseLowercase(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	for _, address := range []string{
		"john@example.com",
		"John+News@Example.COM",
		"ÉMILE@MÜNCHEN.de",
		"ΣΟΦΙΑ@example.gr",
		"İSTANBUL@example.com.tr",
		"ǅ@example.com",
		`"A@B"@Example.com`,
		"",
	} {
		var got string
		if err := pg.DB.QueryRowContext(ctx, `SELECT lower($1::text COLLATE pg_c_utf8)`, address).Scan(&got); err != nil {
			t.Fatalf("lower(%q): %v", address, err)
		}
		if want := emailaddress.Normalize(address); got != want {
			t.Errorf("lower(%q) = %q, emailaddress.Normalize = %q", address, got, want)
		}
	}
}

// The lookup every sign-in and every reset makes finds the account in any
// letter case, prefers the address exactly as given when two accounts hold it
// in two cases, and never answers another tenant's account.
func TestGetUserByEmailForTenantMatchesAnyLetterCase(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantA := mustInsertTenant(t, ctx, pg.DB, "TLCA", "letter-case-a.example.com", "admin-letter-case-a.example.com", "Tenant A")
	tenantB := mustInsertTenant(t, ctx, pg.DB, "TLCB", "letter-case-b.example.com", "admin-letter-case-b.example.com", "Tenant B")
	asTyped := mustInsertUser(t, ctx, pg.DB, tenantA, "ULCA", "John@Example.com", "John")
	lowered := mustInsertUser(t, ctx, pg.DB, tenantA, "ULCB", "john@example.com", "John Again")
	tagged := mustInsertUser(t, ctx, pg.DB, tenantA, "ULCC", "john+news@example.com", "John News")
	other := mustInsertUser(t, ctx, pg.DB, tenantB, "ULCD", "jane@example.com", "Jane")

	q := dbmodels.New(pg.DB)
	for _, tc := range []struct {
		name   string
		tenant uuid.UUID
		email  string
		want   uuid.UUID
	}{
		{name: "the address as stored", tenant: tenantA, email: "John@Example.com", want: asTyped},
		{name: "the lowercased address", tenant: tenantA, email: "john@example.com", want: lowered},
		{name: "another case answers the oldest", tenant: tenantA, email: "JOHN@EXAMPLE.COM", want: asTyped},
		{name: "a tag is another account", tenant: tenantA, email: "John+News@Example.com", want: tagged},
		{name: "the other tenant's account", tenant: tenantB, email: "Jane@Example.com", want: other},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user, err := q.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
				TenantID: uuid.NullUUID{UUID: tc.tenant, Valid: true},
				Email:    tc.email,
			})
			if err != nil {
				t.Fatalf("GetUserByEmailForTenant: %v", err)
			}
			if user.ID != tc.want {
				t.Fatalf("answered %s (%s), want %s", user.ID, user.Email, tc.want)
			}
		})
	}

	if _, err := q.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenantB, Valid: true},
		Email:    "john@example.com",
	}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("another tenant's address: err = %v, want sql.ErrNoRows", err)
	}
}

// Every sign-in asks for the address, so the lookup has to stay on an index
// rather than scan the tenant's accounts.
func TestGetUserByEmailForTenantUsesTheIndex(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	conn, err := pg.DB.Conn(ctx)
	if err != nil {
		t.Fatalf("conn: %v", err)
	}
	defer conn.Close() //nolint:errcheck
	if _, err := conn.ExecContext(ctx, `SET enable_seqscan = off`); err != nil {
		t.Fatalf("disable sequential scans: %v", err)
	}
	plan := explain(ctx, t, conn, dbmodels.GetUserByEmailForTenant, uuid.New(), "john@example.com")
	if !strings.Contains(plan, "idx_users_tenant_id_canonical_email") {
		t.Fatalf("the lookup does not use idx_users_tenant_id_canonical_email:\n%s", plan)
	}
}

// Where two accounts of one tenant, or two operators, hold one address in two
// cases, the one whose owner proved it keeps it, the oldest when that settles
// nothing, and the rest move to a tagged sub-address of the same inbox, so
// none of them is left sharing it unless the address has no room for a tag.
func TestEmailLetterCaseCollisionsMigration(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	// Behind the migration under test, so the rows seeded below are rows it
	// finds rather than rows written through it.
	pg.MigrateTo(t, beforeEmailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenantA := pg.SeedTenantOnOlderSchema(t, "TENANTLCA", "lc-a.example.com", "Tenant A")
	tenantB := pg.SeedTenantOnOlderSchema(t, "TENANTLCB", "lc-b.example.com", "Tenant B")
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
	// The oldest of the three never confirmed the address, so the oldest of
	// the two that did keeps it.
	unproven := insertUser(tenantA.ID, "UnprovenAb1", "John@Example.com", false, start)
	keeper := insertUser(tenantA.ID, "KeeperAb2", "JOHN@example.com", true, start.Add(time.Hour))
	later := insertUser(tenantA.ID, "LaterAb3", "john@example.com", true, start.Add(2*time.Hour))
	// Already holds, in another case, the address the later account's public
	// ID would make, so that account takes the next one.
	tagHolder := insertUser(tenantA.ID, "TagHolderAb8", "John+LaterAb3@example.com", true, start)
	// Long enough that only part of the tag fits within the 64 octets of a
	// local part, which it reaches in 30 characters of two octets each.
	longLocal := strings.Repeat("é", 30)
	longFirst := insertUser(tenantA.ID, "LongOneAb9", longLocal+"@example.com", true, start)
	longSecond := insertUser(tenantA.ID, "LongTwoAb10", strings.ToUpper(longLocal)+"@example.com", true, start.Add(time.Hour))
	// A domain long enough that only part of the tag fits beside it.
	longDomain := "@" + strings.Join([]string{strings.Repeat("a", 63), strings.Repeat("b", 63), strings.Repeat("c", 63), strings.Repeat("d", 56)}, ".")
	longDomainFirst := insertUser(tenantA.ID, "LongDomAb13", "x"+longDomain, true, start)
	longDomainSecond := insertUser(tenantA.ID, "LongDomAb14", "X"+longDomain, true, start.Add(time.Hour))
	// An address that leaves no room for a tag at all, as shortening the
	// local part instead would name another mailbox.
	fullDomain := "@" + strings.Join([]string{strings.Repeat("a", 63), strings.Repeat("b", 63), strings.Repeat("c", 63), strings.Repeat("d", 60)}, ".")
	fullFirst := insertUser(tenantA.ID, "NoRoomAb15", "y"+fullDomain, true, start)
	fullSecond := insertUser(tenantA.ID, "NoRoomAb16", "Y"+fullDomain, true, start.Add(time.Hour))
	alone := insertUser(tenantA.ID, "AloneAb4", "Jane@Example.com", true, start)
	// The same address at another tenant is another account, not a collision.
	elsewhere := insertUser(tenantB.ID, "ElsewhereAb5", "John@Example.com", false, start)

	insertOperator := func(publicID, email string, createdAt time.Time) seeded {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO platform_users (id, public_id, email, password_hash, name, created_at)
			VALUES ($1, $2, $3, 'x', 'Operator', $4)
		`, id, publicID, email, createdAt)
		return seeded{id: id, publicID: publicID}
	}
	firstOperator := insertOperator("OpFirstAb6", "Ops@Example.com", start)
	secondOperator := insertOperator("OpSecondAb7", "ops@example.com", start.Add(time.Hour))
	quotedFirst := insertOperator("OpQuoteAb11", `"Ops Team"@Example.com`, start)
	quotedSecond := insertOperator("OpQuoteAb12", `"ops team"@example.com`, start.Add(time.Hour))

	// Email changes under way, which name the address they change from.
	completedAt := func(completed bool) any {
		if completed {
			return start
		}
		return nil
	}
	insertUserChange := func(userID uuid.UUID, currentEmail string, completed bool) uuid.UUID {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO user_email_change_tokens (id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at, completed_at)
			VALUES ($1, $2, $3, $4, 'new@example.com', $5, $6, now() + interval '1 hour', $7)
		`, id, tenantA.ID, userID, currentEmail, "current-"+id.String(), "new-"+id.String(), completedAt(completed))
		return id
	}
	insertOperatorChange := func(operatorID uuid.UUID, currentEmail string) uuid.UUID {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO platform_user_email_change_tokens (id, platform_user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
			VALUES ($1, $2, $3, 'new@example.com', $4, $5, now() + interval '1 hour')
		`, id, operatorID, currentEmail, "current-"+id.String(), "new-"+id.String())
		return id
	}
	pendingChange := insertUserChange(later.id, "john@example.com", false)
	completedChange := insertUserChange(later.id, "john@example.com", true)
	keeperChange := insertUserChange(keeper.id, "JOHN@example.com", false)
	operatorChange := insertOperatorChange(secondOperator.id, "ops@example.com")

	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)

	for _, tc := range []struct {
		name  string
		table string
		id    uuid.UUID
		want  string
	}{
		{name: "a change under way follows the account to its tag", table: "user_email_change_tokens", id: pendingChange, want: "john+laterab3-1@example.com"},
		{name: "a completed change keeps the address it changed from", table: "user_email_change_tokens", id: completedChange, want: "john@example.com"},
		{name: "a change of the account that kept the address keeps it", table: "user_email_change_tokens", id: keeperChange, want: "JOHN@example.com"},
		{name: "an operator's change under way follows the operator to its tag", table: "platform_user_email_change_tokens", id: operatorChange, want: "ops+opsecondab7@example.com"},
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
		{name: "the oldest proven account keeps the address as stored", table: "users", row: keeper, want: "JOHN@example.com"},
		{name: "an older unproven account moves to a tag", table: "users", row: unproven, want: "john+unprovenab1@example.com"},
		{name: "a tag another account holds in any case takes a counter", table: "users", row: later, want: "john+laterab3-1@example.com"},
		{name: "the account holding that tag keeps it as stored", table: "users", row: tagHolder, want: "John+LaterAb3@example.com"},
		{name: "an address no other account holds keeps its case", table: "users", row: alone, want: "Jane@Example.com"},
		{name: "another tenant's account keeps its case", table: "users", row: elsewhere, want: "John@Example.com"},
		{name: "a long local part keeps its own address", table: "users", row: longFirst, want: longLocal + "@example.com"},
		{name: "a long local part is kept whole beside a shortened tag", table: "users", row: longSecond, want: longLocal + "+lon@example.com"},
		{name: "a long domain keeps its own address", table: "users", row: longDomainFirst, want: "x" + longDomain},
		{name: "a long domain shortens the tag to fit", table: "users", row: longDomainSecond, want: "x+lon" + longDomain},
		{name: "the older of two addresses with no room for a tag keeps it", table: "users", row: fullFirst, want: "y" + fullDomain},
		{name: "an address with no room for a tag stays as stored", table: "users", row: fullSecond, want: "Y" + fullDomain},
		{name: "the oldest operator keeps the address as stored", table: "platform_users", row: firstOperator, want: "Ops@Example.com"},
		{name: "a later operator moves to a tag", table: "platform_users", row: secondOperator, want: "ops+opsecondab7@example.com"},
		{name: "the oldest quoted operator keeps the address as stored", table: "platform_users", row: quotedFirst, want: `"Ops Team"@Example.com`},
		{name: "a quoted local part takes the tag inside its quotes", table: "platform_users", row: quotedSecond, want: `"ops team+opquoteab12"@example.com`},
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

	var collisions int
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
	// Only the pair with no room for a tag is left sharing its address.
	if collisions != 1 {
		t.Fatalf("addresses two accounts of one tenant, or two operators, still share = %d, want 1", collisions)
	}
}

// The release before keeps serving while the migration runs, so it can change
// an address after the migration has read it. That change stands: the account
// is not moved to a tag made from the address it gave up.
func TestEmailLetterCaseCollisionsMigrationLeavesAnAddressChangedMeanwhile(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeEmailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTLCC", "lc-c.example.com", "Tenant C")
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	keeperID, changedID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	for _, row := range []struct {
		id        uuid.UUID
		publicID  string
		email     string
		createdAt time.Time
	}{
		{id: keeperID, publicID: "KeeperAc1", email: "john@example.com", createdAt: start},
		{id: changedID, publicID: "ChangedAc2", email: "John@Example.com", createdAt: start.Add(time.Hour)},
	} {
		mustExec(t, ctx, db, `
			INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, created_at, email_verified_at)
			VALUES ($1, $2, $3, $4, 'x', 'Reader', $5, $5)
		`, row.id, tenant.ID, row.publicID, row.email, row.createdAt)
	}

	// The email change the release before confirms, held open until the
	// migration waits on the row, so the migration has read the address the
	// change replaces.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET email = 'Jane@Example.com' WHERE id = $1`, changedID); err != nil {
		_ = tx.Rollback()
		t.Fatalf("change the address: %v", err)
	}
	committed := make(chan error, 1)
	go func() { committed <- commitOnceTheMigrationWaits(ctx, db, tx, nil) }()

	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)
	if err := <-committed; err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name string
		id   uuid.UUID
		want string
	}{
		{name: "the changed account keeps the address it changed to", id: changedID, want: "Jane@Example.com"},
		{name: "the other account keeps its address", id: keeperID, want: "john@example.com"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, `SELECT email FROM users WHERE id = $1`, tc.id).Scan(&got); err != nil {
				t.Fatalf("read: %v", err)
			}
			if got != tc.want {
				t.Fatalf("email = %q, want %q", got, tc.want)
			}
		})
	}
}

// A process of the release before can take the replacement the migration
// chose between its check that the address is free and its write. The
// migration then takes the next counter rather than failing the upgrade.
func TestEmailLetterCaseCollisionsMigrationTakesTheNextCounterForAReplacementTakenMeanwhile(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeEmailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	insertOperator := `
		INSERT INTO platform_users (id, public_id, email, password_hash, name, created_at)
		VALUES ($1, $2, $3, 'x', 'Operator', $4)
	`
	firstID, movedID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	mustExec(t, ctx, db, insertOperator, firstID, "OpFirstAc3", "Ops@Example.com", start)
	mustExec(t, ctx, db, insertOperator, movedID, "OpMovedAc4", "ops@example.com", start.Add(time.Hour))

	// The operator the release before creates with the address the migration
	// will choose, held open until the migration waits on it, so the
	// migration has already found the address free.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := tx.ExecContext(ctx, insertOperator, uuid.Must(uuid.NewV7()), "OpTakerAc5", "ops+opmovedac4@example.com", start); err != nil {
		_ = tx.Rollback()
		t.Fatalf("take the replacement: %v", err)
	}
	committed := make(chan error, 1)
	go func() { committed <- commitOnceTheMigrationWaits(ctx, db, tx, nil) }()

	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)
	if err := <-committed; err != nil {
		t.Fatal(err)
	}

	var got string
	if err := db.QueryRowContext(ctx, `SELECT email FROM platform_users WHERE id = $1`, movedID).Scan(&got); err != nil {
		t.Fatalf("read: %v", err)
	}
	if want := "ops+opmovedac4-1@example.com"; got != want {
		t.Fatalf("email = %q, want %q", got, want)
	}
}

// Confirming an email change locks the request before the account, while the
// migration moves an account before the requests that name its address. The
// migration takes both without waiting, so a confirmation under way when it
// reaches the account finishes rather than deadlocking with it.
func TestEmailLetterCaseCollisionsMigrationLetsAnEmailChangeConfirmationFinish(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeEmailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTLCD", "lc-d.example.com", "Tenant D")
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	keeperID, changingID, changeID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	insertUser := `
		INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, created_at, email_verified_at)
		VALUES ($1, $2, $3, $4, 'x', 'Reader', $5, $5)
	`
	mustExec(t, ctx, db, insertUser, keeperID, tenant.ID, "KeeperAd1", "john@example.com", start)
	mustExec(t, ctx, db, insertUser, changingID, tenant.ID, "ChangingAd2", "John@Example.com", start.Add(time.Hour))
	mustExec(t, ctx, db, `
		INSERT INTO user_email_change_tokens (id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, current_email_confirmed_at, expires_at)
		VALUES ($1, $2, $3, 'John@Example.com', 'jane@example.com', 'current-ad', 'new-ad', now(), now() + interval '1 hour')
	`, changeID, tenant.ID, changingID)

	// The confirmation of the new address, in the order the server takes its
	// locks: the request first, and the account once the migration has
	// reached it.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE user_email_change_tokens SET new_email_confirmed_at = now(), completed_at = now() WHERE id = $1`, changeID); err != nil {
		_ = tx.Rollback()
		t.Fatalf("confirm the request: %v", err)
	}
	committed := make(chan error, 1)
	go func() {
		committed <- commitOnceTheMigrationWaits(ctx, db, tx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, `UPDATE users SET email = 'jane@example.com' WHERE id = $1`, changingID)
			return err
		})
	}()

	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)
	if err := <-committed; err != nil {
		t.Fatal(err)
	}

	var got string
	if err := db.QueryRowContext(ctx, `SELECT email FROM users WHERE id = $1`, changingID).Scan(&got); err != nil {
		t.Fatalf("read: %v", err)
	}
	if want := "jane@example.com"; got != want {
		t.Fatalf("email = %q, want %q", got, want)
	}
}

// A confirmation can hold an operator the migration has yet to move while it
// waits for an address the migration has already given another operator,
// which stays taken until the migration commits. The migration leaves the held
// operator as it is rather than waiting for it, so both finish: the migration
// first, and the confirmation then refused the address.
func TestEmailLetterCaseCollisionsMigrationLeavesAnOperatorHeldByAConfirmation(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeEmailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	insertOperator := `
		INSERT INTO platform_users (id, public_id, email, password_hash, name, created_at)
		VALUES ($1, $2, $3, 'x', 'Operator', $4)
	`
	// The migration moves the operators in the order of their addresses, so
	// the first one is moved before it reaches the held one.
	movedID, heldID, changeID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	mustExec(t, ctx, db, insertOperator, uuid.Must(uuid.NewV7()), "OpAAKeepAe1", "AA@Example.com", start)
	mustExec(t, ctx, db, insertOperator, movedID, "OpAAMoveAe2", "aa@example.com", start.Add(time.Hour))
	mustExec(t, ctx, db, insertOperator, uuid.Must(uuid.NewV7()), "OpZZKeepAe3", "ZZ@Example.com", start)
	mustExec(t, ctx, db, insertOperator, heldID, "OpZZHeldAe4", "zz@example.com", start.Add(time.Hour))
	// The held operator asked to change to the address the migration gives
	// the moved one, and has confirmed the address it changes from.
	mustExec(t, ctx, db, `
		INSERT INTO platform_user_email_change_tokens (id, platform_user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, current_email_confirmed_at, expires_at)
		VALUES ($1, $2, 'zz@example.com', 'aa+opaamoveae2@example.com', 'current-ae', 'new-ae', now(), now() + interval '1 hour')
	`, changeID, heldID)

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE platform_user_email_change_tokens SET new_email_confirmed_at = now(), completed_at = now() WHERE id = $1`, changeID); err != nil {
		_ = tx.Rollback()
		t.Fatalf("confirm the request: %v", err)
	}
	committed := make(chan error, 1)
	go func() {
		committed <- commitOnceTheMigrationWaits(ctx, db, tx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, `UPDATE platform_users SET email = 'aa+opaamoveae2@example.com' WHERE id = $1`, heldID)
			return err
		})
	}()

	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)
	var pgErr *pgconn.PgError
	if err := <-committed; !errors.As(err, &pgErr) || pgErr.Code != "23505" {
		t.Fatalf("confirmation: err = %v, want a unique violation", err)
	}

	for _, tc := range []struct {
		name string
		id   uuid.UUID
		want string
	}{
		{name: "the operator moved first keeps its tag", id: movedID, want: "aa+opaamoveae2@example.com"},
		{name: "the held operator is left as it is", id: heldID, want: "zz@example.com"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, `SELECT email FROM platform_users WHERE id = $1`, tc.id).Scan(&got); err != nil {
				t.Fatalf("read: %v", err)
			}
			if got != tc.want {
				t.Fatalf("email = %q, want %q", got, tc.want)
			}
		})
	}
}

// commitOnceTheMigrationWaits commits tx once the migration has met a row tx
// has written, either waiting on it or pausing to try again, after running
// finish in tx when it is not nil. It rolls tx back if the migration meets
// none in time, so the migration goes on either way.
func commitOnceTheMigrationWaits(ctx context.Context, db *sql.DB, tx *sql.Tx, finish func(*sql.Tx) error) error {
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		var waiting bool
		if err := db.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM pg_stat_activity
				WHERE datname = current_database()
					AND (
						(wait_event_type = 'Lock' AND wait_event = 'transactionid')
						OR wait_event = 'PgSleep'
					)
			)
		`).Scan(&waiting); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("look for the migration waiting on the row: %w", err)
		}
		if waiting {
			if finish != nil {
				if err := finish(tx); err != nil {
					_ = tx.Rollback()
					return fmt.Errorf("finish the transaction: %w", err)
				}
			}
			if err := tx.Commit(); err != nil {
				return fmt.Errorf("commit the address change: %w", err)
			}
			return nil
		}
		select {
		case <-ctx.Done():
			_ = tx.Rollback()
			return fmt.Errorf("the migration never waited on the changed row: %w", ctx.Err())
		case <-ticker.C:
		}
	}
}
