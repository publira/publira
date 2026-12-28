package dbtest

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// emailUndeliverableAt answers when the reader's address was recorded as
// refused, or an invalid time for one that is not.
func emailUndeliverableAt(t *testing.T, ctx context.Context, db *sql.DB, userID uuid.UUID) sql.NullTime {
	t.Helper()
	var at sql.NullTime
	if err := db.QueryRowContext(ctx, "SELECT email_undeliverable_at FROM users WHERE id = $1", userID).Scan(&at); err != nil {
		t.Fatalf("read email_undeliverable_at: %v", err)
	}
	return at
}

// A refusal is recorded only against the address the mail went to, and the
// first one recorded is the one kept.
func TestDBMarkUserEmailUndeliverableKeepsToTheAddressRefused(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "UNDELIVTEN01", "undeliverable.example.com", "Undeliverable Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "UNDELIVUSR01", "reader@undeliverable.example.com", "Reader")
	queries := dbmodels.New(pg.DB)
	sentAt := time.Now()
	mark := func(email string) {
		t.Helper()
		if err := queries.MarkUserEmailUndeliverable(ctx, dbmodels.MarkUserEmailUndeliverableParams{
			TenantID: tenant.ID,
			ID:       reader.ID,
			Email:    email,
			SentAt:   sql.NullTime{Time: sentAt, Valid: true},
		}); err != nil {
			t.Fatalf("MarkUserEmailUndeliverable: %v", err)
		}
	}

	// The reader moved to a new address while a mail to the old one was out.
	mark("previous@undeliverable.example.com")
	if at := emailUndeliverableAt(t, ctx, pg.DB, reader.ID); at.Valid {
		t.Fatalf("a refusal of another address was recorded at %v", at.Time)
	}

	mark(reader.Email)
	first := emailUndeliverableAt(t, ctx, pg.DB, reader.ID)
	if !first.Valid {
		t.Fatal("the refusal of the reader's address was not recorded")
	}
	mark(reader.Email)
	if again := emailUndeliverableAt(t, ctx, pg.DB, reader.ID); !again.Time.Equal(first.Time) {
		t.Fatalf("a second refusal moved the record from %v to %v", first.Time, again.Time)
	}

	// Refusals of a mail sent before the address was proven say nothing about
	// it now, however late they are recorded.
	if _, err := queries.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenant.ID,
		ID:              reader.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		t.Fatalf("UpdateUserEmailVerifiedAtByID: %v", err)
	}
	mark(reader.Email)
	if at := emailUndeliverableAt(t, ctx, pg.DB, reader.ID); at.Valid {
		t.Fatalf("a refusal older than the proof was recorded at %v", at.Time)
	}
	sentAt = time.Now().Add(time.Second)
	mark(reader.Email)
	if !emailUndeliverableAt(t, ctx, pg.DB, reader.ID).Valid {
		t.Fatal("a refusal of a mail sent since the proof was not recorded")
	}
}

// Every way a reader proves an address takes mail again clears a refusal
// recorded for it: confirming it, following a password reset link mailed to
// it, replacing it with another they confirmed, and claiming the account
// through a link mailed to it.
func TestDBProvingTheAddressClearsItsRecordedRefusal(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "UNDELIVTEN02", "proven.example.com", "Proven Tenant")
	queries := dbmodels.New(pg.DB)
	password := sql.NullString{String: "$argon2id$v=19$m=65536,t=1,p=1$c2FsdA$aGFzaA", Valid: true}

	seeded := 0
	for name, prove := range map[string]func(userID uuid.UUID) error{
		"confirming the address": func(userID uuid.UUID) error {
			_, err := queries.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
				TenantID:        tenant.ID,
				ID:              userID,
				EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
			})
			return err
		},
		"a password reset": func(userID uuid.UUID) error {
			_, err := queries.ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{TenantID: tenant.ID, ID: userID, PasswordHash: password})
			return err
		},
		"a new address": func(userID uuid.UUID) error {
			_, err := queries.UpdateUserEmailByID(ctx, dbmodels.UpdateUserEmailByIDParams{TenantID: tenant.ID, ID: userID, Email: userID.String() + "@new.proven.example.com"})
			return err
		},
		"claiming an account whose password is unproven": func(userID uuid.UUID) error {
			if _, err := pg.DB.ExecContext(ctx, "UPDATE users SET password_proven_at = NULL WHERE id = $1", userID); err != nil {
				return err
			}
			_, err := queries.ClaimUnprovenUserByID(ctx, dbmodels.ClaimUnprovenUserByIDParams{TenantID: tenant.ID, ID: userID, Name: "Claimed", PasswordHash: password})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			seeded++
			publicID := fmt.Sprintf("UNDELIVUSR%02d", seeded)
			reader := pg.SeedEndUser(t, tenant.ID, publicID, strings.ToLower(publicID)+"@proven.example.com", "Reader")
			if err := queries.MarkUserEmailUndeliverable(ctx, dbmodels.MarkUserEmailUndeliverableParams{
				TenantID: tenant.ID,
				ID:       reader.ID,
				Email:    reader.Email,
				SentAt:   sql.NullTime{Time: time.Now().Add(time.Second), Valid: true},
			}); err != nil {
				t.Fatalf("MarkUserEmailUndeliverable: %v", err)
			}
			if !emailUndeliverableAt(t, ctx, pg.DB, reader.ID).Valid {
				t.Fatal("the refusal was not recorded")
			}

			if err := prove(reader.ID); err != nil {
				t.Fatalf("prove the address: %v", err)
			}
			if at := emailUndeliverableAt(t, ctx, pg.DB, reader.ID); at.Valid {
				t.Fatalf("the refusal recorded at %v outlived the proof", at.Time)
			}
		})
	}
}

