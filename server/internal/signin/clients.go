package signin

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
)

// ErrNoClient is a console sign-in with a provider the console has no client
// for.
var ErrNoClient = errors.New("the console has no client for this provider")

var (
	errInvalidDirectoryID  = errors.New("directory (tenant) ID must be a UUID")
	errSecretOfAnotherID   = errors.New("the stored client secret belongs to another client ID")
	errSecretWithoutClient = errors.New("a client secret needs a client ID")
	errDirectoryWithoutApp = errors.New("a directory ID needs an application (client) ID")
)

// ConsoleClients are the Google and Microsoft clients a console signs its staff
// in with, as a row stores them. A client is registered while its ID is set.
type ConsoleClients struct {
	GoogleClientID        sql.NullString
	GoogleClientSecret    SealedSecret
	MicrosoftClientID     sql.NullString
	MicrosoftDirectoryID  sql.NullString
	MicrosoftClientSecret SealedSecret
}

// SealedSecret is a client secret as it is stored, beside the hint a read
// answers in its place.
type SealedSecret struct {
	Encrypted sql.NullString
	Hint      sql.NullString
}

// ConsoleClient is the client a console signs its staff in with for one
// provider.
type ConsoleClient struct {
	Provider string
	ClientID string
	// DirectoryID is the only Microsoft directory whose accounts sign in, and
	// empty where any does, or for another provider.
	DirectoryID string
}

// Registered answers c's client for provider, and whether there is one.
func (c ConsoleClients) Registered(provider string) (ConsoleClient, bool) {
	switch provider {
	case ProviderGoogle:
		return ConsoleClient{Provider: provider, ClientID: c.GoogleClientID.String}, c.GoogleClientID.Valid
	case ProviderMicrosoft:
		return ConsoleClient{Provider: provider, ClientID: c.MicrosoftClientID.String, DirectoryID: c.MicrosoftDirectoryID.String}, c.MicrosoftClientID.Valid
	default:
		return ConsoleClient{}, false
	}
}

// Any reports whether a client is registered at all.
func (c ConsoleClients) Any() bool {
	return c.GoogleClientID.Valid || c.MicrosoftClientID.Valid
}

// TokenVerifier checks an ID token. [*Verifier] is one.
type TokenVerifier interface {
	Verify(ctx context.Context, provider, rawToken string, audiences []string, nonce string) (Claims, error)
}

// Verify checks that rawToken is one the provider issued to c for the sign-in
// nonce stands for. It refuses with [ErrInvalidToken] a Microsoft token of
// another directory than c's: an app registration that admits accounts of any
// directory is issued tokens for all of them.
func (c ConsoleClient) Verify(ctx context.Context, v TokenVerifier, rawToken, nonce string) (Claims, error) {
	claims, err := v.Verify(ctx, c.Provider, rawToken, []string{c.ClientID}, nonce)
	if err != nil {
		return Claims{}, err
	}
	if c.DirectoryID != "" && claims.DirectoryID != c.DirectoryID {
		return Claims{}, fmt.Errorf("%w: directory %q", ErrInvalidToken, claims.DirectoryID)
	}
	return claims, nil
}

// ConsoleGoogleClient is the Google client a save registers. An empty ClientID
// removes the one saved.
type ConsoleGoogleClient struct {
	ClientID         string
	ClientSecretMode secretupdate.Mode
	ClientSecret     string
}

// ConsoleMicrosoftClient is the app registration a save registers. An empty
// ClientID removes the one saved.
type ConsoleMicrosoftClient struct {
	ClientID         string
	DirectoryID      string
	ClientSecretMode secretupdate.Mode
	ClientSecret     string
}

// ConsoleClientsUpdate replaces the clients it names. A nil one is kept as it is
// stored.
type ConsoleClientsUpdate struct {
	Google    *ConsoleGoogleClient
	Microsoft *ConsoleMicrosoftClient
}

// Normalized is u with its IDs in the form they are stored in, or a
// [*fielderr.Invalid] naming the field at fault.
func (u ConsoleClientsUpdate) Normalized() (ConsoleClientsUpdate, error) {
	if u.Google != nil {
		client := *u.Google
		client.ClientID = strings.TrimSpace(client.ClientID)
		if client.ClientID != "" && !ValidGoogleClientID(client.ClientID) {
			return ConsoleClientsUpdate{}, &fielderr.Invalid{Field: "google.client_id", Err: ErrInvalidGoogleClientID}
		}
		if err := checkConsoleSecret(client.ClientID, client.ClientSecretMode, client.ClientSecret); err != nil {
			return ConsoleClientsUpdate{}, fielderr.Within("google", err)
		}
		u.Google = &client
	}
	if u.Microsoft != nil {
		client := *u.Microsoft
		var ok bool
		if client.ClientID, ok = NormalizeMicrosoftID(client.ClientID); client.ClientID != "" && !ok {
			return ConsoleClientsUpdate{}, &fielderr.Invalid{Field: "microsoft.client_id", Err: ErrInvalidMicrosoftClientID}
		}
		client.DirectoryID, ok = NormalizeMicrosoftID(client.DirectoryID)
		switch {
		case client.ClientID == "" && client.DirectoryID != "":
			return ConsoleClientsUpdate{}, &fielderr.Invalid{Field: "microsoft.client_id", Err: errDirectoryWithoutApp}
		case client.ClientID != "" && !ok:
			return ConsoleClientsUpdate{}, &fielderr.Invalid{Field: "microsoft.directory_id", Err: errInvalidDirectoryID}
		}
		if err := checkConsoleSecret(client.ClientID, client.ClientSecretMode, client.ClientSecret); err != nil {
			return ConsoleClientsUpdate{}, fielderr.Within("microsoft", err)
		}
		u.Microsoft = &client
	}
	return u, nil
}

