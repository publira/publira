// Package platformsignin saves how operators sign in to the Platform Console,
// the Google and Microsoft clients, whether a password is taken, and whether a
// provider's own second factor is, and checks the ID tokens issued to the
// clients.
//
// A save is refused with a [*fielderr.Invalid] naming the field at fault, with
// [ErrConflict], with [ErrClientRequired], with [ErrMfaClientRequired], or with
// [secretcrypto.ErrUnavailable] on a server started without the secret
// encryption keys. Any other error of a save is the
// database's or the encryptor's.
package platformsignin

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/signin"
)

// The audit actions of a save: a change to the clients, the password sign-in
// turned off and on, and the provider's own second factor accepted in place of
// the console's and no longer.
const (
	ActionSettingsUpdated  = "platform_sign_in_settings_updated"
	ActionPasswordDisabled = "platform_password_sign_in_disabled"
	ActionPasswordEnabled  = "platform_password_sign_in_enabled"

	ActionProviderMfaAccepted    = "platform_provider_mfa_accepted"
	ActionProviderMfaNotAccepted = "platform_provider_mfa_not_accepted"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("platform sign-in settings have changed since they were read")
	// ErrClientRequired refuses a save that would leave the password sign-in
	// off with no client to sign in through.
	ErrClientRequired = errors.New("the password sign-in can be off only while a Google or Microsoft client is registered")
	// ErrMfaClientRequired refuses a save that would leave the provider's own
	// second factor accepted with no client for it to apply to.
	ErrMfaClientRequired = errors.New("a provider's own second factor can be accepted only while a Google or Microsoft client is registered")

	errNegativeRevision = errors.New("expected_revision must not be negative")
	errNothingGiven     = errors.New("google, microsoft, password_sign_in_disabled, or provider_mfa_accepted is required")
)

var secretBindings = signin.ConsoleSecretBindings{
	Google:    secretcrypto.ForPlatform(secretcrypto.PurposePlatformGoogleClientSecret),
	Microsoft: secretcrypto.ForPlatform(secretcrypto.PurposePlatformMicrosoftClientSecret),
}

// Querier reads the saved settings.
type Querier interface {
	GetPlatformSignInConfig(ctx context.Context) (dbmodels.PlatformSignInConfig, error)
}

// Get reads the saved settings, answering the zero row, which has no client, the
// password sign-in on, and no provider's second factor accepted, when nothing is
// saved.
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

// Verify checks that rawToken is one provider issued to config's client for the
// sign-in nonce stands for. It refuses with [signin.ErrNoClient] when config has
// none.
func Verify(ctx context.Context, v signin.TokenVerifier, config dbmodels.PlatformSignInConfig, provider, rawToken, nonce string) (signin.Claims, error) {
	client, ok := clientsOf(config).Registered(provider)
	if !ok {
		return signin.Claims{}, signin.ErrNoClient
	}
	return client.Verify(ctx, v, rawToken, nonce)
}

// SaveParams replaces the values it names. A nil one is kept as it is stored.
type SaveParams struct {
	Google    *signin.ConsoleGoogleClient
	Microsoft *signin.ConsoleMicrosoftClient
	// PasswordDisabled turns the password sign-in off, or on again.
	PasswordDisabled *bool
	// ProviderMfaAccepted accepts the provider's own second factor in place of
	// the console's, or asks for the console's again.
	ProviderMfaAccepted *bool
	// ExpectedRevision is the revision the save was derived from, 0 when
	// nothing was saved.
	ExpectedRevision int64
}

// Validate refuses p without reading anything, and normalizes its IDs.
func (p *SaveParams) Validate() error {
	if p.ExpectedRevision < 0 {
		return &fielderr.Invalid{Field: "expected_revision", Err: errNegativeRevision}
	}
	if p.Google == nil && p.Microsoft == nil && p.PasswordDisabled == nil && p.ProviderMfaAccepted == nil {
		return &fielderr.Invalid{Field: "google", Err: errNothingGiven}
	}
	clients, err := signin.ConsoleClientsUpdate{Google: p.Google, Microsoft: p.Microsoft}.Normalized()
	if err != nil {
		return err
	}
	p.Google, p.Microsoft = clients.Google, clients.Microsoft
	return nil
}

