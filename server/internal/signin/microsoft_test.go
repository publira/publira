package signin_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
)

const (
	microsoftClientID      = "11111111-2222-3333-4444-555555555555"
	microsoftOtherClientID = "99999999-2222-3333-4444-555555555555"
	microsoftTenantID      = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	// microsoftPersonalTenantID is the tid of every personal account.
	microsoftPersonalTenantID = "9188040d-6c67-4c5b-b112-36a304b66dad"
	microsoftObjectID         = "12345678-90ab-cdef-1234-567890abcdef"
)

func microsoftVerifier(t *testing.T, keyIssuer string) (*signin.Verifier, *signintest.Provider) {
	t.Helper()
	microsoft := signintest.NewProviderWithKeyIssuer(t, keyIssuer)
	return signintest.Verifier(signintest.NewProvider(t), signintest.NewProvider(t), microsoft), microsoft
}

// The sub of a Microsoft token is another one for each app registration, so
// the same person is one subject only through the tid and oid.
func TestVerifyNamesAMicrosoftAccountTheSameThroughTwoAppRegistrations(t *testing.T) {
	verifier, microsoft := microsoftVerifier(t, signin.MicrosoftIssuerTemplate)
	for _, tenantID := range []string{microsoftTenantID, microsoftPersonalTenantID} {
		for _, clientID := range []string{microsoftClientID, microsoftOtherClientID} {
			raw := microsoft.Sign(t, signintest.MicrosoftToken(clientID, tenantID, microsoftObjectID, "reader@example.com", true, nonce))
			claims, err := verifier.Verify(context.Background(), signin.ProviderMicrosoft, raw, []string{clientID}, nonce)
			if err != nil {
				t.Fatalf("Verify for %s in %s: %v", clientID, tenantID, err)
			}
			if want := tenantID + ":" + microsoftObjectID; claims.Subject != want {
				t.Fatalf("subject for %s = %q, want %q", clientID, claims.Subject, want)
			}
			if claims.Audience != clientID || claims.Email != "reader@example.com" || claims.Name != "Microsoft Reader" {
				t.Fatalf("claims = %+v", claims)
			}
		}
	}
}

// Only xms_edov vouches for the address of a Microsoft account. An
// email_verified claim, which Microsoft does not document, says nothing.
func TestVerifyReadsWhetherMicrosoftVouchesForTheAddress(t *testing.T) {
	verifier, microsoft := microsoftVerifier(t, signin.MicrosoftIssuerTemplate)
	for _, tc := range []struct {
		name string
		edov any
		want bool
	}{
		{name: "absent", edov: nil, want: false},
		{name: "true", edov: true, want: true},
		{name: "the string 1", edov: "1", want: true},
		{name: "the number 1", edov: 1, want: true},
		{name: "false", edov: false, want: false},
		{name: "the string 0", edov: "0", want: false},
		{name: "the number 0", edov: 0, want: false},
		{name: "a list", edov: []string{"true"}, want: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := signintest.MicrosoftToken(microsoftClientID, microsoftTenantID, microsoftObjectID, "reader@example.com", false, nonce)
			token.EmailVerified = true
			if tc.edov != nil {
				token.Claims["xms_edov"] = tc.edov
			}
			claims, err := verifier.Verify(context.Background(), signin.ProviderMicrosoft, microsoft.Sign(t, token), []string{microsoftClientID}, nonce)
			if err != nil {
				t.Fatalf("Verify: %v", err)
			}
			if claims.EmailVerified != tc.want {
				t.Fatalf("EmailVerified = %t, want %t", claims.EmailVerified, tc.want)
			}
		})
	}
}

func TestVerifyRefusesAMicrosoftTokenThatIsNotForThisSignIn(t *testing.T) {
	verifier, microsoft := microsoftVerifier(t, signin.MicrosoftIssuerTemplate)
	stranger := signintest.NewProviderWithKeyIssuer(t, signin.MicrosoftIssuerTemplate)
	for _, tc := range []struct {
		name   string
		signer *signintest.Provider
		change func(*signintest.Token)
	}{
		{name: "another client's token", change: func(tok *signintest.Token) { tok.Audience = microsoftOtherClientID }},
		{name: "a key Microsoft did not publish", signer: stranger, change: func(*signintest.Token) {}},
		{name: "an issuer of another directory than its tid", change: func(tok *signintest.Token) { tok.Claims["tid"] = microsoftPersonalTenantID }},
		{name: "the issuer template as it is", change: func(tok *signintest.Token) { tok.Issuer = signin.MicrosoftIssuerTemplate }},
		{name: "a placeholder for a tid", change: func(tok *signintest.Token) {
			tok.Issuer, tok.Claims["tid"] = signin.MicrosoftIssuerTemplate, "{tenantid}"
		}},
		{name: "a v1.0 issuer", change: func(tok *signintest.Token) { tok.Issuer = "https://sts.windows.net/" + microsoftTenantID + "/" }},
		{name: "another host", change: func(tok *signintest.Token) {
			tok.Issuer = "https://login.example.com/" + microsoftTenantID + "/v2.0"
		}},
		{name: "no tid", change: func(tok *signintest.Token) { delete(tok.Claims, "tid") }},
		{name: "no oid", change: func(tok *signintest.Token) { delete(tok.Claims, "oid") }},
		{name: "an oid that is not a UUID", change: func(tok *signintest.Token) { tok.Claims["oid"] = "reader" }},
		{name: "another nonce", change: func(tok *signintest.Token) { tok.Nonce = "another-nonce" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := signintest.MicrosoftToken(microsoftClientID, microsoftTenantID, microsoftObjectID, "reader@example.com", true, nonce)
			tc.change(&token)
			signer := tc.signer
			if signer == nil {
				signer = microsoft
			}
			_, err := verifier.Verify(context.Background(), signin.ProviderMicrosoft, signer.Sign(t, token), []string{microsoftClientID}, nonce)
			if !errors.Is(err, signin.ErrInvalidToken) {
				t.Fatalf("Verify error = %v, want ErrInvalidToken", err)
			}
		})
	}
}

