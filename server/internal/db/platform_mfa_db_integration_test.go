package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// An operator's refused attempts and lock are every factor's, so no statement
// about the authenticator clears them. Only ResetPlatformUserMfaFailures may.
func TestDBOnlyTheResetClearsAnOperatorsMfaFailures(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	operator := pg.SeedPlatformOperator(t, "PLATMFA0001", "operator@example.com", "MFA Operator")
	queries := dbmodels.New(pg.DB)
	store := func() error {
		return queries.UpsertPlatformUserMfaTotpSecret(ctx, dbmodels.UpsertPlatformUserMfaTotpSecretParams{
			PlatformUserID:  operator.ID,
			SecretEncrypted: "sealed",
		})
	}
	if err := store(); err != nil {
		t.Fatalf("UpsertPlatformUserMfaTotpSecret: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_user_mfa_lockouts (platform_user_id, failed_attempts, locked_until)
		VALUES ($1, 3, now() + interval '1 hour')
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
		row, err := queries.GetPlatformUserMfaLockout(ctx, operator.ID)
		if err != nil {
			t.Fatalf("GetPlatformUserMfaLockout: %v", err)
		}
		if row.FailedAttempts != 3 || !row.LockedUntil.Valid {
			t.Fatalf("after %s: failed_attempts = %d, locked = %t, want 3 and true", statement.name, row.FailedAttempts, row.LockedUntil.Valid)
		}
	}

	if err := queries.ResetPlatformUserMfaFailures(ctx, operator.ID); err != nil {
		t.Fatalf("ResetPlatformUserMfaFailures: %v", err)
	}
	if row, err := queries.GetPlatformUserMfaLockout(ctx, operator.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("GetPlatformUserMfaLockout after the reset = %+v, %v, want no row", row, err)
	}
}
