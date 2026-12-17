package publicapi

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/mailguard"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

// The site, the tenant console, and the Platform Console run one email change
// and one password reset, so a link answers the same whichever of them it is
// followed on: unknown is not_found, expired is failed_precondition, and
// already used is a success that changes nothing.

// linkState is the state a seeded link is left in.
type linkState int

const (
	linkExpired linkState = iota
	linkUsed
)

func (s linkState) expiresAt() time.Time {
	if s == linkExpired {
		return time.Now().Add(-time.Minute)
	}
	return time.Now().Add(time.Hour)
}

func (s linkState) completedAt() sql.NullTime {
	return sql.NullTime{Time: time.Now(), Valid: s == linkUsed}
}

// credentialSurface is one API's confirmations, over an account of its own.
type credentialSurface struct {
	name string
	// seedEmailChange and seedPasswordReset store a link of the account in
	// state and answer its secret.
	seedEmailChange   func(t *testing.T, state linkState) string
	seedPasswordReset func(t *testing.T, state linkState) string
	// confirmEmailChange answers whether the address changed.
	confirmEmailChange   func(token string) (bool, error)
	confirmPasswordReset func(token string) error
}

func credentialSurfaces(t *testing.T) []credentialSurface {
	t.Helper()

	env := newPublicDBEnv(t)
	consoles := startConsolesWithMailGuard(t, env, mailguard.NewDefault())
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := env.PG.SeedEndUser(t, tenant.ID, "READER01", "reader@tenant-a.example.com", "Reader")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "TAUSER01", "admin@tenant-a.example.com", "Admin")
	operator := env.PG.SeedPlatformOperator(t, "PLATUSER01", "operator@example.com", "Operator")
	ctx := context.Background()

	seedUserLinks := func(userID uuid.UUID, email string) (func(*testing.T, linkState) string, func(*testing.T, linkState) string) {
		emailChange := func(t *testing.T, state linkState) string {
			t.Helper()
			token := uuid.NewString()
			if _, err := env.PG.DB.Exec(`
				INSERT INTO user_email_change_tokens
					(id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash,
					 current_email_confirmed_at, expires_at, completed_at)
				VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, $9)
			`, uuid.Must(uuid.NewV7()), tenant.ID, userID, email, "moved-"+token+"@tenant-a.example.com",
				auth.HashToken(uuid.NewString()), auth.HashToken(token), state.expiresAt(), state.completedAt()); err != nil {
				t.Fatalf("seed an email change: %v", err)
			}
			return token
		}
		passwordReset := func(t *testing.T, state linkState) string {
			t.Helper()
			token := uuid.NewString()
			if _, err := env.PG.DB.Exec(`
				INSERT INTO user_password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at, completed_at)
				VALUES ($1, $2, $3, $4, $5, $6)
			`, uuid.Must(uuid.NewV7()), tenant.ID, userID, auth.HashToken(token), state.expiresAt(), state.completedAt()); err != nil {
				t.Fatalf("seed a password reset: %v", err)
			}
			return token
		}
		return emailChange, passwordReset
	}

	readerEmailChange, readerPasswordReset := seedUserLinks(reader.ID, reader.Email)
	staffEmailChange, staffPasswordReset := seedUserLinks(staff.ID, staff.Email)
	return []credentialSurface{
		{
			name:              "site",
			seedEmailChange:   readerEmailChange,
			seedPasswordReset: readerPasswordReset,
			confirmEmailChange: func(token string) (bool, error) {
				resp, err := env.authClient().ConfirmEmailChange(ctx, &publirav1.ConfirmEmailChangeRequest{Tenant: tenantContext(tenant), Token: token})
				return resp.GetChanged(), err
			},
			confirmPasswordReset: func(token string) error {
				_, err := env.authClient().ConfirmPasswordReset(ctx, &publirav1.ConfirmPasswordResetRequest{Tenant: tenantContext(tenant), Token: token, NewPassword: "a-brand-new-password"})
				return err
			},
		},
		{
			name:              "tenant console",
			seedEmailChange:   staffEmailChange,
			seedPasswordReset: staffPasswordReset,
			confirmEmailChange: func(token string) (bool, error) {
				resp, err := consoles.tenant.ConfirmEmailChange(ctx, &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{Tenant: tenantContext(tenant), Token: token})
				return resp.GetChanged(), err
			},
			confirmPasswordReset: func(token string) error {
				_, err := consoles.tenant.ConfirmPasswordReset(ctx, &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{Tenant: tenantContext(tenant), Token: token, NewPassword: "a-brand-new-password"})
				return err
			},
		},
		{
			name: "Platform Console",
			seedEmailChange: func(t *testing.T, state linkState) string {
				t.Helper()
				token := uuid.NewString()
				if _, err := env.PG.DB.Exec(`
					INSERT INTO platform_user_email_change_tokens
						(id, platform_user_id, current_email, new_email, current_email_token_hash, new_email_token_hash,
						 current_email_confirmed_at, expires_at, completed_at)
					VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $8)
				`, uuid.Must(uuid.NewV7()), operator.ID, operator.Email, "moved-"+token+"@example.com",
					auth.HashToken(uuid.NewString()), auth.HashToken(token), state.expiresAt(), state.completedAt()); err != nil {
					t.Fatalf("seed an email change: %v", err)
				}
				return token
			},
			seedPasswordReset: func(t *testing.T, state linkState) string {
				t.Helper()
				token := uuid.NewString()
				if _, err := env.PG.DB.Exec(`
					INSERT INTO platform_user_password_reset_tokens (id, platform_user_id, token_hash, expires_at, completed_at)
					VALUES ($1, $2, $3, $4, $5)
				`, uuid.Must(uuid.NewV7()), operator.ID, auth.HashToken(token), state.expiresAt(), state.completedAt()); err != nil {
					t.Fatalf("seed a password reset: %v", err)
				}
				return token
			},
			confirmEmailChange: func(token string) (bool, error) {
				resp, err := consoles.platform.ConfirmEmailChange(ctx, &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: token})
				return resp.GetChanged(), err
			},
			confirmPasswordReset: func(token string) error {
				_, err := consoles.platform.ConfirmPasswordReset(ctx, &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{Token: token, NewPassword: "a-brand-new-password"})
				return err
			},
		},
	}
}

