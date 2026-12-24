// Package platformsignin saves the Google and Microsoft clients operators sign
// in to the Platform Console with, and checks the ID tokens issued to them.
//
// A save is refused with a [*fielderr.Invalid] naming the field at fault, with
// [ErrConflict], or with [signin.ErrSecretManagerUnavailable] on a server
// started without the secret encryption keys. Any other error of a save is the
// database's or the encryptor's.
package platformsignin

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
)

// ActionSettingsUpdated is the audit action of a change to the clients.
const ActionSettingsUpdated = "platform_sign_in_settings_updated"

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("platform sign-in settings have changed since they were read")
	// ErrNoClient is a sign-in with a provider the platform has no client for.
	ErrNoClient = errors.New("the platform has no client for this provider")

	errNegativeRevision    = errors.New("expected_revision must not be negative")
	errInvalidDirectoryID  = errors.New("directory (tenant) ID must be a UUID")
	errSecretOfAnotherID   = errors.New("the stored client secret belongs to another client ID")
	errSecretWithoutClient = errors.New("a client secret needs a client ID")
	errDirectoryWithoutApp = errors.New("a directory ID needs an application (client) ID")
	errNoClientGiven       = errors.New("google or microsoft is required")
)

// Querier reads the saved clients.
type Querier interface {
	GetPlatformSignInConfig(ctx context.Context) (dbmodels.PlatformSignInConfig, error)
}

// Get reads the saved clients, answering the zero row, which has none, when
// nothing is saved.
func Get(ctx context.Context, q Querier) (dbmodels.PlatformSignInConfig, error) {
	config, err := q.GetPlatformSignInConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformSignInConfig{}, nil
	}
	if err != nil {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("get platform sign-in config: %w", err)
	}
	return config, nil
}

// Verifier checks an ID token. [*signin.Verifier] is one.
type Verifier interface {
	Verify(ctx context.Context, provider, rawToken string, audiences []string, nonce string) (signin.Claims, error)
}

// Verify checks that rawToken is one provider issued to config's client for the
// sign-in nonce stands for. It refuses with [ErrNoClient] when config has none,
// and with [signin.ErrInvalidToken] a Microsoft token of another directory than
// the registered one: an app registration that admits accounts of any directory
// is issued tokens for all of them.
func Verify(ctx context.Context, v Verifier, config dbmodels.PlatformSignInConfig, provider, rawToken, nonce string) (signin.Claims, error) {
	var clientID sql.NullString
	switch provider {
	case signin.ProviderGoogle:
		clientID = config.GoogleClientID
	case signin.ProviderMicrosoft:
		clientID = config.MicrosoftClientID
	}
	if !clientID.Valid {
		return signin.Claims{}, ErrNoClient
	}
	claims, err := v.Verify(ctx, provider, rawToken, []string{clientID.String}, nonce)
	if err != nil {
		return signin.Claims{}, err
	}
	if provider == signin.ProviderMicrosoft && claims.DirectoryID != config.MicrosoftDirectoryID.String {
		return signin.Claims{}, fmt.Errorf("%w: directory %q", signin.ErrInvalidToken, claims.DirectoryID)
	}
	return claims, nil
}

// GoogleClient is the Google client a save registers. An empty ClientID removes
// the one saved.
type GoogleClient struct {
	ClientID         string
	ClientSecretMode secretupdate.Mode
	ClientSecret     string
}

// MicrosoftClient is the app registration a save registers. An empty ClientID
// removes the one saved.
type MicrosoftClient struct {
	ClientID         string
	DirectoryID      string
	ClientSecretMode secretupdate.Mode
	ClientSecret     string
}

// SaveParams replaces the clients it names. A nil one is kept as it is stored.
type SaveParams struct {
	Google    *GoogleClient
	Microsoft *MicrosoftClient
	// ExpectedRevision is the revision the save was derived from, 0 when
	// nothing was saved.
	ExpectedRevision int64
}

