package dbtest

import (
	"context"
	"net/mail"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// The migration that lowercases every stored address.
const emailAddressesLowercasedVersion = 20261211054201

// Every address the migration finds is lowercased, and accounts whose
// addresses differ only by case are moved apart first, including the pair the
// migration before left sharing an address with no room for a tag, so that
// afterwards no address differs from its lowercase and no two accounts of one
// tenant, or two operators, share one in any case.
func TestDBEmailAddressesLowercasedMigration(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	// Behind the migration under test, so the rows seeded below are rows it
	// finds rather than rows written through it.
	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenantA := pg.SeedTenantOnOlderSchema(t, "TENANTLWA", "lw-a.example.com", "Tenant A")
	tenantB := pg.SeedTenantOnOlderSchema(t, "TENANTLWB", "lw-b.example.com", "Tenant B")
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
	asTyped := insertUser(tenantA.ID, "AsTypedAw1", "Jane.Doe@Example.COM", true, start)
	lowered := insertUser(tenantA.ID, "LoweredAw2", "mary@example.com", true, start)
	// A pair the release that compared addresses exactly wrote after the
	// migration before had run: the account that proved the address keeps it,
	// lowercased, though the other is older.
	unproven := insertUser(tenantA.ID, "UnprovenAw3", "John@Example.com", false, start)
	keeper := insertUser(tenantA.ID, "KeeperAw4", "JOHN@example.com", true, start.Add(time.Hour))
	// The pair the migration before left sharing an address with no room for a
	// tag.
	fullDomain := "@" + strings.Join([]string{strings.Repeat("a", 63), strings.Repeat("b", 63), strings.Repeat("c", 63), strings.Repeat("d", 60)}, ".")
	fullFirst := insertUser(tenantA.ID, "NoRoomAw5", "Y"+fullDomain, true, start)
	fullSecond := insertUser(tenantA.ID, "NoRoomAw6", "y"+fullDomain, true, start.Add(time.Hour))
	// The same address at another tenant is another account, not a collision.
	elsewhere := insertUser(tenantB.ID, "ElsewhereAw7", "John@Example.com", false, start)

	insertOperator := func(publicID, email string, createdAt time.Time) seeded {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		mustExec(t, ctx, db, `
			INSERT INTO platform_users (id, public_id, email, password_hash, name, created_at)
			VALUES ($1, $2, $3, 'x', 'Operator', $4)
		`, id, publicID, email, createdAt)
		return seeded{id: id, publicID: publicID}
	}
	firstOperator := insertOperator("OpFirstAw8", "Ops@Example.com", start)
	secondOperator := insertOperator("OpSecondAw9", "ops@example.com", start.Add(time.Hour))
	aloneOperator := insertOperator("OpAloneAw10", "Admin@Example.com", start)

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
	unprovenChange := insertUserChange(unproven.id, "John@Example.com")
	noRoomChange := insertUserChange(fullSecond.id, "y"+fullDomain)
	asTypedChange := insertUserChange(asTyped.id, "Jane.Doe@Example.COM")

	pg.MigrateTo(t, emailAddressesLowercasedVersion)

	for _, tc := range []struct {
		name string
		id   uuid.UUID
		want string
	}{
		{name: "a change under way follows the account to its tag", id: unprovenChange, want: "john+unprovenaw3@example.com"},
		{name: "a change under way follows the account with no room for a tag", id: noRoomChange, want: "noroomaw6@letter-case-collision.invalid"},
		// The confirmation compares it with the account's address in any case.
		{name: "a change of an account only lowercased keeps the address as typed", id: asTypedChange, want: "Jane.Doe@Example.COM"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, `SELECT current_email FROM user_email_change_tokens WHERE id = $1`, tc.id).Scan(&got); err != nil {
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
		{name: "an unproven account moves to a tag", table: "users", row: unproven, want: "john+unprovenaw3@example.com"},
		{name: "another tenant's account is lowercased", table: "users", row: elsewhere, want: "john@example.com"},
		{name: "the older of two addresses with no room for a tag keeps it, lowercased", table: "users", row: fullFirst, want: "y" + fullDomain},
		{name: "an address with no room for a tag moves to the reserved domain", table: "users", row: fullSecond, want: "noroomaw6@letter-case-collision.invalid"},
		{name: "the oldest operator keeps the address, lowercased", table: "platform_users", row: firstOperator, want: "ops@example.com"},
		{name: "a later operator moves to a tag", table: "platform_users", row: secondOperator, want: "ops+opsecondaw9@example.com"},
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

// The release before keeps serving while the migration runs. A row one of its
// transactions holds is passed over rather than waited for, so the migration
// finishes while the transaction is still open, and the row keeps its address
// as stored, which the lookups match in any case.
func TestDBEmailAddressesLowercasedMigrationPassesOverAHeldRow(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, emailLetterCaseCollisionsVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTLWC", "lw-c.example.com", "Tenant C")
	heldID, freeID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	for _, row := range []struct {
		id       uuid.UUID
		publicID string
		email    string
	}{
		{id: heldID, publicID: "HeldAw11", email: "Held@Example.com"},
		{id: freeID, publicID: "FreeAw12", email: "Free@Example.com"},
	} {
		mustExec(t, ctx, db, `
			INSERT INTO users (id, tenant_id, public_id, email, password_hash, name)
			VALUES ($1, $2, $3, $4, 'x', 'Reader')
		`, row.id, tenant.ID, row.publicID, row.email)
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, `UPDATE users SET name = 'Renamed' WHERE id = $1`, heldID); err != nil {
		t.Fatalf("hold the row: %v", err)
	}

	pg.MigrateTo(t, emailAddressesLowercasedVersion)
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}

	for _, tc := range []struct {
		name string
		id   uuid.UUID
		want string
	}{
		{name: "the held row keeps its address as stored", id: heldID, want: "Held@Example.com"},
		{name: "a row nothing holds is lowercased", id: freeID, want: "free@example.com"},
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