// A complaint is kept through everything a reader does with the address it is
// about, and only confirming another address clears it.
func TestDBAComplaintIsKeptUntilTheAddressIsReplaced(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "COMPLAINTE01", "complaint.example.com", "Complaint Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "COMPLAINUS01", "reader@complaint.example.com", "Reader")
	queries := dbmodels.New(pg.DB)
	complainedAt := func() sql.NullTime {
		t.Helper()
		var at sql.NullTime
		if err := pg.DB.QueryRowContext(ctx, "SELECT email_complained_at FROM users WHERE id = $1", reader.ID).Scan(&at); err != nil {
			t.Fatalf("read email_complained_at: %v", err)
		}
		return at
	}
	complain := func(email string, sentAt time.Time) {
		t.Helper()
		if err := queries.MarkUserEmailComplained(ctx, dbmodels.MarkUserEmailComplainedParams{
			TenantID: tenant.ID,
			ID:       reader.ID,
			Email:    email,
			SentAt:   sql.NullTime{Time: sentAt, Valid: true},
		}); err != nil {
			t.Fatalf("MarkUserEmailComplained: %v", err)
		}
	}
	changeTo := func(email string) {
		t.Helper()
		if _, err := queries.UpdateUserEmailByID(ctx, dbmodels.UpdateUserEmailByIDParams{TenantID: tenant.ID, ID: reader.ID, Email: email}); err != nil {
			t.Fatalf("UpdateUserEmailByID: %v", err)
		}
	}

	complain("previous@complaint.example.com", time.Now())
	if at := complainedAt(); at.Valid {
		t.Fatalf("a complaint about another address was recorded at %v", at.Time)
	}
	sentAt := time.Now()
	complain(reader.Email, sentAt)
	first := complainedAt()
	if !first.Valid {
		t.Fatal("the complaint was not recorded")
	}
	complain(reader.Email, sentAt)

	if _, err := queries.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID: tenant.ID, ID: reader.ID, EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		t.Fatalf("UpdateUserEmailVerifiedAtByID: %v", err)
	}
	if _, err := queries.ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{
		TenantID: tenant.ID, ID: reader.ID, PasswordHash: sql.NullString{String: "$argon2id$v=19$m=65536,t=1,p=1$c2FsdA$aGFzaA", Valid: true},
	}); err != nil {
		t.Fatalf("ResetUserPasswordHashByID: %v", err)
	}
	changeTo(reader.Email)
	if at := complainedAt(); !at.Time.Equal(first.Time) {
		t.Fatalf("the complaint of %v is now %v, want it kept while the address is the same", first.Time, at.Time)
	}

	changeTo("another@complaint.example.com")
	if at := complainedAt(); at.Valid {
		t.Fatalf("the new address inherited the complaint of %v", at.Time)
	}
	changeTo(reader.Email)
	complain(reader.Email, sentAt)
	if at := complainedAt(); at.Valid {
		t.Fatalf("a complaint about an earlier use of the address was recorded at %v", at.Time)
	}
}
