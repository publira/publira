package tenantwebauthn

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenantwebauthn/webauthntest"
)

func TestAdminConsoleRPID(t *testing.T) {
	tests := []struct {
		name        string
		domain      string
		adminDomain sql.NullString
		want        string
	}{
		{name: "keeps the default console host to itself", domain: "comics.example", want: "admin.comics.example"},
		{name: "keeps a saved subdomain of the storefront to itself", domain: "comics.example", adminDomain: sql.NullString{String: "staff.comics.example", Valid: true}, want: "staff.comics.example"},
		{name: "keeps a console outside the storefront's domain to itself", domain: "comics.example", adminDomain: sql.NullString{String: "console.publisher.example", Valid: true}, want: "console.publisher.example"},
		{name: "keeps a console on the storefront's own host to itself", domain: "comics.example", adminDomain: sql.NullString{String: "comics.example", Valid: true}, want: "comics.example"},
		{name: "leaves the port out", domain: "comics.localhost:3180", want: "admin.comics.localhost"},
		{name: "keeps a console to itself under a storefront host that is no registrable domain", domain: "localhost:3080", want: "admin.localhost"},
		{name: "folds the case of a saved host", domain: "Comics.Example", want: "admin.comics.example"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv(tenantorigin.SchemeEnv, "")
			got, err := AdminConsoleRPID(dbmodels.Tenant{Domain: tt.domain, AdminDomain: tt.adminDomain})
			if err != nil {
				t.Fatalf("AdminConsoleRPID: %v", err)
			}
			if got != tt.want {
				t.Fatalf("AdminConsoleRPID = %q, want %q", got, tt.want)
			}
		})
	}
}

// A console served under the storefront's domain is still a relying party of
// its own, so a passkey registered on the storefront answers the console in
// no way: not through the storefront's RP ID, and not from the console's
// origin either.
func TestRelyingPartiesShareNoCredentials(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	tenant := dbmodels.Tenant{Domain: "comics.example", Name: "Comics"}

	console, err := AdminConsole(tenant)
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}
	site, err := Site(tenant, nil)
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	if console.ID != "admin.comics.example" || site.ID != "comics.example" {
		t.Fatalf("RP IDs = %q and %q, want each surface's own host", console.ID, site.ID)
	}
	if console.Origin != "https://admin.comics.example" || site.Origin != "https://comics.example" {
		t.Fatalf("origins = %q and %q", console.Origin, site.Origin)
	}

	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}
	storefront := webauthntest.New(t, site.Origin)
	user.Credentials = []dbmodels.UserWebauthnCredential{register(t, site, storefront, user)}

	assert := func() error {
		t.Helper()
		options, ceremony, err := console.BeginAuthentication(user)
		if err != nil {
			t.Fatalf("BeginAuthentication: %v", err)
		}
		parsed, _, err := ParseAssertion([]byte(storefront.Assert(t, string(options))))
		if err != nil {
			t.Fatalf("ParseAssertion: %v", err)
		}
		_, err = console.FinishAuthentication(user, ceremony, parsed)
		return err
	}

	// Asserted on the console, the storefront's passkey still signs over the
	// storefront's RP ID, which is what the console refuses it for.
	storefront.Origin = console.Origin
	refusedFor(t, assert(), rpIDHashMismatch)

	// Signed over the console's RP ID on the storefront, it differs from what
	// the console accepts in its origin alone, and is refused for that.
	storefront.Origin = site.Origin
	storefront.RPID = console.ID
	refusedFor(t, assert(), originMismatch)
}

