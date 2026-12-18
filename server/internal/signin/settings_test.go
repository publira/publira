package signin_test

import (
	"bytes"
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/pem"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretcrypto/secretcryptotest"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
)

// memoryQueries keeps one tenant's rows the way the upserts would.
type memoryQueries struct {
	config dbmodels.TenantConfig
	apple  *dbmodels.TenantAppleSignInConfig
	google *dbmodels.TenantGoogleSignInConfig
}

func (m *memoryQueries) GetTenantConfigByTenantID(context.Context, uuid.UUID) (dbmodels.TenantConfig, error) {
	return m.config, nil
}

func (m *memoryQueries) GetTenantAppleSignInConfig(context.Context, uuid.UUID) (dbmodels.TenantAppleSignInConfig, error) {
	if m.apple == nil {
		return dbmodels.TenantAppleSignInConfig{}, sql.ErrNoRows
	}
	return *m.apple, nil
}

func (m *memoryQueries) GetTenantGoogleSignInConfig(context.Context, uuid.UUID) (dbmodels.TenantGoogleSignInConfig, error) {
	if m.google == nil {
		return dbmodels.TenantGoogleSignInConfig{}, sql.ErrNoRows
	}
	return *m.google, nil
}

func (m *memoryQueries) UpsertTenantAppleSignInConfig(_ context.Context, arg dbmodels.UpsertTenantAppleSignInConfigParams) (dbmodels.TenantAppleSignInConfig, error) {
	m.apple = &dbmodels.TenantAppleSignInConfig{
		TenantID:            arg.TenantID,
		Enabled:             arg.Enabled,
		ServicesID:          arg.ServicesID,
		TeamID:              arg.TeamID,
		KeyID:               arg.KeyID,
		PrivateKeyEncrypted: arg.PrivateKeyEncrypted,
		PrivateKeyHint:      arg.PrivateKeyHint,
	}
	return *m.apple, nil
}

func (m *memoryQueries) UpsertTenantGoogleSignInConfig(_ context.Context, arg dbmodels.UpsertTenantGoogleSignInConfigParams) (dbmodels.TenantGoogleSignInConfig, error) {
	m.google = &dbmodels.TenantGoogleSignInConfig{
		TenantID:    arg.TenantID,
		Enabled:     arg.Enabled,
		WebClientID: arg.WebClientID,
		IosClientID: arg.IosClientID,
	}
	return *m.google, nil
}

func newManager(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	manager, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatalf("secretcrypto.NewManager: %v", err)
	}
	return manager
}

