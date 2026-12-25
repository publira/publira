// Package consolesignin resolves how a tenant's staff sign in to the tenant
// console, the Google and Microsoft clients and whether a password is taken, and
// saves the console-only clients. Those are optional: without one for a
// provider, the console signs in with the client the tenant's readers do.
//
// A save is refused with a [*fielderr.Invalid] naming the field at fault, with
// [ErrConflict], with [ErrClientRequired], or with
// [signin.ErrSecretManagerUnavailable] on a server started without the secret
// encryption keys. Any other error of a save is the database's or the
// encryptor's.
package consolesignin

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/signin"
)

// The audit actions of a save: a change to the console-only clients, and the
// password sign-in turned off and on.
const (
	ActionSettingsUpdated  = "tenant_console_sign_in_settings_updated"
	ActionPasswordDisabled = "tenant_console_password_sign_in_disabled"
	ActionPasswordEnabled  = "tenant_console_password_sign_in_enabled"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("console sign-in settings have changed since they were read")
	// ErrClientRequired refuses a save that would leave the password sign-in
	// off with no client to sign in to the console through.
	ErrClientRequired = errors.New("the console's password sign-in can be off only while it has a Google or Microsoft client")

	errNegativeRevision = errors.New("expected_revision must not be negative")
	errNothingGiven     = errors.New("google, microsoft, or password_sign_in_disabled is required")
)

// providers are the ones the console offers, in the order it offers them.
var providers = []string{signin.ProviderGoogle, signin.ProviderMicrosoft}

// Get reads the tenant's saved settings, answering the zero row, which has no
// console-only client and the password sign-in on, when nothing is saved.
func Get(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID) (dbmodels.TenantConsoleSignInConfig, error) {
	config, err := q.GetTenantConsoleSignInConfig(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.TenantConsoleSignInConfig{}, nil
	}
	if err != nil {
		return dbmodels.TenantConsoleSignInConfig{}, fmt.Errorf("get tenant console sign-in config: %w", err)
	}
	return config, nil
}

// Clients are the ones the console signs staff in with: the console-only client
// of each provider that has one, and the client readers sign in to the site with
// of each other provider the tenant offers them.
func Clients(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID) ([]signin.ConsoleClient, error) {
	config, err := Get(ctx, q, tenantID)
	if err != nil {
		return nil, err
	}
	site, err := signin.NewSettings(q, nil).Get(ctx, tenantID)
	if err != nil {
		return nil, fmt.Errorf("get tenant sign-in settings: %w", err)
	}
	registered := clientsOf(config)
	var clients []signin.ConsoleClient
	for _, provider := range providers {
		client, ok := registered.Registered(provider)
		if !ok {
			client, ok = siteClient(site, provider)
		}
		if ok {
			clients = append(clients, client)
		}
	}
	return clients, nil
}

// siteClient is the client a browser signs readers in to the site with. The
// iOS app's Google client is not one: the console runs in a browser.
func siteClient(site signin.Config, provider string) (signin.ConsoleClient, bool) {
	client := signin.ConsoleClient{Provider: provider}
	switch provider {
	case signin.ProviderGoogle:
		if site.Google.Ready {
			client.ClientID = site.Google.WebClientID
		}
	case signin.ProviderMicrosoft:
		if site.Microsoft.Ready {
			client.ClientID = site.Microsoft.ClientID
		}
	}
	return client, client.ClientID != ""
}

// Verify checks that rawToken is one provider issued to the client the console
// signs staff in with for the sign-in nonce stands for. It refuses with
// [signin.ErrNoClient] when the console has none.
func Verify(ctx context.Context, q dbmodels.Querier, v signin.TokenVerifier, tenantID uuid.UUID, provider, rawToken, nonce string) (signin.Claims, error) {
	clients, err := Clients(ctx, q, tenantID)
	if err != nil {
		return signin.Claims{}, err
	}
	for _, client := range clients {
		if client.Provider == provider {
			return client.Verify(ctx, v, rawToken, nonce)
		}
	}
	return signin.Claims{}, signin.ErrNoClient
}

// Lock serializes, for the rest of the transaction q is on, the writes that
// decide whether staff can sign in to the tenant's console. A write that can
// take a client away takes it before reading anything, and asks [KeepAClient]
// once it has written.
func Lock(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID) error {
	if err := q.LockTenantConsoleSignIn(ctx, tenantID); err != nil {
		return fmt.Errorf("lock tenant console sign-in: %w", err)
	}
	return nil
}

// KeepAClient refuses with [ErrClientRequired] what the transaction q is on has
// written, where it leaves the password sign-in off and the console without a
// client. The caller holds [Lock].
func KeepAClient(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID) error {
	config, err := Get(ctx, q, tenantID)
	if err != nil || !config.PasswordSignInDisabled {
		return err
	}
	clients, err := Clients(ctx, q, tenantID)
	if err != nil {
		return err
	}
	if len(clients) == 0 {
		return ErrClientRequired
	}
	return nil
}

// ShutsOut reports whether the console has no way in for the account userID:
// its password sign-in is off, and no provider account linked for the console is
// of a provider it has a client for.
func ShutsOut(ctx context.Context, q dbmodels.Querier, tenantID, userID uuid.UUID) (bool, error) {
	config, err := Get(ctx, q, tenantID)
	if err != nil || !config.PasswordSignInDisabled {
		return false, err
	}
	clients, err := Clients(ctx, q, tenantID)
	if err != nil {
		return false, err
	}
	identities, err := q.ListUserIdentitiesForUser(ctx, dbmodels.ListUserIdentitiesForUserParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return false, fmt.Errorf("list linked identities: %w", err)
	}
	for _, identity := range identities {
		if identity.ConsoleLinkedAt.Valid && slices.ContainsFunc(clients, func(client signin.ConsoleClient) bool {
			return client.Provider == identity.Provider
		}) {
			return false, nil
		}
	}
	return true, nil
}