func TestRelyingPartiesAcceptTheirOwnOriginAlone(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	console, err := AdminConsole(dbmodels.Tenant{Domain: "comics.example", Name: "Comics"})
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}

	authenticator := webauthntest.New(t, console.Origin)
	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}
	row := register(t, console, authenticator, user)
	user.Credentials = []dbmodels.UserWebauthnCredential{row}

	// The console's own credential, asserted on the storefront, is the
	// console's to refuse.
	authenticator.Origin = "https://comics.example"
	options, ceremony, err := console.BeginAuthentication(user)
	if err != nil {
		t.Fatalf("BeginAuthentication: %v", err)
	}
	parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
	if err != nil {
		t.Fatalf("ParseAssertion: %v", err)
	}
	_, err = console.FinishAuthentication(user, ceremony, parsed)
	refusedFor(t, err, originMismatch)

	authenticator.Origin = console.Origin
	options, ceremony, err = console.BeginAuthentication(user)
	if err != nil {
		t.Fatalf("BeginAuthentication: %v", err)
	}
	parsed, challenge, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
	if err != nil {
		t.Fatalf("ParseAssertion: %v", err)
	}
	if challenge != ceremony.Challenge {
		t.Fatalf("parsed challenge = %q, want %q", challenge, ceremony.Challenge)
	}
	credential, err := console.FinishAuthentication(user, ceremony, parsed)
	if err != nil {
		t.Fatalf("FinishAuthentication: %v", err)
	}
	if credential.Authenticator.SignCount != authenticator.SignCount {
		t.Fatalf("sign count = %d, want %d", credential.Authenticator.SignCount, authenticator.SignCount)
	}
}

// The Android app's origin is the certificate's SHA-256 digest itself, as
// Credential Manager writes it into clientDataJSON.
func TestAndroidAppOrigin(t *testing.T) {
	got, err := AndroidAppOrigin(appCertFingerprint)
	if err != nil {
		t.Fatalf("AndroidAppOrigin: %v", err)
	}
	if got != appOrigin {
		t.Fatalf("AndroidAppOrigin = %q, want %q", got, appOrigin)
	}
	for _, fingerprint := range []string{"", "14:6D:E9", appCertFingerprint + ":00", "ZZ" + appCertFingerprint[2:]} {
		if _, err := AndroidAppOrigin(fingerprint); err == nil {
			t.Fatalf("AndroidAppOrigin(%q) accepted a value that is no SHA-256 fingerprint", fingerprint)
		}
	}
}

// The storefront's passkeys are registered and asserted from the tenant's
// Android app as well as from the storefront itself, and from an app signed
// with any other certificate no more than from a foreign site. The console
// accepts no app.
func TestSiteAcceptsTheTenantsAndroidApp(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	tenant := dbmodels.Tenant{Domain: "comics.example", Name: "Comics"}
	site, err := Site(tenant, []string{otherCertFingerprint, appCertFingerprint})
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	otherOrigin, err := AndroidAppOrigin(otherCertFingerprint)
	if err != nil {
		t.Fatalf("AndroidAppOrigin: %v", err)
	}
	user := User{Handle: UserHandle("USER00000001"), Name: "reader@comics.example", DisplayName: "Reader"}

	app := webauthntest.New(t, appOrigin)
	user.Credentials = []dbmodels.UserWebauthnCredential{register(t, site, app, user)}

	assert := func(rp *RelyingParty, origin string) error {
		t.Helper()
		app.Origin = origin
		options, ceremony, err := rp.BeginAuthentication(user)
		if err != nil {
			t.Fatalf("BeginAuthentication: %v", err)
		}
		parsed, _, err := ParseAssertion([]byte(app.Assert(t, string(options))))
		if err != nil {
			t.Fatalf("ParseAssertion: %v", err)
		}
		_, err = rp.FinishAuthentication(user, ceremony, parsed)
		return err
	}
	for _, origin := range []string{appOrigin, otherOrigin, site.Origin} {
		if err := assert(site, origin); err != nil {
			t.Fatalf("the storefront refused an assertion from %s: %v", origin, err)
		}
	}
	for _, origin := range []string{unsavedAppOrigin, "https://elsewhere.example"} {
		refusedFor(t, assert(site, origin), originMismatch)
	}

	stranger := webauthntest.New(t, unsavedAppOrigin)
	options, ceremony, err := site.BeginRegistration(User{Handle: UserHandle("USER00000002"), Name: "other@comics.example", DisplayName: "Other"})
	if err != nil {
		t.Fatalf("BeginRegistration: %v", err)
	}
	parsed, _, err := ParseRegistration([]byte(stranger.Register(t, string(options))))
	if err != nil {
		t.Fatalf("ParseRegistration: %v", err)
	}
	_, err = site.FinishRegistration(User{Handle: UserHandle("USER00000002")}, ceremony, parsed)
	refusedFor(t, err, originMismatch)

	// A storefront without an app accepts none, and the console never does.
	appless, err := Site(tenant, nil)
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	refusedFor(t, assert(appless, appOrigin), originMismatch)
	console, err := AdminConsole(tenant)
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}
	consoleApp := webauthntest.New(t, appOrigin)
	options, ceremony, err = console.BeginRegistration(user)
	if err != nil {
		t.Fatalf("BeginRegistration: %v", err)
	}
	parsed, _, err = ParseRegistration([]byte(consoleApp.Register(t, string(options))))
	if err != nil {
		t.Fatalf("ParseRegistration: %v", err)
	}
	_, err = console.FinishRegistration(user, ceremony, parsed)
	refusedFor(t, err, originMismatch)
}

