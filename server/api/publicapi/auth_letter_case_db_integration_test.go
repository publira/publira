package publicapi

import (
	"context"
	"testing"

	"github.com/publira/publira/server/internal/emailaddress"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An address names one account however its letters are cased: every form that
// takes one matches it in any case. These cases drive the forms against a
// real database.

// A reader signs in with their address in any case, including an account
// stored as it was typed at sign-up.
func TestDBLoginMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	lowered := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "john@tenant-a.example.com", "John")
	asTyped := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "Jane.Doe@Tenant-A.example.com", "Jane")
	// Two accounts holding one address in two cases, as an account the
	// migrations could not move apart leaves them: the older one lowercased.
	twinOlder := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0003", "twin@tenant-a.example.com", "Twin")
	twinNewer := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0004", "Twin@tenant-a.example.com", "Twin")
	client := env.authClient()

	for _, tc := range []struct {
		name     string
		email    string
		publicID string
	}{
		{name: "stored lowercased, typed in capitals", email: "JOHN@Tenant-A.Example.COM", publicID: lowered.PublicID},
		{name: "stored lowercased, typed with space around it", email: " john@tenant-a.example.com ", publicID: lowered.PublicID},
		{name: "stored as typed, typed lowercased", email: "jane.doe@tenant-a.example.com", publicID: asTyped.PublicID},
		{name: "stored as typed, typed as stored", email: asTyped.Email, publicID: asTyped.PublicID},
		{name: "two cases stored, typed as the newer one", email: "Twin@tenant-a.example.com", publicID: twinNewer.PublicID},
		{name: "two cases stored, typed as the older one", email: "twin@tenant-a.example.com", publicID: twinOlder.PublicID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			login, err := client.Login(context.Background(), &publirav1.LoginRequest{
				Tenant:   tenantContext(tenant),
				Email:    tc.email,
				Password: testutil.SeededPassword,
			})
			if err != nil {
				t.Fatalf("Login %q: %v", tc.email, err)
			}
			if login.User.PublicId != tc.publicID {
				t.Fatalf("Login %q signed in to %q, want %q", tc.email, login.User.PublicId, tc.publicID)
			}
		})
	}
}

// A second sign-up with the address in another case is answered as a
// registered address rather than opening a second account.
func TestDBCreateUserOpensOneAccountForAnAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	for _, email := range []string{"John.Doe@Tenant-A.Example.COM", "john.doe@tenant-a.example.com"} {
		if _, err := env.authClient().CreateUser(context.Background(), &publirav1.CreateUserRequest{
			Tenant:   tenantContext(tenant),
			Name:     "John",
			Email:    email,
			Password: "a-reader-password",
		}); err != nil {
			t.Fatalf("CreateUser %s: %v", email, err)
		}
	}
	env.processReaderAuthRequests(t)

	if accounts := countRows(t, env, `SELECT count(*) FROM users WHERE tenant_id = $1`, tenant.ID); accounts != 1 {
		t.Fatalf("accounts = %d, want one for both spellings", accounts)
	}
}

// A password reset asked for in another case reaches the account, so a reader
// who does not remember how they typed their address can still get back in.
func TestDBRequestPasswordResetMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publirav1.RequestPasswordResetRequest{
		Tenant: tenantContext(tenant),
		Email:  "Member@Tenant-A.Example.com",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processReaderAuthRequests(t)

	if tokens := countRows(t, env, `
		SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1
	`, member.ID.String()); tokens != 1 {
		t.Fatalf("password reset tokens = %d, want 1", tokens)
	}
}

// Every path that writes an address stores it in the form
// emailaddress.Normalize answers, whatever case it was typed in, so one address
// is stored one way however it reached the account.
const typedInCapitals = "John.Doe@Tenant-A.Example.COM"

func TestDBCreateUserStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	if _, err := env.authClient().CreateUser(context.Background(), &publirav1.CreateUserRequest{
		Tenant:   tenantContext(tenant),
		Name:     "John",
		Email:    typedInCapitals,
		Password: "a-reader-password",
	}); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	env.processReaderAuthRequests(t)

	if stored := countRows(t, env, `
		SELECT count(*) FROM users WHERE tenant_id = $1 AND email = $2
	`, tenant.ID, emailaddress.Normalize(typedInCapitals)); stored != 1 {
		t.Fatalf("accounts holding %q = %d, want 1", emailaddress.Normalize(typedInCapitals), stored)
	}
}

// The release before records a sign-up with the address as typed, and the
// worker of this one may be the one that opens its account.
func TestDBReaderSignupRequestStoresAnAddressRecordedAsTypedLowercased(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	if _, err := env.authClient().CreateUser(context.Background(), &publirav1.CreateUserRequest{
		Tenant:   tenantContext(tenant),
		Name:     "John",
		Email:    typedInCapitals,
		Password: "a-reader-password",
	}); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		UPDATE outbox_events SET payload = jsonb_set(payload, '{email}', to_jsonb($1::text))
		WHERE event_type = 'reader_signup_request'
	`, typedInCapitals); err != nil {
		t.Fatalf("record the address as typed: %v", err)
	}
	env.processReaderAuthRequests(t)

	if stored := countRows(t, env, `
		SELECT count(*) FROM users WHERE tenant_id = $1 AND email = $2
	`, tenant.ID, emailaddress.Normalize(typedInCapitals)); stored != 1 {
		t.Fatalf("accounts holding %q = %d, want 1", emailaddress.Normalize(typedInCapitals), stored)
	}
}

func TestDBLoginWithIdTokenStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	env := newIdentityDBEnv(t)
	env.enableProviders(t)

	resp := env.mustSignIn(t, publirav1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE,
		env.googleToken(t, "google-subject", typedInCapitals, "nonce-1"), "nonce-1")
	if !resp.AccountCreated {
		t.Fatal("account_created = false, want true")
	}
	if created := env.userByEmail(t, typedInCapitals); created.Email != emailaddress.Normalize(typedInCapitals) {
		t.Fatalf("stored email = %q, want %q", created.Email, emailaddress.Normalize(typedInCapitals))
	}
}

// The request stores the new address lowercased, and the confirmation
// lowercases it again for a request the release before recorded as typed.
func TestDBConfirmEmailChangeStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		recorded string
	}{
		{name: "recorded by this release"},
		{name: "recorded as typed by the release before", recorded: typedInCapitals},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newPublicDBEnv(t)
			tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
			member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

			if _, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.RequestEmailChangeRequest{
				Tenant:          tenantContext(tenant),
				CurrentEmail:    member.Email,
				NewEmail:        typedInCapitals,
				CurrentPassword: testutil.SeededPassword,
			}); err != nil {
				t.Fatalf("RequestEmailChange: %v", err)
			}
			if requested := countRows(t, env, `
				SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1 AND new_email = $2
			`, member.ID, emailaddress.Normalize(typedInCapitals)); requested != 1 {
				t.Fatalf("requests for %q = %d, want 1", emailaddress.Normalize(typedInCapitals), requested)
			}
			if tc.recorded != "" {
				if _, err := env.PG.DB.ExecContext(context.Background(), `
					UPDATE user_email_change_tokens SET new_email = $2 WHERE user_id = $1
				`, member.ID, tc.recorded); err != nil {
					t.Fatalf("record the address as typed: %v", err)
				}
			}
			confirmEveryEmailChangeLink(t, env, tenant)

			if moved := countRows(t, env, `
				SELECT count(*) FROM users WHERE id = $1 AND email = $2
			`, member.ID, emailaddress.Normalize(typedInCapitals)); moved != 1 {
				t.Fatalf("the address did not move to %q", emailaddress.Normalize(typedInCapitals))
			}
		})
	}
}