// SaveParams replaces the values it names. A nil one is kept as it is stored.
type SaveParams struct {
	TenantID  uuid.UUID
	Google    *signin.ConsoleGoogleClient
	Microsoft *signin.ConsoleMicrosoftClient
	// PasswordDisabled turns the password sign-in off, or on again.
	PasswordDisabled *bool
	// ExpectedRevision is the revision the save was derived from, 0 when
	// nothing was saved.
	ExpectedRevision int64
}

// Change is one audit entry a save owes: its action and its reason.
type Change struct {
	Action string
	Reason string
}

// Save writes p on q, a transaction, and answers the audit entries it owes. A
// save that changes no stored value writes nothing and owes none. The row is
// locked first, so a secret the save keeps is the one its revision was compared
// against.
func Save(ctx context.Context, q dbmodels.Querier, secrets signin.SecretManager, p SaveParams) (dbmodels.TenantConsoleSignInConfig, []Change, error) {
	fail := func(err error) (dbmodels.TenantConsoleSignInConfig, []Change, error) {
		return dbmodels.TenantConsoleSignInConfig{}, nil, err
	}
	if p.ExpectedRevision < 0 {
		return fail(&fielderr.Invalid{Field: "expected_revision", Err: errNegativeRevision})
	}
	if p.Google == nil && p.Microsoft == nil && p.PasswordDisabled == nil {
		return fail(&fielderr.Invalid{Field: "google", Err: errNothingGiven})
	}
	update, err := signin.ConsoleClientsUpdate{Google: p.Google, Microsoft: p.Microsoft}.Normalized()
	if err != nil {
		return fail(err)
	}

	if err := Lock(ctx, q, p.TenantID); err != nil {
		return fail(err)
	}
	current, err := q.LockTenantConsoleSignInConfig(ctx, p.TenantID)
	found := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fail(fmt.Errorf("lock tenant console sign-in config: %w", err))
	}
	if p.ExpectedRevision != current.Revision {
		return fail(ErrConflict)
	}
	previous := clientsOf(current)
	next, err := update.Apply(previous, secrets, signin.ConsoleSecretBindings{
		Google:    secretcrypto.ForTenant(p.TenantID, secretcrypto.PurposeConsoleGoogleClientSecret),
		Microsoft: secretcrypto.ForTenant(p.TenantID, secretcrypto.PurposeConsoleMicrosoftClientSecret),
	})
	if err != nil {
		return fail(err)
	}
	passwordDisabled := current.PasswordSignInDisabled
	if p.PasswordDisabled != nil {
		passwordDisabled = *p.PasswordDisabled
	}
	if next == previous && passwordDisabled == current.PasswordSignInDisabled {
		return current, nil, nil
	}
	params := dbmodels.UpdateTenantConsoleSignInConfigParams{
		TenantID:                       p.TenantID,
		GoogleClientID:                 next.GoogleClientID,
		GoogleClientSecretEncrypted:    next.GoogleClientSecret.Encrypted,
		GoogleClientSecretHint:         next.GoogleClientSecret.Hint,
		MicrosoftClientID:              next.MicrosoftClientID,
		MicrosoftDirectoryID:           next.MicrosoftDirectoryID,
		MicrosoftClientSecretEncrypted: next.MicrosoftClientSecret.Encrypted,
		MicrosoftClientSecretHint:      next.MicrosoftClientSecret.Hint,
		PasswordSignInDisabled:         passwordDisabled,
	}
	var saved dbmodels.TenantConsoleSignInConfig
	if found {
		saved, err = q.UpdateTenantConsoleSignInConfig(ctx, params)
	} else {
		saved, err = q.InsertTenantConsoleSignInConfig(ctx, dbmodels.InsertTenantConsoleSignInConfigParams(params))
		// Two first saves both find nothing to lock; the primary key settles
		// which one wins.
		if dberr.IsUniqueViolation(err) {
			return fail(ErrConflict)
		}
	}
	if err != nil {
		return fail(fmt.Errorf("write tenant console sign-in config: %w", err))
	}
	if err := KeepAClient(ctx, q, p.TenantID); err != nil {
		return fail(err)
	}
	var changes []Change
	if reason := next.ChangesFrom(previous); reason != "" {
		changes = append(changes, Change{Action: ActionSettingsUpdated, Reason: reason})
	}
	if passwordDisabled != current.PasswordSignInDisabled {
		action := ActionPasswordEnabled
		if passwordDisabled {
			action = ActionPasswordDisabled
		}
		changes = append(changes, Change{Action: action})
	}
	return saved, changes, nil
}

func clientsOf(config dbmodels.TenantConsoleSignInConfig) signin.ConsoleClients {
	return signin.ConsoleClients{
		GoogleClientID:        config.GoogleClientID,
		GoogleClientSecret:    signin.SealedSecret{Encrypted: config.GoogleClientSecretEncrypted, Hint: config.GoogleClientSecretHint},
		MicrosoftClientID:     config.MicrosoftClientID,
		MicrosoftDirectoryID:  config.MicrosoftDirectoryID,
		MicrosoftClientSecret: signin.SealedSecret{Encrypted: config.MicrosoftClientSecretEncrypted, Hint: config.MicrosoftClientSecretHint},
	}
}