func TestFinishAuthenticationRefusesACounterThatWentBackwards(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	console, err := AdminConsole(dbmodels.Tenant{Domain: "comics.example"})
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}
	authenticator := webauthntest.New(t, console.Origin)
	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}
	row := register(t, console, authenticator, user)
	row.SignCount = 10
	user.Credentials = []dbmodels.UserWebauthnCredential{row}

	authenticator.SignCount = 4
	options, ceremony, err := console.BeginAuthentication(user)
	if err != nil {
		t.Fatalf("BeginAuthentication: %v", err)
	}
	parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
	if err != nil {
		t.Fatalf("ParseAssertion: %v", err)
	}
	if _, err := console.FinishAuthentication(user, ceremony, parsed); !errors.Is(err, ErrSignCountRegressed) {
		t.Fatalf("FinishAuthentication = %v, want %v", err, ErrSignCountRegressed)
	}
}

// A ceremony is finished only by the relying party that began it, and only
// before its expiry, whichever of the three ceremonies it is. Each credential
// and assertion below is one the relying party accepts with the ceremony as
// begun, so the ceremony is all that refuses it.
func TestFinishRefusesACeremonyOfAnotherRelyingPartyOrPastItsExpiry(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	tenant := dbmodels.Tenant{Domain: "comics.example", AdminDomain: sql.NullString{String: "console.publisher.example", Valid: true}}
	console, err := AdminConsole(tenant)
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}
	site, err := Site(tenant, nil)
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}

	for _, tt := range []struct {
		name string
		// foreignRPID is the RP ID of the tenant's other relying party.
		foreignRPID string
		// finish begins a ceremony, has change applied to what is kept of it,
		// and finishes it.
		finish func(t *testing.T, change func(*Ceremony)) error
	}{
		{
			name:        "registration",
			foreignRPID: site.ID,
			finish: func(t *testing.T, change func(*Ceremony)) error {
				authenticator := webauthntest.New(t, console.Origin)
				options, ceremony, err := console.BeginRegistration(user)
				if err != nil {
					t.Fatalf("BeginRegistration: %v", err)
				}
				parsed, _, err := ParseRegistration([]byte(authenticator.Register(t, string(options))))
				if err != nil {
					t.Fatalf("ParseRegistration: %v", err)
				}
				change(&ceremony)
				_, err = console.FinishRegistration(user, ceremony, parsed)
				return err
			},
		},
		{
			name:        "authentication",
			foreignRPID: site.ID,
			finish: func(t *testing.T, change func(*Ceremony)) error {
				authenticator := webauthntest.New(t, console.Origin)
				user := user
				user.Credentials = []dbmodels.UserWebauthnCredential{register(t, console, authenticator, user)}
				options, ceremony, err := console.BeginAuthentication(user)
				if err != nil {
					t.Fatalf("BeginAuthentication: %v", err)
				}
				parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
				if err != nil {
					t.Fatalf("ParseAssertion: %v", err)
				}
				change(&ceremony)
				_, err = console.FinishAuthentication(user, ceremony, parsed)
				return err
			},
		},
		{
			name:        "discoverable authentication",
			foreignRPID: console.ID,
			finish: func(t *testing.T, change func(*Ceremony)) error {
				authenticator := webauthntest.New(t, site.Origin)
				user := user
				user.Credentials = []dbmodels.UserWebauthnCredential{register(t, site, authenticator, user)}
				options, ceremony, err := site.BeginDiscoverableAuthentication()
				if err != nil {
					t.Fatalf("BeginDiscoverableAuthentication: %v", err)
				}
				parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
				if err != nil {
					t.Fatalf("ParseAssertion: %v", err)
				}
				change(&ceremony)
				_, err = site.FinishDiscoverableAuthentication(ceremony, parsed, func([]byte, []byte) (User, error) {
					return user, nil
				})
				return err
			},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if err := tt.finish(t, func(*Ceremony) {}); err != nil {
				t.Fatalf("finish the ceremony as begun: %v", err)
			}
			if err := tt.finish(t, func(c *Ceremony) { c.RPID = tt.foreignRPID }); !errors.Is(err, ErrCeremonyMismatch) {
				t.Fatalf("finish with another RP ID = %v, want %v", err, ErrCeremonyMismatch)
			}
			if err := tt.finish(t, func(c *Ceremony) { c.ExpiresAt = time.Now().Add(-time.Second) }); !errors.Is(err, ErrCeremonyMismatch) {
				t.Fatalf("finish past its expiry = %v, want %v", err, ErrCeremonyMismatch)
			}
		})
	}
}