func TestSettingsStoreTheAppleKeySealedAndAnswerOnlyItsHint(t *testing.T) {
	queries := &memoryQueries{config: dbmodels.TenantConfig{IosBundleIdentifier: sql.NullString{String: "com.example.app", Valid: true}}}
	settings := signin.NewSettings(queries, newManager(t))
	tenantID := uuid.Must(uuid.NewV7())
	keyPEM := signintest.PrivateKeyPEM(t)

	cfg, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{
		Apple: signin.AppleUpdate{
			Enabled:              true,
			ServicesID:           servicesID,
			TeamID:               "team123456",
			KeyID:                "key1234567",
			PrivateKey:           keyPEM,
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
		Google: signin.GoogleUpdate{Enabled: true, WebClientID: webClientID},
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if !cfg.Apple.Ready || cfg.Apple.TeamID != "TEAM123456" || cfg.Apple.KeyID != "KEY1234567" || !cfg.Apple.PrivateKeyConfigured {
		t.Fatalf("apple = %+v", cfg.Apple)
	}
	if want := secrethint.PrivateKey(keyPEM); want == "" || cfg.Apple.PrivateKeyHint != want {
		t.Fatalf("hint = %q, want the fingerprint of its public key, %q", cfg.Apple.PrivateKeyHint, want)
	}
	if got := cfg.Apple.Audiences(); len(got) != 2 || got[0] != servicesID || got[1] != "com.example.app" {
		t.Fatalf("apple audiences = %v", got)
	}
	if !secretcrypto.IsEncryptedEnvelope(queries.apple.PrivateKeyEncrypted.String) {
		t.Fatalf("stored key = %q, want an envelope", queries.apple.PrivateKeyEncrypted.String)
	}
	if !cfg.Google.Ready || len(cfg.Google.Audiences()) != 1 {
		t.Fatalf("google = %+v", cfg.Google)
	}

	creds, err := settings.LoadAppleCredentials(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("LoadAppleCredentials: %v", err)
	}
	if creds.PrivateKey != strings.TrimSpace(keyPEM) || creds.TeamID != "TEAM123456" || creds.KeyID != "KEY1234567" {
		t.Fatalf("credentials = %+v", creds)
	}

	// A request that says nothing about the key keeps it.
	kept, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{
		Apple: signin.AppleUpdate{Enabled: true, ServicesID: servicesID, TeamID: "TEAM123456", KeyID: "KEY1234567"},
	})
	if err != nil {
		t.Fatalf("Update keeping the key: %v", err)
	}
	if kept.Apple.PrivateKeyHint != cfg.Apple.PrivateKeyHint || kept.Google.Enabled {
		t.Fatalf("kept = %+v", kept)
	}
}

func TestSettingsRefuseWhatCannotSignIn(t *testing.T) {
	keyPEM := signintest.PrivateKeyPEM(t)
	for _, tc := range []struct {
		name  string
		input signin.UpdateInput
		want  error
	}{
		{
			name:  "apple enabled without a key",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{Enabled: true, ServicesID: servicesID, TeamID: "TEAM123456", KeyID: "KEY1234567"}},
			want:  signin.ErrAppleCredentialsRequired,
		},
		{
			name:  "a private key block that does not parse as PKCS #8",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{PrivateKey: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----", PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidPrivateKey,
		},
		{
			name:  "a key that is not PEM",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{PrivateKey: "AAAA", PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidPrivateKey,
		},
		{
			name:  "a P-256 PKCS #8 key in a block other than PRIVATE KEY",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{PrivateKey: pkcs8KeyPEM(t, "EC PRIVATE KEY", ecKey(t, elliptic.P256())), PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidPrivateKey,
		},
		{
			name:  "an RSA PKCS #8 key",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{PrivateKey: pkcs8KeyPEM(t, "PRIVATE KEY", rsaKey(t)), PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidPrivateKey,
		},
		{
			name:  "a P-384 PKCS #8 key",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{PrivateKey: pkcs8KeyPEM(t, "PRIVATE KEY", ecKey(t, elliptic.P384())), PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidPrivateKey,
		},
		{
			name:  "a malformed team ID",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{TeamID: "TEAM", PrivateKey: keyPEM, PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidTeamID,
		},
		{
			name:  "a malformed key ID",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{TeamID: "TEAM123456", KeyID: "KEY", PrivateKey: keyPEM, PrivateKeyUpdateMode: secretupdate.Replace}},
			want:  signin.ErrInvalidKeyID,
		},
		{
			name:  "a malformed services ID",
			input: signin.UpdateInput{Apple: signin.AppleUpdate{ServicesID: "no-dots"}},
			want:  signin.ErrInvalidServicesID,
		},
		{
			name:  "google enabled without a client",
			input: signin.UpdateInput{Google: signin.GoogleUpdate{Enabled: true}},
			want:  signin.ErrGoogleClientRequired,
		},
		{
			name:  "a client ID of something other than Google",
			input: signin.UpdateInput{Google: signin.GoogleUpdate{WebClientID: "client.example.com"}},
			want:  signin.ErrInvalidGoogleClientID,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := signin.NewSettings(&memoryQueries{}, newManager(t))
			if _, err := settings.Update(context.Background(), uuid.Must(uuid.NewV7()), tc.input); !errors.Is(err, tc.want) {
				t.Fatalf("Update error = %v, want %v", err, tc.want)
			}
		})
	}
}

// Apple is ready only where a client can sign in with it: the storefront's
// Services ID, or the iOS app the tenant's association names.
func TestAppleIsReadyOnlyWithAClientToSignInWith(t *testing.T) {
	queries := &memoryQueries{}
	settings := signin.NewSettings(queries, newManager(t))
	cfg, err := settings.Update(context.Background(), uuid.Must(uuid.NewV7()), signin.UpdateInput{
		Apple: signin.AppleUpdate{Enabled: true, TeamID: "TEAM123456", KeyID: "KEY1234567", PrivateKey: signintest.PrivateKeyPEM(t), PrivateKeyUpdateMode: secretupdate.Replace},
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if cfg.Apple.Ready {
		t.Fatalf("apple ready without a services ID or an iOS app, want not ready: %+v", cfg.Apple)
	}
}

func TestSettingsClearTheAppleKey(t *testing.T) {
	queries := &memoryQueries{}
	settings := signin.NewSettings(queries, newManager(t))
	tenantID := uuid.Must(uuid.NewV7())
	apple := signin.AppleUpdate{Enabled: true, ServicesID: servicesID, TeamID: "TEAM123456", KeyID: "KEY1234567"}

	stored := apple
	stored.PrivateKey, stored.PrivateKeyUpdateMode = signintest.PrivateKeyPEM(t), secretupdate.Replace
	if _, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Apple: stored}); err != nil {
		t.Fatalf("Update storing the key: %v", err)
	}

	// Clearing the key of an enabled provider would leave it nothing to sign with.
	cleared := apple
	cleared.PrivateKeyUpdateMode = secretupdate.Clear
	if _, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Apple: cleared}); !errors.Is(err, signin.ErrAppleCredentialsRequired) {
		t.Fatalf("Update clearing the key of an enabled provider error = %v, want %v", err, signin.ErrAppleCredentialsRequired)
	}

	cleared.Enabled = false
	cfg, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Apple: cleared})
	if err != nil {
		t.Fatalf("Update clearing the key: %v", err)
	}
	if cfg.Apple.PrivateKeyConfigured || cfg.Apple.PrivateKeyHint != "" {
		t.Fatalf("apple = %+v, want no key and no hint", cfg.Apple)
	}
	if queries.apple.PrivateKeyEncrypted.Valid || queries.apple.PrivateKeyHint.Valid {
		t.Fatalf("stored row = %+v, want the key and its hint removed", queries.apple)
	}
	if _, err := settings.LoadAppleCredentials(context.Background(), tenantID); !errors.Is(err, signin.ErrAppleNotConfigured) {
		t.Fatalf("LoadAppleCredentials error = %v, want %v", err, signin.ErrAppleNotConfigured)
	}

	// A later save that enables it without a key has no stored key to keep.
	if _, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{Apple: apple}); !errors.Is(err, signin.ErrAppleCredentialsRequired) {
		t.Fatalf("Update enabling without a key error = %v, want %v", err, signin.ErrAppleCredentialsRequired)
	}
}

