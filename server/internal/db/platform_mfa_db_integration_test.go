package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// An operator's refused attempts and lock share a row with the authenticator,
// so a statement about the authenticator could clear them unnoticed. Only
// ResetPlatformUserMfaTotpFailures may.
func TestDBOnlyTheResetClearsAnOperatorsMfaFailures(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	operator := pg.SeedPlatformOperator(t, "PLATMFA0001", "operator@example.com", "MFA Operator")
	queries := dbmodels.New(pg.DB)
	store := func() error {
		_, err := queries.UpsertPlatformUserMfaTotpSecret(ctx, dbmodels.UpsertPlatformUserMfaTotpSecretParams{
			PlatformUserID:  operator.ID,
			SecretEncrypted: "sealed",
		})
		return err
	}
	if err := store(); err != nil {
		t.Fatalf("UpsertPlatformUserMfaTotpSecret: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE platform_user_mfa_totp
		SET failed_attempts = 3, locked_until = now() + interval '1 hour'
		WHERE platform_user_id = $1
	`, operator.ID); err != nil {
		t.Fatalf("record failures: %v", err)
	}

	updatesOne := func(rows int64, err error) error {
		if err == nil && rows != 1 {
			return sql.ErrNoRows
		}
		return err
	}
	for _, statement := range []struct {
		name string
		run  func() error
	}{
		{"UpsertPlatformUserMfaTotpSecret", store},
		{"MarkPlatformUserMfaTotpVerified", func() error {
			return updatesOne(queries.MarkPlatformUserMfaTotpVerified(ctx, dbmodels.MarkPlatformUserMfaTotpVerifiedParams{
				PlatformUserID:   operator.ID,
				LastVerifiedStep: sql.NullInt64{Int64: 1, Valid: true},
			}))
		}},
		{"EnablePlatformUserMfaTotp", func() error {
			return updatesOne(queries.EnablePlatformUserMfaTotp(ctx, operator.ID))
		}},
	} {
		if err := statement.run(); err != nil {
			t.Fatalf("%s: %v", statement.name, err)
		}
		row, err := queries.GetPlatformUserMfaTotp(ctx, operator.ID)
		if err != nil {
			t.Fatalf("GetPlatformUserMfaTotp: %v", err)
		}
		if row.FailedAttempts != 3 || !row.LockedUntil.Valid {
			t.Fatalf("after %s: failed_attempts = %d, locked = %t, want 3 and true", statement.name, row.FailedAttempts, row.LockedUntil.Valid)
		}
	}

	if err := queries.ResetPlatformUserMfaTotpFailures(ctx, operator.ID); err != nil {
		t.Fatalf("ResetPlatformUserMfaTotpFailures: %v", err)
	}
	row, err := queries.GetPlatformUserMfaTotp(ctx, operator.ID)
	if err != nil {
		t.Fatalf("GetPlatformUserMfaTotp: %v", err)
	}
	if row.FailedAttempts != 0 || row.LockedUntil.Valid {
		t.Fatalf("after the reset: failed_attempts = %d, locked = %t, want 0 and false", row.FailedAttempts, row.LockedUntil.Valid)
	}
}