// Microsoft publishes keys for every directory beside keys for one alone, and
// a key verifies only the tokens of the issuer it is published for.
func TestVerifyHoldsAMicrosoftKeyToTheIssuerItIsPublishedFor(t *testing.T) {
	personalIssuer := "https://login.microsoftonline.com/" + microsoftPersonalTenantID + "/v2.0"
	for _, tc := range []struct {
		name      string
		keyIssuer string
		tenantID  string
		accepted  bool
	}{
		{name: "a personal account's key and token", keyIssuer: personalIssuer, tenantID: microsoftPersonalTenantID, accepted: true},
		{name: "a personal account's key and an organization's token", keyIssuer: personalIssuer, tenantID: microsoftTenantID},
		{name: "a key without an issuer", tenantID: microsoftTenantID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			verifier, microsoft := microsoftVerifier(t, tc.keyIssuer)
			raw := microsoft.Sign(t, signintest.MicrosoftToken(microsoftClientID, tc.tenantID, microsoftObjectID, "reader@example.com", true, nonce))
			_, err := verifier.Verify(context.Background(), signin.ProviderMicrosoft, raw, []string{microsoftClientID}, nonce)
			if tc.accepted && err != nil {
				t.Fatalf("Verify: %v", err)
			}
			if !tc.accepted && !errors.Is(err, signin.ErrInvalidToken) {
				t.Fatalf("Verify error = %v, want ErrInvalidToken", err)
			}
		})
	}
}

func TestSettingsStoreTheMicrosoftSecretSealedAndAnswerOnlyItsHint(t *testing.T) {
	const secret = "abc8Q~defghijklmnopqrstuvwxyz0123456789"
	queries := &memoryQueries{}
	manager := newManager(t)
	settings := signin.NewSettings(queries, manager)
	tenantID := uuid.Must(uuid.NewV7())
	update := func(microsoft *signin.MicrosoftUpdate) (signin.Config, bool) {
		t.Helper()
		cfg, changed, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Microsoft: microsoft})
		if err != nil {
			t.Fatalf("Update: %v", err)
		}
		return cfg, changed
	}

	want := signin.MicrosoftConfig{
		Enabled:                true,
		ClientID:               "aaaaaaaa-2222-3333-4444-555555555555",
		ClientSecretConfigured: true,
		ClientSecretHint:       secrethint.Mask(secret),
		Ready:                  true,
	}
	cfg, changed := update(&signin.MicrosoftUpdate{
		Enabled:                true,
		ClientID:               " AAAAAAAA-2222-3333-4444-555555555555 ",
		ClientSecret:           secret + "\n",
		ClientSecretUpdateMode: secretupdate.Replace,
	})
	if !changed || cfg.Microsoft != want {
		t.Fatalf("microsoft = %+v (changed = %t), want %+v", cfg.Microsoft, changed, want)
	}
	if got := cfg.Microsoft.Audiences(); len(got) != 1 || got[0] != want.ClientID {
		t.Fatalf("audiences = %v, want the client ID", got)
	}
	opened, err := signin.Open(manager, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeMicrosoftSignInClientSecret), queries.microsoft.ClientSecretEncrypted.String)
	if err != nil || opened != secret {
		t.Fatalf("stored secret opens as %q, %v, want the one saved", opened, err)
	}

	// A save that says nothing about Microsoft, and one that says nothing
	// about the secret, both keep what is stored.
	for name, microsoft := range map[string]*signin.MicrosoftUpdate{
		"no Microsoft settings": nil,
		"the secret kept":       {Enabled: true, ClientID: want.ClientID},
	} {
		if cfg, changed := update(microsoft); changed || cfg.Microsoft != want {
			t.Fatalf("%s: microsoft = %+v (changed = %t), want it as it was", name, cfg.Microsoft, changed)
		}
	}
	google, changed, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Google: signin.GoogleUpdate{Enabled: true, WebClientID: webClientID}})
	if err != nil || !changed || google.Microsoft != want {
		t.Fatalf("a Google save left microsoft = %+v (changed = %t, err = %v), want it as it was", google.Microsoft, changed, err)
	}

	// Verifying an ID token takes no secret, so the provider stays ready.
	want.ClientSecretConfigured, want.ClientSecretHint = false, ""
	if cfg, changed := update(&signin.MicrosoftUpdate{Enabled: true, ClientID: want.ClientID, ClientSecretUpdateMode: secretupdate.Clear}); !changed || cfg.Microsoft != want {
		t.Fatalf("microsoft without its secret = %+v (changed = %t), want %+v", cfg.Microsoft, changed, want)
	}
}
