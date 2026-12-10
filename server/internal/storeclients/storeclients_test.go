package storeclients_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/publira/publira/server/internal/appstore"
	"github.com/publira/publira/server/internal/appstore/appstoretest"
	"github.com/publira/publira/server/internal/googleplay"
	"github.com/publira/publira/server/internal/storeclients"
)

// variables are every variable ConfigFromEnv reads.
var variables = []string{
	"PUBLIRA_APP_STORE_API_URL",
	"PUBLIRA_APP_STORE_ROOT_CERT_FILE",
	"PUBLIRA_GOOGLE_PLAY_API_URL",
	"PUBLIRA_GOOGLE_PLAY_TOKEN_URL",
	"PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL",
}

func unsetAll(t *testing.T) {
	t.Helper()
	for _, name := range variables {
		t.Setenv(name, "")
	}
}

// signedTransaction answers a transaction signer signs.
func signedTransaction(t *testing.T, signer *appstoretest.Signer) string {
	t.Helper()
	return signer.Sign(t, appstoretest.Transaction{
		TransactionID: "2000000000000001",
		BundleID:      "com.example.reader",
		ProductID:     "episode_300",
		Type:          appstore.TypeConsumable,
		Environment:   appstore.EnvironmentSandbox,
	})
}

func TestConfigFromEnvKeepsTheStoresOwnWhenUnset(t *testing.T) {
	unsetAll(t)
	cfg, err := storeclients.ConfigFromEnv()
	if err != nil {
		t.Fatalf("ConfigFromEnv: %v", err)
	}
	if cfg.AppStore.ProductionEndpoint != "" || cfg.AppStore.SandboxEndpoint != "" || cfg.AppStoreRoots != nil ||
		cfg.GooglePlay != (googleplay.Config{}) || cfg.GooglePlayPush.CertsURL != "" {
		t.Fatalf("cfg = %+v, want the zero value", cfg)
	}
	// Apple's root signs nothing a test can, so a chain of the test's own is
	// refused.
	if _, err := cfg.AppStoreVerifier().VerifyTransaction(signedTransaction(t, appstoretest.NewSigner(t))); err == nil {
		t.Fatal("the verifier of the zero Config accepted a chain Apple did not issue")
	}
}

func TestConfigFromEnvReplacesEveryOrigin(t *testing.T) {
	unsetAll(t)
	t.Setenv("PUBLIRA_APP_STORE_API_URL", " http://127.0.0.1:8900 ")
	t.Setenv("PUBLIRA_GOOGLE_PLAY_API_URL", "http://127.0.0.1:8900")
	t.Setenv("PUBLIRA_GOOGLE_PLAY_TOKEN_URL", "http://127.0.0.1:8900/token")
	t.Setenv("PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL", "http://127.0.0.1:8400/keys")
	cfg, err := storeclients.ConfigFromEnv()
	if err != nil {
		t.Fatalf("ConfigFromEnv: %v", err)
	}
	if cfg.AppStore.ProductionEndpoint != "http://127.0.0.1:8900" || cfg.AppStore.SandboxEndpoint != "http://127.0.0.1:8900" {
		t.Fatalf("App Store = %+v, want both environments on the configured origin", cfg.AppStore)
	}
	if cfg.GooglePlay.Endpoint != "http://127.0.0.1:8900" || cfg.GooglePlay.TokenURL != "http://127.0.0.1:8900/token" {
		t.Fatalf("Google Play = %+v", cfg.GooglePlay)
	}
	if cfg.GooglePlayPush.CertsURL != "http://127.0.0.1:8400/keys" {
		t.Fatalf("Google Play push = %+v", cfg.GooglePlayPush)
	}
}

func TestConfigFromEnvRefusesAURLItCannotCall(t *testing.T) {
	for _, name := range []string{"PUBLIRA_APP_STORE_API_URL", "PUBLIRA_GOOGLE_PLAY_API_URL", "PUBLIRA_GOOGLE_PLAY_TOKEN_URL", "PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL"} {
		for _, value := range []string{"not a url", "127.0.0.1:8900", "ftp://127.0.0.1:8900", "http://"} {
			t.Run(name+" refuses "+value, func(t *testing.T) {
				unsetAll(t)
				t.Setenv(name, value)
				if _, err := storeclients.ConfigFromEnv(); err == nil {
					t.Fatalf("ConfigFromEnv(%s=%q) = nil error, want one", name, value)
				}
			})
		}
	}
}

func TestConfigFromEnvTrustsTheRootsTheFileHolds(t *testing.T) {
	signer := appstoretest.NewSigner(t)
	path := filepath.Join(t.TempDir(), "roots.pem")
	if err := os.WriteFile(path, signer.RootPEM(), 0o600); err != nil {
		t.Fatal(err)
	}
	unsetAll(t)
	t.Setenv("PUBLIRA_APP_STORE_ROOT_CERT_FILE", path)
	cfg, err := storeclients.ConfigFromEnv()
	if err != nil {
		t.Fatalf("ConfigFromEnv: %v", err)
	}
	verifier := cfg.AppStoreVerifier()
	if _, err := verifier.VerifyTransaction(signedTransaction(t, signer)); err != nil {
		t.Fatalf("VerifyTransaction of the trusted root's chain: %v", err)
	}
	if _, err := verifier.VerifyTransaction(signedTransaction(t, appstoretest.NewSigner(t))); err == nil {
		t.Fatal("the verifier accepted a chain of a root the file does not hold")
	}
}

func TestConfigFromEnvRefusesARootFileItCannotTrust(t *testing.T) {
	dir := t.TempDir()
	empty := filepath.Join(dir, "empty.pem")
	if err := os.WriteFile(empty, []byte("no certificate here\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, path := range map[string]string{
		"a missing file":           filepath.Join(dir, "missing.pem"),
		"a file of no certificate": empty,
	} {
		t.Run(name, func(t *testing.T) {
			unsetAll(t)
			t.Setenv("PUBLIRA_APP_STORE_ROOT_CERT_FILE", path)
			if _, err := storeclients.ConfigFromEnv(); err == nil {
				t.Fatal("ConfigFromEnv = nil error, want one")
			}
		})
	}
}
