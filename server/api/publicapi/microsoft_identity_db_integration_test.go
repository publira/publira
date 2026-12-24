package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	microsoftProvider = publirav1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT

	identityMicrosoftClientID      = "11111111-2222-3333-4444-555555555555"
	identityMicrosoftOtherClientID = "99999999-2222-3333-4444-555555555555"
	identityMicrosoftWorkTenant    = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	// identityMicrosoftPersonalTenant is the tid of every personal account.
	identityMicrosoftPersonalTenant = "9188040d-6c67-4c5b-b112-36a304b66dad"
	identityMicrosoftObjectID       = "12345678-90ab-cdef-1234-567890abcdef"
)

func (e *identityDBEnv) enableMicrosoft(t *testing.T, clientID string) {
	t.Helper()
	e.saveSignInSettings(t, signin.UpdateInput{Microsoft: &signin.MicrosoftUpdate{Enabled: true, ClientID: clientID}})
}

func (e *identityDBEnv) hasAccount(t *testing.T, email string) bool {
	t.Helper()
	_, err := dbmodels.New(e.PG.DB).GetUserByEmailForTenant(context.Background(), dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: e.tenant.ID, Valid: true},
		Email:    email,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("read the account of %s: %v", email, err)
	}
	return err == nil
}

// A reader signs up with a work or a personal account, and is the same reader
// once the tenant signs them in through another app registration, which gives
// the account another sub.
func TestDBMicrosoftSignInFindsTheAccountThroughAnotherAppRegistration(t *testing.T) {
	t.Parallel()

	env := newIdentityDBEnv(t)
	for _, tc := range []struct{ name, tenantID, email string }{
		{name: "work account", tenantID: identityMicrosoftWorkTenant, email: "staff@example.com"},
		{name: "personal account", tenantID: identityMicrosoftPersonalTenant, email: "reader@example.net"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env.enableMicrosoft(t, identityMicrosoftClientID)
			nonce := tc.name + " 1"
			first := env.mustSignIn(t, microsoftProvider, env.microsoft.Sign(t, signintest.MicrosoftToken(
				identityMicrosoftClientID, tc.tenantID, identityMicrosoftObjectID, tc.email, true, nonce)), nonce)
			if !first.AccountCreated || first.User.Email != tc.email || first.User.Name != "Microsoft Reader" {
				t.Fatalf("first sign-in = %+v, want an account of %s created", first, tc.email)
			}

			env.enableMicrosoft(t, identityMicrosoftOtherClientID)
			nonce = tc.name + " 2"
			again := env.mustSignIn(t, microsoftProvider, env.microsoft.Sign(t, signintest.MicrosoftToken(
				identityMicrosoftOtherClientID, tc.tenantID, identityMicrosoftObjectID, tc.email, true, nonce)), nonce)
			if again.AccountCreated || again.User.PublicId != first.User.PublicId {
				t.Fatalf("sign-in through another registration = %+v, want the account %s", again, first.User.PublicId)
			}
		})
	}
}

// An administrator of any directory can write any address into an account, so
// one Microsoft does not vouch for neither opens an account nor reaches the
// account holding it. The reader links Microsoft from a session instead.
func TestDBMicrosoftSignInTrustsOnlyAnAddressMicrosoftVouchesFor(t *testing.T) {
	t.Parallel()

	env := newIdentityDBEnv(t)
	env.enableMicrosoft(t, identityMicrosoftClientID)
	member := env.PG.SeedEndUser(t, env.tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := func(email string, vouched bool, nonce string) string {
		return env.microsoft.Sign(t, signintest.MicrosoftToken(
			identityMicrosoftClientID, identityMicrosoftWorkTenant, identityMicrosoftObjectID, email, vouched, nonce))
	}

	for _, email := range []string{member.Email, "newcomer@example.com"} {
		if _, err := env.signIn(microsoftProvider, token(email, false, "nonce-1"), "nonce-1"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("sign-in with the unvouched %s code = %v, want failed_precondition (err=%v)", email, connect.CodeOf(err), err)
		}
	}
	if env.hasAccount(t, "newcomer@example.com") {
		t.Fatal("an unvouched address opened an account")
	}

	ctx := testutil.WithBearer(context.Background(), env.passwordSession(t, member.Email))
	identities := func() []*publirav1.LinkedIdentity {
		t.Helper()
		listed, err := env.authClient().ListMyIdentities(ctx, &publirav1.ListMyIdentitiesRequest{Tenant: tenantContext(env.tenant)})
		if err != nil {
			t.Fatalf("ListMyIdentities: %v", err)
		}
		return listed.Identities
	}
	if got := identities(); len(got) != 0 {
		t.Fatalf("identities after the refused sign-ins = %v, want none", got)
	}

	// The session names the account, so the link asks for no address at all.
	linked, err := env.link(env.passwordSession(t, member.Email), microsoftProvider, token("", false, "nonce-1"), "nonce-1")
	if err != nil {
		t.Fatalf("LinkIdentity: %v", err)
	}
	if linked.Identity.Provider != microsoftProvider || linked.Identity.Email != "" {
		t.Fatalf("linked identity = %+v, want the Microsoft account without an address", linked.Identity)
	}
	signedIn := env.mustSignIn(t, microsoftProvider, token("", false, "nonce-2"), "nonce-2")
	if signedIn.AccountCreated || signedIn.User.PublicId != member.PublicID {
		t.Fatalf("sign-in after the link = %+v, want the account %s", signedIn, member.PublicID)
	}

	// A fresh Microsoft sign-in confirms the unlink of itself.
	if _, err := env.authClient().UnlinkIdentity(ctx, &publirav1.UnlinkIdentityRequest{
		Tenant:               tenantContext(env.tenant),
		Provider:             microsoftProvider,
		ConfirmationProvider: microsoftProvider,
		IdToken:              token("", false, "nonce-3"),
		Nonce:                "nonce-3",
	}); err != nil {
		t.Fatalf("UnlinkIdentity: %v", err)
	}
	if got := identities(); len(got) != 0 {
		t.Fatalf("identities after the unlink = %v, want none", got)
	}
}

// A vouched-for address signs in to the account that holds it, and a token for
// another client, or while the tenant offers no Microsoft, signs in to none.
func TestDBMicrosoftSignInTakesOnlyTheTenantsOwnClient(t *testing.T) {
	t.Parallel()

	env := newIdentityDBEnv(t)
	member := env.PG.SeedEndUser(t, env.tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	token := func(clientID, nonce string) string {
		return env.microsoft.Sign(t, signintest.MicrosoftToken(
			clientID, identityMicrosoftWorkTenant, identityMicrosoftObjectID, member.Email, true, nonce))
	}

	if _, err := env.signIn(microsoftProvider, token(identityMicrosoftClientID, "nonce-1"), "nonce-1"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("sign-in before Microsoft is offered code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	env.enableMicrosoft(t, identityMicrosoftClientID)
	if _, err := env.signIn(microsoftProvider, token(identityMicrosoftOtherClientID, "nonce-1"), "nonce-1"); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("sign-in with another client's token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	signedIn := env.mustSignIn(t, microsoftProvider, token(identityMicrosoftClientID, "nonce-1"), "nonce-1")
	if signedIn.AccountCreated || signedIn.User.PublicId != member.PublicID {
		t.Fatalf("sign-in = %+v, want the account %s", signedIn, member.PublicID)
	}
}