func TestFinishRegistrationRequiresUserVerification(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	console, err := AdminConsole(dbmodels.Tenant{Domain: "comics.example"})
	if err != nil {
		t.Fatalf("AdminConsole: %v", err)
	}
	authenticator := webauthntest.New(t, console.Origin)
	authenticator.UserVerified = false
	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}

	options, ceremony, err := console.BeginRegistration(user)
	if err != nil {
		t.Fatalf("BeginRegistration: %v", err)
	}
	parsed, _, err := ParseRegistration([]byte(authenticator.Register(t, string(options))))
	if err != nil {
		t.Fatalf("ParseRegistration: %v", err)
	}
	_, err = console.FinishRegistration(user, ceremony, parsed)
	refusedFor(t, err, userNotVerified)
}

// A passkey signs a reader in to the storefront by itself and answers the
// console's second factor, so both refuse an assertion made without user
// verification, even with a credential registered with it.
func TestFinishAuthenticationRequiresUserVerification(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	tenant := dbmodels.Tenant{Domain: "comics.example"}
	user := User{Handle: UserHandle("USER00000001"), Name: "staff@comics.example", DisplayName: "Staff"}

	t.Run("console", func(t *testing.T) {
		console, err := AdminConsole(tenant)
		if err != nil {
			t.Fatalf("AdminConsole: %v", err)
		}
		authenticator := webauthntest.New(t, console.Origin)
		user := user
		user.Credentials = []dbmodels.UserWebauthnCredential{register(t, console, authenticator, user)}

		authenticator.UserVerified = false
		options, ceremony, err := console.BeginAuthentication(user)
		if err != nil {
			t.Fatalf("BeginAuthentication: %v", err)
		}
		parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
		if err != nil {
			t.Fatalf("ParseAssertion: %v", err)
		}
		_, err = console.FinishAuthentication(user, ceremony, parsed)
		refusedFor(t, err, userNotVerified)
	})

	t.Run("storefront", func(t *testing.T) {
		site, err := Site(tenant, nil)
		if err != nil {
			t.Fatalf("Site: %v", err)
		}
		authenticator := webauthntest.New(t, site.Origin)
		user := user
		user.Credentials = []dbmodels.UserWebauthnCredential{register(t, site, authenticator, user)}

		authenticator.UserVerified = false
		options, ceremony, err := site.BeginDiscoverableAuthentication()
		if err != nil {
			t.Fatalf("BeginDiscoverableAuthentication: %v", err)
		}
		parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
		if err != nil {
			t.Fatalf("ParseAssertion: %v", err)
		}
		_, err = site.FinishDiscoverableAuthentication(ceremony, parsed, func([]byte, []byte) (User, error) {
			return user, nil
		})
		refusedFor(t, err, userNotVerified)
	})
}

