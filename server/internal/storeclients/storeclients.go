// Package storeclients says where publira reaches the App Store and Google
// Play, and which root it trusts what the App Store signs to. The zero value is
// the stores' own, which is what every deployment uses; the E2E stack reads a
// [Config] from the environment that points every one of them at its stand-in.
package storeclients

import (
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/appstore"
	"github.com/publira/publira/server/internal/googleplay"
)

// Config holds the clients' settings.
type Config struct {
	// AppStore replaces the origins of the App Store Server API, production's
	// and the sandbox's alike.
	AppStore appstore.Config
	// AppStoreRoots are trusted in place of Apple Root CA - G3, and nil keeps
	// Apple's.
	AppStoreRoots *x509.CertPool
	// GooglePlay replaces the origins of the Google Play Developer API and of
	// the token endpoint a service account's key is exchanged at.
	GooglePlay googleplay.Config
	// GooglePlayPush replaces the key set Google signs a Pub/Sub push's token
	// with.
	GooglePlayPush googleplay.PushConfig
}

// ConfigFromEnv reads PUBLIRA_APP_STORE_API_URL,
// PUBLIRA_APP_STORE_ROOT_CERT_FILE, PUBLIRA_GOOGLE_PLAY_API_URL,
// PUBLIRA_GOOGLE_PLAY_TOKEN_URL, and PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL. An
// unset variable keeps the store's own, and a value that cannot be one is an
// error, so a misconfiguration stops the process rather than sending a request
// elsewhere.
func ConfigFromEnv() (Config, error) {
	var cfg Config
	urls := []struct {
		name  string
		value *string
	}{
		{"PUBLIRA_APP_STORE_API_URL", &cfg.AppStore.ProductionEndpoint},
		{"PUBLIRA_GOOGLE_PLAY_API_URL", &cfg.GooglePlay.Endpoint},
		{"PUBLIRA_GOOGLE_PLAY_TOKEN_URL", &cfg.GooglePlay.TokenURL},
		{"PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL", &cfg.GooglePlayPush.CertsURL},
	}
	for _, u := range urls {
		value, err := urlFromEnv(u.name)
		if err != nil {
			return Config{}, err
		}
		*u.value = value
	}
	cfg.AppStore.SandboxEndpoint = cfg.AppStore.ProductionEndpoint
	roots, err := rootsFromEnv("PUBLIRA_APP_STORE_ROOT_CERT_FILE")
	if err != nil {
		return Config{}, err
	}
	cfg.AppStoreRoots = roots
	return cfg, nil
}

// AppStoreVerifier answers the verifier of what the App Store signs, trusting
// c.AppStoreRoots when it is set and Apple's root otherwise.
func (c Config) AppStoreVerifier() *appstore.Verifier {
	if c.AppStoreRoots == nil {
		return appstore.NewVerifier()
	}
	return appstore.NewVerifierWithRoots(c.AppStoreRoots, time.Now)
}

// urlFromEnv reads the absolute http or https URL the variable name holds,
// which is empty when it is unset.
func urlFromEnv(name string) (string, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("%s must be an absolute http or https URL", name)
	}
	return raw, nil
}

// rootsFromEnv reads the PEM certificates in the file the variable name
// names, which is nil when it is unset. A file holding no certificate is an
// error: it would trust nothing, and every purchase would be refused.
func rootsFromEnv(name string) (*x509.CertPool, error) {
	path := strings.TrimSpace(os.Getenv(name))
	if path == "" {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", name, err)
	}
	roots := x509.NewCertPool()
	found := false
	for block, rest := pem.Decode(data); block != nil; block, rest = pem.Decode(rest) {
		if block.Type != "CERTIFICATE" {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		roots.AddCert(cert)
		found = true
	}
	if !found {
		return nil, fmt.Errorf("%s: %w", name, errNoCertificate)
	}
	return roots, nil
}

var errNoCertificate = errors.New("the file holds no PEM certificate")