func TestLoadAppleCredentialsRefuseWithoutAKey(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	manager := newManager(t)
	sealed, err := signin.Seal(manager, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleSignInPrivateKey), strings.TrimSpace(signintest.PrivateKeyPEM(t)))
	if err != nil {
		t.Fatalf("Seal: %v", err)
	}
	for _, tc := range []struct {
		name string
		row  *dbmodels.TenantAppleSignInConfig
	}{
		{name: "no row"},
		{name: "a row without a key", row: appleRow(tenantID, "TEAM123456", "KEY1234567", "")},
		{name: "a row without a team ID", row: appleRow(tenantID, "", "KEY1234567", sealed)},
		{name: "a row without a key ID", row: appleRow(tenantID, "TEAM123456", "", sealed)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := signin.NewSettings(&memoryQueries{apple: tc.row}, manager)
			creds, err := settings.LoadAppleCredentials(context.Background(), tenantID)
			if !errors.Is(err, signin.ErrAppleNotConfigured) {
				t.Fatalf("LoadAppleCredentials error = %v, want %v", err, signin.ErrAppleNotConfigured)
			}
			if creds != (signin.AppleCredentials{}) {
				t.Fatalf("credentials = %+v, want none", creds)
			}
		})
	}
}

// A tenant that has turned Apple sign-in off still owes Apple the revocation
// of the refresh tokens it holds, which takes the key.
func TestLoadAppleCredentialsAnswerTheKeyWhileAppleIsOff(t *testing.T) {
	settings := signin.NewSettings(&memoryQueries{}, newManager(t))
	tenantID := uuid.Must(uuid.NewV7())
	keyPEM := signintest.PrivateKeyPEM(t)
	cfg, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{
		Apple: signin.AppleUpdate{TeamID: "TEAM123456", KeyID: "KEY1234567", PrivateKey: keyPEM, PrivateKeyUpdateMode: secretupdate.Replace},
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if cfg.Apple.Enabled || !cfg.Apple.PrivateKeyConfigured {
		t.Fatalf("apple = %+v, want disabled with a key", cfg.Apple)
	}

	creds, err := settings.LoadAppleCredentials(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("LoadAppleCredentials: %v", err)
	}
	if creds.PrivateKey != strings.TrimSpace(keyPEM) || creds.TeamID != "TEAM123456" || creds.KeyID != "KEY1234567" {
		t.Fatalf("credentials = %+v", creds)
	}
}

func TestSettingsWithoutASecretManagerNeitherStoreNorLoadTheKey(t *testing.T) {
	queries := &memoryQueries{}
	settings := signin.NewSettings(queries, nil)
	tenantID := uuid.Must(uuid.NewV7())
	_, err := settings.Update(context.Background(), tenantID, signin.UpdateInput{
		Apple: signin.AppleUpdate{TeamID: "TEAM123456", KeyID: "KEY1234567", PrivateKey: signintest.PrivateKeyPEM(t), PrivateKeyUpdateMode: secretupdate.Replace},
	})
	if !errors.Is(err, signin.ErrSecretManagerUnavailable) {
		t.Fatalf("Update error = %v, want %v", err, signin.ErrSecretManagerUnavailable)
	}
	if queries.apple != nil {
		t.Fatalf("stored row = %+v, want nothing stored", queries.apple)
	}

	sealed, err := signin.Seal(newManager(t), secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleSignInPrivateKey), strings.TrimSpace(signintest.PrivateKeyPEM(t)))
	if err != nil {
		t.Fatalf("Seal: %v", err)
	}
	queries.apple = appleRow(tenantID, "TEAM123456", "KEY1234567", sealed)
	if _, err := settings.LoadAppleCredentials(context.Background(), tenantID); !errors.Is(err, signin.ErrSecretManagerUnavailable) {
		t.Fatalf("LoadAppleCredentials error = %v, want %v", err, signin.ErrSecretManagerUnavailable)
	}
}