// The storefront signs a reader in with a passkey alone, so it asks for a
// discoverable credential, where the console, asking for a second factor after
// a password, only prefers one.
func TestSiteRequiresAResidentKey(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	tenant := dbmodels.Tenant{Domain: "comics.example"}
	user := User{Handle: UserHandle("USER00000001"), Name: "reader@comics.example", DisplayName: "Reader"}

	for _, tt := range []struct {
		name        string
		rp          func(dbmodels.Tenant) (*RelyingParty, error)
		residentKey string
		require     bool
	}{
		{name: "storefront", rp: func(tenant dbmodels.Tenant) (*RelyingParty, error) { return Site(tenant, nil) }, residentKey: "required", require: true},
		{name: "console", rp: AdminConsole, residentKey: "preferred", require: false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			rp, err := tt.rp(tenant)
			if err != nil {
				t.Fatalf("relying party: %v", err)
			}
			options, _, err := rp.BeginRegistration(user)
			if err != nil {
				t.Fatalf("BeginRegistration: %v", err)
			}
			var creation struct {
				AuthenticatorSelection struct {
					ResidentKey        string `json:"residentKey"`
					RequireResidentKey bool   `json:"requireResidentKey"`
					UserVerification   string `json:"userVerification"`
				} `json:"authenticatorSelection"`
			}
			if err := json.Unmarshal(options, &creation); err != nil {
				t.Fatalf("read creation options: %v", err)
			}
			selection := creation.AuthenticatorSelection
			if selection.ResidentKey != tt.residentKey || selection.RequireResidentKey != tt.require || selection.UserVerification != "required" {
				t.Fatalf("authenticatorSelection = %+v, want residentKey %q, requireResidentKey %v, userVerification required", selection, tt.residentKey, tt.require)
			}
		})
	}
}

// A sign-in that names no account allows no credential in particular, and the
// account the authenticator's credential names is the one it signs in to, so
// long as the user handle the authenticator returns is that account's.
func TestFinishDiscoverableAuthenticationNamesTheAccountByItsCredential(t *testing.T) {
	t.Setenv(tenantorigin.SchemeEnv, "")
	site, err := Site(dbmodels.Tenant{Domain: "comics.example"}, nil)
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	authenticator := webauthntest.New(t, site.Origin)
	user := User{Handle: UserHandle("USER00000001"), Name: "reader@comics.example", DisplayName: "Reader"}
	user.Credentials = []dbmodels.UserWebauthnCredential{register(t, site, authenticator, user)}

	begin := func() (*protocol.ParsedCredentialAssertionData, Ceremony) {
		t.Helper()
		options, ceremony, err := site.BeginDiscoverableAuthentication()
		if err != nil {
			t.Fatalf("BeginDiscoverableAuthentication: %v", err)
		}
		var request struct {
			AllowCredentials []any  `json:"allowCredentials"`
			RPID             string `json:"rpId"`
			UserVerification string `json:"userVerification"`
		}
		if err := json.Unmarshal(options, &request); err != nil {
			t.Fatalf("read request options: %v", err)
		}
		if len(request.AllowCredentials) != 0 || request.RPID != site.ID || request.UserVerification != "required" {
			t.Fatalf("request options = %+v, want no credential named, the storefront's RP ID, and user verification", request)
		}
		parsed, _, err := ParseAssertion([]byte(authenticator.Assert(t, string(options))))
		if err != nil {
			t.Fatalf("ParseAssertion: %v", err)
		}
		return parsed, ceremony
	}

	parsed, ceremony := begin()
	var handed []byte
	credential, err := site.FinishDiscoverableAuthentication(ceremony, parsed, func(credentialID, userHandle []byte) (User, error) {
		handed = userHandle
		if !bytes.Equal(credentialID, authenticator.CredentialID) {
			return User{}, errors.New("unknown credential")
		}
		return user, nil
	})
	if err != nil {
		t.Fatalf("FinishDiscoverableAuthentication: %v", err)
	}
	if !bytes.Equal(credential.ID, authenticator.CredentialID) || !bytes.Equal(handed, user.Handle) {
		t.Fatalf("credential %x for handle %q, want %x for %q", credential.ID, handed, authenticator.CredentialID, user.Handle)
	}

	// An account the lookup answers for the credential that is not the one the
	// handle names is refused.
	parsed, ceremony = begin()
	other := user
	other.Handle = UserHandle("USER00000002")
	if _, err := site.FinishDiscoverableAuthentication(ceremony, parsed, func([]byte, []byte) (User, error) {
		return other, nil
	}); err == nil {
		t.Fatal("FinishDiscoverableAuthentication accepted a user handle of another account")
	}

	// A credential the lookup does not know is refused.
	parsed, ceremony = begin()
	if _, err := site.FinishDiscoverableAuthentication(ceremony, parsed, func([]byte, []byte) (User, error) {
		return User{}, errors.New("unknown credential")
	}); err == nil {
		t.Fatal("FinishDiscoverableAuthentication accepted a credential the lookup did not know")
	}
}

