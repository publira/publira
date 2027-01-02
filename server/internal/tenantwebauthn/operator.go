package tenantwebauthn

import (
	"fmt"
	"net/url"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// platformConsoleDisplayName is what an authenticator lists an operator's
// passkey under, until the install names its console. It names the console
// rather than the install, so the entry stays apart from the ones of the tenant
// consoles.
const platformConsoleDisplayName = "Publira Platform Console"

// PlatformConsole is the relying party of the Platform Console, which belongs
// to no tenant: origin is the address the install was told its operators open
// it at, and only its scheme, host, and port count. A host no passkey can be
// bound to, such as an IP address, is an error.
func PlatformConsole(origin *url.URL) (*RelyingParty, error) {
	origin = &url.URL{Scheme: origin.Scheme, Host: origin.Host}
	return newRelyingParty(platformConsoleDisplayName, KindPlatformConsole, hostname(origin), origin, nil, protocol.ResidentKeyRequirementPreferred)
}

// Named is rp under displayName, the name an install gave its Platform Console.
// An authenticator keeps the one it was shown at the registration.
func (rp *RelyingParty) Named(displayName string) (*RelyingParty, error) {
	config := *rp.webAuthn.Config
	config.RPDisplayName = displayName
	webAuthn, err := webauthn.New(&config)
	if err != nil {
		return nil, fmt.Errorf("tenantwebauthn: relying party %q: %w", rp.ID, err)
	}
	return &RelyingParty{Kind: rp.Kind, ID: rp.ID, Origin: rp.Origin, webAuthn: webAuthn}, nil
}

// Operator is the operator of the Platform Console a ceremony is for, with the
// credentials it holds for the relying party at hand.
type Operator struct {
	Handle      []byte
	Name        string
	DisplayName string
	Credentials []dbmodels.PlatformUserWebauthnCredential
}

func (o Operator) WebAuthnID() []byte          { return o.Handle }
func (o Operator) WebAuthnName() string        { return o.Name }
func (o Operator) WebAuthnDisplayName() string { return o.DisplayName }

func (o Operator) WebAuthnCredentials() []webauthn.Credential {
	credentials := make([]webauthn.Credential, 0, len(o.Credentials))
	for _, row := range o.Credentials {
		credentials = append(credentials, storedCredential{
			id:             row.CredentialID,
			publicKey:      row.PublicKey,
			signCount:      row.SignCount,
			aaguid:         row.Aaguid,
			transports:     row.Transports,
			backupEligible: row.BackupEligible,
			backedUp:       row.BackedUp,
		}.credential())
	}
	return credentials
}