func checkConsoleSecret(clientID string, mode secretupdate.Mode, secret string) error {
	resolved, err := secretupdate.Resolve(mode, secret, ErrClientSecretRequired)
	if errors.Is(err, secretupdate.ErrInvalidMode) {
		return &fielderr.Invalid{Field: "client_secret_update_mode", Err: err}
	}
	if err != nil {
		return &fielderr.Invalid{Field: "client_secret", Err: err}
	}
	if clientID == "" && resolved == secretupdate.Replace {
		return &fielderr.Invalid{Field: "client_id", Err: errSecretWithoutClient}
	}
	return nil
}

// ConsoleSecretBindings are what a console's client secrets are sealed for.
type ConsoleSecretBindings struct {
	Google    secretcrypto.Binding
	Microsoft secretcrypto.Binding
}

// Apply is what the row holding stored ends up holding once u, which is
// [ConsoleClientsUpdate.Normalized], is saved. It writes nothing.
func (u ConsoleClientsUpdate) Apply(stored ConsoleClients, secrets secretcrypto.SecretManager, bindings ConsoleSecretBindings) (ConsoleClients, error) {
	next := stored
	if u.Google != nil {
		secret, err := nextConsoleSecret(secrets, bindings.Google, stored.GoogleClientSecret,
			stored.GoogleClientID.String, u.Google.ClientID, u.Google.ClientSecretMode, u.Google.ClientSecret)
		if err != nil {
			return ConsoleClients{}, fielderr.Within("google", err)
		}
		next.GoogleClientID, next.GoogleClientSecret = nullable(u.Google.ClientID), secret
	}
	if u.Microsoft != nil {
		secret, err := nextConsoleSecret(secrets, bindings.Microsoft, stored.MicrosoftClientSecret,
			stored.MicrosoftClientID.String, u.Microsoft.ClientID, u.Microsoft.ClientSecretMode, u.Microsoft.ClientSecret)
		if err != nil {
			return ConsoleClients{}, fielderr.Within("microsoft", err)
		}
		next.MicrosoftClientID, next.MicrosoftDirectoryID = nullable(u.Microsoft.ClientID), nullable(u.Microsoft.DirectoryID)
		next.MicrosoftClientSecret = secret
	}
	return next, nil
}

// nextConsoleSecret is the secret the row ends up holding for clientID. The
// stored one is kept only for the client ID it was saved with, and goes with a
// client that is removed.
func nextConsoleSecret(secrets secretcrypto.SecretManager, binding secretcrypto.Binding, stored SealedSecret, storedClientID, clientID string, mode secretupdate.Mode, replacement string) (SealedSecret, error) {
	if clientID == "" || mode == secretupdate.Clear {
		return SealedSecret{}, nil
	}
	sameClient := clientID == storedClientID
	replacement = strings.TrimSpace(replacement)
	if sameClient {
		decrypter, _ := secrets.(secretupdate.Decrypter)
		mode = secretupdate.KeepIfSame(mode, replacement, stored.Encrypted.String, decrypter, binding)
	}
	if mode.Keeps() {
		if stored.Encrypted.Valid && !sameClient {
			return SealedSecret{}, &fielderr.Invalid{Field: "client_secret", Err: errSecretOfAnotherID}
		}
		return stored, nil
	}
	encrypted, err := Seal(secrets, binding, replacement)
	if err != nil {
		return SealedSecret{}, err
	}
	return SealedSecret{Encrypted: nullable(encrypted), Hint: nullable(secrethint.Mask(replacement))}, nil
}

// ChangesFrom names what became of each client since previous, for the audit
// trail, and never a value.
func (c ConsoleClients) ChangesFrom(previous ConsoleClients) string {
	var parts []string
	for _, client := range []struct {
		name                       string
		previousID, nextID         sql.NullString
		previousSecret, nextSecret sql.NullString
		moved                      bool
	}{
		{ProviderGoogle, previous.GoogleClientID, c.GoogleClientID, previous.GoogleClientSecret.Encrypted, c.GoogleClientSecret.Encrypted, false},
		{ProviderMicrosoft, previous.MicrosoftClientID, c.MicrosoftClientID, previous.MicrosoftClientSecret.Encrypted, c.MicrosoftClientSecret.Encrypted, previous.MicrosoftDirectoryID != c.MicrosoftDirectoryID},
	} {
		switch {
		case client.nextID != client.previousID && !client.previousID.Valid:
			parts = append(parts, client.name+"=registered")
		case client.nextID != client.previousID && !client.nextID.Valid:
			parts = append(parts, client.name+"=removed")
		case client.nextID != client.previousID || client.moved:
			parts = append(parts, client.name+"=replaced")
		case client.nextSecret != client.previousSecret && !client.nextSecret.Valid:
			parts = append(parts, client.name+".client_secret=cleared")
		case client.nextSecret != client.previousSecret:
			parts = append(parts, client.name+".client_secret=replaced")
		}
	}
	return strings.Join(parts, ", ")
}