func TestDBEveryAPIAnswersAnUnknownExpiredOrUsedEmailChangeLinkAlike(t *testing.T) {
	t.Parallel()

	for _, surface := range credentialSurfaces(t) {
		if _, err := surface.confirmEmailChange("no-such-link"); connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("%s: unknown link code = %v, want not_found (err=%v)", surface.name, connect.CodeOf(err), err)
		}
		if _, err := surface.confirmEmailChange(surface.seedEmailChange(t, linkExpired)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("%s: expired link code = %v, want failed_precondition (err=%v)", surface.name, connect.CodeOf(err), err)
		}
		if changed, err := surface.confirmEmailChange(surface.seedEmailChange(t, linkUsed)); err != nil || !changed {
			t.Errorf("%s: used link = changed %v, %v, want changed and no error", surface.name, changed, err)
		}
	}
}

func TestDBEveryAPIAnswersAnUnknownExpiredOrUsedPasswordResetLinkAlike(t *testing.T) {
	t.Parallel()

	for _, surface := range credentialSurfaces(t) {
		if err := surface.confirmPasswordReset("no-such-link"); connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("%s: unknown link code = %v, want not_found (err=%v)", surface.name, connect.CodeOf(err), err)
		}
		if err := surface.confirmPasswordReset(surface.seedPasswordReset(t, linkExpired)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("%s: expired link code = %v, want failed_precondition (err=%v)", surface.name, connect.CodeOf(err), err)
		}
		if err := surface.confirmPasswordReset(surface.seedPasswordReset(t, linkUsed)); err != nil {
			t.Errorf("%s: used link = %v, want confirmed", surface.name, err)
		}
	}
}