// Save writes p in one transaction on db, with its entries filed under actor. The
// row is locked first, so a secret the save keeps is the one its revision was
// compared against. A save that changes no stored value writes nothing and
// files nothing.
func Save(
	ctx context.Context,
	db *sql.DB,
	logger *slog.Logger,
	secrets secretcrypto.SecretManager,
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
	if next.PasswordSignInDisabled && !next.GoogleClientID.Valid && !next.MicrosoftClientID.Valid {
		return dbmodels.PlatformSignInConfig{}, ErrClientRequired
	}
	// The release before removes the last client without looking at the
	// setting, and a save of the password sign-in alone is not refused for it.
	if next.ProviderMfaAccepted && !next.GoogleClientID.Valid && !next.MicrosoftClientID.Valid &&
		(p.Google != nil || p.Microsoft != nil || p.ProviderMfaAccepted != nil) {
		return dbmodels.PlatformSignInConfig{}, ErrMfaClientRequired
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
	audit := func(action, reason string) error {
		if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
			Action:     action,
			TargetType: "sign_in_config",
			TargetID:   "platform",
			Outcome:    auditlog.OutcomeSuccess,
			Reason:     reason,
		})); err != nil {
			return fmt.Errorf("audit %s: %w", action, err)
		}
		return nil
	}
	if reason := clientsOf(saved).ChangesFrom(clientsOf(current)); reason != "" {
		if err := audit(ActionSettingsUpdated, reason); err != nil {
			return dbmodels.PlatformSignInConfig{}, err
		}
	}
	if next.PasswordSignInDisabled != previous.PasswordSignInDisabled {
		action := ActionPasswordEnabled
		if next.PasswordSignInDisabled {
			action = ActionPasswordDisabled
		}
		if err := audit(action, ""); err != nil {
			return dbmodels.PlatformSignInConfig{}, err
		}
	}
	if next.ProviderMfaAccepted != previous.ProviderMfaAccepted {
		action := ActionProviderMfaNotAccepted
		if next.ProviderMfaAccepted {
			action = ActionProviderMfaAccepted
		}
		if err := audit(action, ""); err != nil {
			return dbmodels.PlatformSignInConfig{}, err
		}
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
		PasswordSignInDisabled:         config.PasswordSignInDisabled,
		ProviderMfaAccepted:            config.ProviderMfaAccepted,
	}
}

func configParams(p SaveParams, current dbmodels.PlatformSignInConfig, secrets secretcrypto.SecretManager) (dbmodels.UpdatePlatformSignInConfigParams, error) {
	clients, err := signin.ConsoleClientsUpdate{Google: p.Google, Microsoft: p.Microsoft}.Apply(clientsOf(current), secrets, secretBindings)
	if err != nil {
		return dbmodels.UpdatePlatformSignInConfigParams{}, err
	}
	params := dbmodels.UpdatePlatformSignInConfigParams{
		GoogleClientID:                 clients.GoogleClientID,
		GoogleClientSecretEncrypted:    clients.GoogleClientSecret.Encrypted,
		GoogleClientSecretHint:         clients.GoogleClientSecret.Hint,
		MicrosoftClientID:              clients.MicrosoftClientID,
		MicrosoftDirectoryID:           clients.MicrosoftDirectoryID,
		MicrosoftClientSecretEncrypted: clients.MicrosoftClientSecret.Encrypted,
		MicrosoftClientSecretHint:      clients.MicrosoftClientSecret.Hint,
		PasswordSignInDisabled:         current.PasswordSignInDisabled,
		ProviderMfaAccepted:            current.ProviderMfaAccepted,
	}
	if p.PasswordDisabled != nil {
		params.PasswordSignInDisabled = *p.PasswordDisabled
	}
	if p.ProviderMfaAccepted != nil {
		params.ProviderMfaAccepted = *p.ProviderMfaAccepted
	}
	return params, nil
}

func clientsOf(config dbmodels.PlatformSignInConfig) signin.ConsoleClients {
	return signin.ConsoleClients{
		GoogleClientID:        config.GoogleClientID,
		GoogleClientSecret:    signin.SealedSecret{Encrypted: config.GoogleClientSecretEncrypted, Hint: config.GoogleClientSecretHint},
		MicrosoftClientID:     config.MicrosoftClientID,
		MicrosoftDirectoryID:  config.MicrosoftDirectoryID,
		MicrosoftClientSecret: signin.SealedSecret{Encrypted: config.MicrosoftClientSecretEncrypted, Hint: config.MicrosoftClientSecretHint},
	}
}