// Validate refuses p without reading anything, and normalizes its IDs.
func (p *SaveParams) Validate() error {
	if p.ExpectedRevision < 0 {
		return &fielderr.Invalid{Field: "expected_revision", Err: errNegativeRevision}
	}
	if p.Google == nil && p.Microsoft == nil {
		return &fielderr.Invalid{Field: "google", Err: errNoClientGiven}
	}
	if p.Google != nil {
		client := *p.Google
		client.ClientID = strings.TrimSpace(client.ClientID)
		if client.ClientID != "" && !signin.ValidGoogleClientID(client.ClientID) {
			return &fielderr.Invalid{Field: "google.client_id", Err: signin.ErrInvalidGoogleClientID}
		}
		if err := checkSecret(client.ClientID, client.ClientSecretMode, client.ClientSecret); err != nil {
			return fielderr.Within("google", err)
		}
		p.Google = &client
	}
	if p.Microsoft != nil {
		client := *p.Microsoft
		var ok bool
		if client.ClientID, ok = signin.NormalizeMicrosoftID(client.ClientID); client.ClientID != "" && !ok {
			return &fielderr.Invalid{Field: "microsoft.client_id", Err: signin.ErrInvalidMicrosoftClientID}
		}
		client.DirectoryID, ok = signin.NormalizeMicrosoftID(client.DirectoryID)
		switch {
		case client.ClientID == "" && client.DirectoryID != "":
			return &fielderr.Invalid{Field: "microsoft.client_id", Err: errDirectoryWithoutApp}
		case client.ClientID != "" && !ok:
			return &fielderr.Invalid{Field: "microsoft.directory_id", Err: errInvalidDirectoryID}
		}
		if err := checkSecret(client.ClientID, client.ClientSecretMode, client.ClientSecret); err != nil {
			return fielderr.Within("microsoft", err)
		}
		p.Microsoft = &client
	}
	return nil
}

func checkSecret(clientID string, mode secretupdate.Mode, secret string) error {
	resolved, err := secretupdate.Resolve(mode, secret, signin.ErrClientSecretRequired)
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

// Save writes p in one transaction on db, with its entry filed under actor. The
// row is locked first, so a secret the save keeps is the one its revision was
// compared against. A save that changes no stored value writes nothing and
// files nothing.
func Save(
	ctx context.Context,
	db *sql.DB,
	logger *slog.Logger,
	secrets signin.SecretManager,
	actor auditlog.PlatformActor,
	p SaveParams,
) (dbmodels.PlatformSignInConfig, error) {
	if err := p.Validate(); err != nil {
		return dbmodels.PlatformSignInConfig{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	q := dbmodels.New(tx)

	current, err := q.LockPlatformSignInConfig(ctx)
	found := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("lock platform sign-in config: %w", err)
	}
	if p.ExpectedRevision != current.Revision {
		return dbmodels.PlatformSignInConfig{}, ErrConflict
	}
	next, err := configParams(p, current, secrets)
	if err != nil {
		return dbmodels.PlatformSignInConfig{}, err
	}
	previous := storedParams(current)
	if next == previous {
		return current, nil
	}
	var saved dbmodels.PlatformSignInConfig
	if found {
		saved, err = q.UpdatePlatformSignInConfig(ctx, next)
	} else {
		saved, err = q.InsertPlatformSignInConfig(ctx, dbmodels.InsertPlatformSignInConfigParams(next))
		// Two first saves both find nothing to lock; the primary key settles
		// which one wins.
		if dberr.IsUniqueViolation(err) {
			return dbmodels.PlatformSignInConfig{}, ErrConflict
		}
	}
	if err != nil {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("write platform sign-in config: %w", err)
	}
	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		Action:     ActionSettingsUpdated,
		TargetType: "sign_in_config",
		TargetID:   "platform",
		Outcome:    auditlog.OutcomeSuccess,
		Reason:     auditReason(previous, next),
	})); err != nil {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("audit %s: %w", ActionSettingsUpdated, err)
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.PlatformSignInConfig{}, fmt.Errorf("commit: %w", err)
	}
	return saved, nil
}

func storedParams(config dbmodels.PlatformSignInConfig) dbmodels.UpdatePlatformSignInConfigParams {
	return dbmodels.UpdatePlatformSignInConfigParams{
		GoogleClientID:                 config.GoogleClientID,
		GoogleClientSecretEncrypted:    config.GoogleClientSecretEncrypted,
		GoogleClientSecretHint:         config.GoogleClientSecretHint,
		MicrosoftClientID:              config.MicrosoftClientID,
		MicrosoftDirectoryID:           config.MicrosoftDirectoryID,
		MicrosoftClientSecretEncrypted: config.MicrosoftClientSecretEncrypted,
		MicrosoftClientSecretHint:      config.MicrosoftClientSecretHint,
	}
}