func appleRow(tenantID uuid.UUID, teamID, keyID, sealedKey string) *dbmodels.TenantAppleSignInConfig {
	return &dbmodels.TenantAppleSignInConfig{
		TenantID:            tenantID,
		TeamID:              sql.NullString{String: teamID, Valid: teamID != ""},
		KeyID:               sql.NullString{String: keyID, Valid: keyID != ""},
		PrivateKeyEncrypted: sql.NullString{String: sealedKey, Valid: sealedKey != ""},
	}
}

func ecKey(t *testing.T, curve elliptic.Curve) *ecdsa.PrivateKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(curve, rand.Reader)
	if err != nil {
		t.Fatalf("ecdsa.GenerateKey: %v", err)
	}
	return key
}

func rsaKey(t *testing.T) *rsa.PrivateKey {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa.GenerateKey: %v", err)
	}
	return key
}

func pkcs8KeyPEM(t *testing.T, blockType string, key crypto.Signer) string {
	t.Helper()
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatalf("x509.MarshalPKCS8PrivateKey: %v", err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: blockType, Bytes: der}))
}

// Open keeps a refusal that could not be read apart from a value that does not
// open, so a caller retries the one and gives up on the other.
func TestOpenKeepsAnUndecidedRefusalApart(t *testing.T) {
	key := bytes.Repeat([]byte{6}, 32)
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": key}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	unanswered := errors.New("database did not answer")
	mgr.RefuseUnboundWhen(func(context.Context) (bool, error) { return false, unanswered })
	sealed, err := secretcryptotest.V1Sealer{KeyID: "k1", Key: key}.EncryptString(secretcrypto.Binding{}, "token")
	if err != nil {
		t.Fatalf("seal: %v", err)
	}

	_, err = signin.Open(mgr, secretcrypto.ForPlatform(secretcrypto.PurposeAppleRefreshToken), sealed)
	if !errors.Is(err, secretcrypto.ErrUnboundUndecided) || errors.Is(err, signin.ErrDecryptFailed) {
		t.Fatalf("Open error = %v, want ErrUnboundUndecided and not ErrDecryptFailed", err)
	}
}
