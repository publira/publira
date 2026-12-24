package platformapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seedResetLink stores a reset link for the operator and returns its token.
func (e *changeAuditEnv) seedResetLink(t *testing.T, operator testutil.PlatformOperator) string {
	t.Helper()

	token := uuid.NewString()
	if _, err := e.pg.DB.Exec(`
		INSERT INTO platform_user_password_reset_tokens (id, platform_user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4)
	`, uuid.Must(uuid.NewV7()), operator.ID, auth.HashToken(token), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed a password reset: %v", err)
	}
	return token
}

// seedEmailChangeLinks stores a request to move the operator to newEmail and
// returns the tokens of its two links, the current address's first.
func (e *changeAuditEnv) seedEmailChangeLinks(t *testing.T, operator testutil.PlatformOperator, newEmail string) [2]string {
	t.Helper()

	links := [2]string{uuid.NewString(), uuid.NewString()}
	if _, err := e.pg.DB.Exec(`
		INSERT INTO platform_user_email_change_tokens
			(id, platform_user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, uuid.Must(uuid.NewV7()), operator.ID, operator.Email, newEmail,
		auth.HashToken(links[0]), auth.HashToken(links[1]), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed an email change: %v", err)
	}
	return links
}

func (e *changeAuditEnv) confirmResetLink(token string) error {
	_, err := e.mfa.auth.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       token,
		NewPassword: "a-brand-new-password",
	})
	return err
}

func (e *changeAuditEnv) confirmEmailChangeLink(token string) (*publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse, error) {
	return e.mfa.auth.ConfirmEmailChange(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: token})
}

// wantCredentialChangeEntries fails the test unless platform_audit_logs holds
// exactly want entries of action that name the operator as actor and target
// alike, under role.
func (e *changeAuditEnv) wantCredentialChangeEntries(t *testing.T, operator testutil.PlatformOperator, action, role string, want int) {
	t.Helper()

	if got := countRows(t, e.pg, `
		SELECT count(*) FROM platform_audit_logs
		WHERE actor_platform_user_id = $1 AND actor_role = $2 AND action = $3
			AND target_type = 'operator' AND target_id = $4 AND outcome = 'success'
	`, operator.ID, role, action, operator.ID.String()); got != want {
		t.Errorf("%s entries by the operator as %s = %d, want %d", action, role, got, want)
	}
}

// A change made from a mailed link carries no session, so its entry takes the
// actor and the role from the operator the link was mailed for. A link
// followed again changes nothing and adds no entry.
func TestDBPlatformChangesFromAMailedLinkWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)
	for _, member := range []struct {
		operator testutil.PlatformOperator
		role     string
	}{
		{env.superAdmin, auth.RolePlatformSuperAdmin},
		{env.pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Platform Auditor"), auth.RolePlatformAuditor},
	} {
		links := env.seedEmailChangeLinks(t, member.operator, "moved-"+member.operator.Email)
		pending, err := env.confirmEmailChangeLink(links[0])
		if err != nil {
			t.Fatalf("ConfirmEmailChange with the first link: %v", err)
		}
		if pending.Changed {
			t.Fatal("ConfirmEmailChange changed the address on one side alone")
		}
		env.wantCredentialChangeEntries(t, member.operator, "operator_email_changed", member.role, 0)
		for range 2 {
			if _, err := env.confirmEmailChangeLink(links[1]); err != nil {
				t.Fatalf("ConfirmEmailChange with the second link: %v", err)
			}
		}
		env.wantCredentialChangeEntries(t, member.operator, "operator_email_changed", member.role, 1)

		reset := env.seedResetLink(t, member.operator)
		for range 2 {
			if err := env.confirmResetLink(reset); err != nil {
				t.Fatalf("ConfirmPasswordReset: %v", err)
			}
		}
		env.wantCredentialChangeEntries(t, member.operator, "operator_password_reset", member.role, 1)
	}
}

func TestDBPlatformChangesFromAMailedLinkRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)
	operator := env.superAdmin
	reset := env.seedResetLink(t, operator)
	links := env.seedEmailChangeLinks(t, operator, "moved@example.com")
	if _, err := env.confirmEmailChangeLink(links[0]); err != nil {
		t.Fatalf("ConfirmEmailChange with the first link: %v", err)
	}
	env.refuseAuditEntries(t)

	if err := env.confirmResetLink(reset); connect.CodeOf(err) != connect.CodeInternal {
		t.Errorf("ConfirmPasswordReset code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := env.confirmEmailChangeLink(links[1]); connect.CodeOf(err) != connect.CodeInternal {
		t.Errorf("ConfirmEmailChange code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}

	if _, err := env.mfa.auth.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{Email: operator.Email, Password: testutil.SeededPassword}); err != nil {
		t.Errorf("Login with the address and the password from before the refused changes: %v", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_password_reset_tokens WHERE platform_user_id = $1 AND completed_at IS NULL", operator.ID); got != 1 {
		t.Errorf("reset links left to use = %d, want 1", got)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_email_change_tokens WHERE platform_user_id = $1 AND completed_at IS NULL", operator.ID); got != 1 {
		t.Errorf("email changes left to confirm = %d, want 1", got)
	}
}