func configParams(p SaveParams, current dbmodels.PlatformSignInConfig, secrets signin.SecretManager) (dbmodels.UpdatePlatformSignInConfigParams, error) {
	params := storedParams(current)
	if p.Google != nil {
		secret, err := nextSecret(secrets, secretcrypto.PurposePlatformGoogleClientSecret,
			sealedSecret{encrypted: current.GoogleClientSecretEncrypted, hint: current.GoogleClientSecretHint},
			current.GoogleClientID.String, p.Google.ClientID, p.Google.ClientSecretMode, p.Google.ClientSecret)
		if err != nil {
			return dbmodels.UpdatePlatformSignInConfigParams{}, fielderr.Within("google", err)
		}
		params.GoogleClientID = nullable(p.Google.ClientID)
		params.GoogleClientSecretEncrypted, params.GoogleClientSecretHint = secret.encrypted, secret.hint
	}
	if p.Microsoft != nil {
		secret, err := nextSecret(secrets, secretcrypto.PurposePlatformMicrosoftClientSecret,
			sealedSecret{encrypted: current.MicrosoftClientSecretEncrypted, hint: current.MicrosoftClientSecretHint},
			current.MicrosoftClientID.String, p.Microsoft.ClientID, p.Microsoft.ClientSecretMode, p.Microsoft.ClientSecret)
		if err != nil {
			return dbmodels.UpdatePlatformSignInConfigParams{}, fielderr.Within("microsoft", err)
		}
		params.MicrosoftClientID = nullable(p.Microsoft.ClientID)
		params.MicrosoftDirectoryID = nullable(p.Microsoft.DirectoryID)
		params.MicrosoftClientSecretEncrypted, params.MicrosoftClientSecretHint = secret.encrypted, secret.hint
	}
	return params, nil
}

type sealedSecret struct {
	encrypted sql.NullString
	hint      sql.NullString
}

// nextSecret is the secret the row ends up holding for clientID. The stored one
// is kept only for the client ID it was saved with, and goes with a client that
// is removed.
func nextSecret(secrets signin.SecretManager, purpose secretcrypto.Purpose, stored sealedSecret, storedClientID, clientID string, mode secretupdate.Mode, replacement string) (sealedSecret, error) {
	if clientID == "" || mode == secretupdate.Clear {
		return sealedSecret{}, nil
	}
	sameClient := clientID == storedClientID
	replacement = strings.TrimSpace(replacement)
	binding := secretcrypto.ForPlatform(purpose)
	if sameClient {
		decrypter, _ := secrets.(secretupdate.Decrypter)
		mode = secretupdate.KeepIfSame(mode, replacement, stored.encrypted.String, decrypter, binding)
	}
	if mode.Keeps() {
		if stored.encrypted.Valid && !sameClient {
			return sealedSecret{}, &fielderr.Invalid{Field: "client_secret", Err: errSecretOfAnotherID}
		}
		return stored, nil
	}
	encrypted, err := signin.Seal(secrets, binding, replacement)
	if err != nil {
		return sealedSecret{}, err
	}
	return sealedSecret{encrypted: nullable(encrypted), hint: nullable(secrethint.Mask(replacement))}, nil
}

// auditReason names what the save did to each client, and never a value.
func auditReason(previous, next dbmodels.UpdatePlatformSignInConfigParams) string {
	var parts []string
	for _, client := range []struct {
		name                       string
		previousID, nextID         sql.NullString
		previousSecret, nextSecret sql.NullString
		moved                      bool
	}{
		{"google", previous.GoogleClientID, next.GoogleClientID, previous.GoogleClientSecretEncrypted, next.GoogleClientSecretEncrypted, false},
		{"microsoft", previous.MicrosoftClientID, next.MicrosoftClientID, previous.MicrosoftClientSecretEncrypted, next.MicrosoftClientSecretEncrypted, previous.MicrosoftDirectoryID != next.MicrosoftDirectoryID},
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

func nullable(value string) sql.NullString {
	return sql.NullString{String: value, Valid: value != ""}
}