// The reasons go-webauthn gives for refusing a ceremony, in the Details or the
// DevInfo of the protocol.Error it answers. A refusal is checked for its
// reason because a ceremony that differs in more than the one respect a test
// means would otherwise pass on whichever check happens to run first.
const (
	originMismatch   = "Error validating origin"
	rpIDHashMismatch = "RP Hash mismatch"
	userNotVerified  = "User verification required but flag not set by authenticator"
)

// refusedFor fails the test unless err is go-webauthn's refusal for reason.
func refusedFor(t *testing.T, err error, reason string) {
	t.Helper()

	var refusal *protocol.Error
	if !errors.As(err, &refusal) {
		t.Fatalf("err = %v, want a refusal for %q", err, reason)
	}
	if !strings.Contains(refusal.Details, reason) && !strings.Contains(refusal.DevInfo, reason) {
		t.Fatalf("refused for %q (%s), want %q", refusal.Details, refusal.DevInfo, reason)
	}
}

// register runs a whole registration and answers the row it would store.
func register(t *testing.T, rp *RelyingParty, authenticator *webauthntest.Authenticator, user User) dbmodels.UserWebauthnCredential {
	t.Helper()

	options, ceremony, err := rp.BeginRegistration(user)
	if err != nil {
		t.Fatalf("BeginRegistration: %v", err)
	}
	parsed, challenge, err := ParseRegistration([]byte(authenticator.Register(t, string(options))))
	if err != nil {
		t.Fatalf("ParseRegistration: %v", err)
	}
	if challenge != ceremony.Challenge {
		t.Fatalf("parsed challenge = %q, want %q", challenge, ceremony.Challenge)
	}
	credential, err := rp.FinishRegistration(user, ceremony, parsed)
	if err != nil {
		t.Fatalf("FinishRegistration: %v", err)
	}
	if AAGUID(credential) != uuid.UUID(webauthntest.AAGUID) {
		t.Fatalf("AAGUID = %s, want %s", AAGUID(credential), uuid.UUID(webauthntest.AAGUID))
	}
	return dbmodels.UserWebauthnCredential{
		RpID:           rp.ID,
		CredentialID:   credential.ID,
		PublicKey:      credential.PublicKey,
		SignCount:      int64(credential.Authenticator.SignCount),
		Aaguid:         AAGUID(credential),
		Transports:     Transports(credential),
		BackupEligible: credential.Flags.BackupEligible,
		BackedUp:       credential.Flags.BackupState,
	}
}

// appCertFingerprint is a signing certificate of the tenant's Android app, and
// appOrigin the origin Credential Manager reports for it.
const (
	appCertFingerprint   = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5"
	appOrigin            = "android:apk-key-hash:FG3pg8VzBlDY7rmVLzT8ZBagg0LmHb6oigSWsj_PROU"
	otherCertFingerprint = "00:01:02:03:04:05:06:07:08:09:0A:0B:0C:0D:0E:0F:10:11:12:13:14:15:16:17:18:19:1A:1B:1C:1D:1E:1F"
	unsavedAppOrigin     = "android:apk-key-hash:__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA"
)
