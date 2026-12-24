// Package signintest stands in for the sign-in providers in tests: a provider
// that publishes a key set and signs ID tokens with it, and a recorder of the
// calls the worker makes to Apple's token endpoints.
package signintest

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"maps"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/publira/publira/server/internal/signin"
)

// KeyID is the kid of the key a [Provider] signs with.
const KeyID = "signintest-key"

// Provider publishes a key set at KeysURL and signs ID tokens with its key.
type Provider struct {
	server *httptest.Server
	key    *rsa.PrivateKey
}

func NewProvider(t testing.TB) *Provider {
	t.Helper()
	return NewProviderWithKeyIssuer(t, "")
}

// NewProviderWithKeyIssuer is a [NewProvider] whose key set names keyIssuer as
// the issuer of its key, as Microsoft's does.
func NewProviderWithKeyIssuer(t testing.TB, keyIssuer string) *Provider {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate the provider key: %v", err)
	}
	p := &Provider{key: key}
	p.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		jwk := map[string]string{
			"kty": "RSA",
			"kid": KeyID,
			"alg": "RS256",
			"use": "sig",
			"n":   base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}
		if keyIssuer != "" {
			jwk["issuer"] = keyIssuer
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{jwk}})
	}))
	t.Cleanup(p.server.Close)
	return p
}

func (p *Provider) KeysURL() string {
	return p.server.URL
}

// Token is what an ID token says. A zero ExpiresAt is an hour from now, and a
// nil EmailVerified is true.
type Token struct {
	Issuer        string
	Subject       string
	Audience      string
	Email         string
	EmailVerified any
	Name          string
	Nonce         string
	ExpiresAt     time.Time
	IssuedAt      time.Time
	// SigningMethod replaces RS256, for tokens the verifier must refuse by algorithm.
	SigningMethod string
	// OmitExpiresAt leaves exp out of the token.
	OmitExpiresAt bool
	// KeyID replaces the kid the token names, for a token naming a key the
	// provider does not publish.
	KeyID string
	// Claims are written beside the ones above, for those one provider alone
	// issues.
	Claims map[string]any
}

// Sign issues token, signed with the provider's key.
func (p *Provider) Sign(t testing.TB, token Token) string {
	t.Helper()
	now := time.Now()
	expiresAt := token.ExpiresAt
	if expiresAt.IsZero() {
		expiresAt = now.Add(time.Hour)
	}
	issuedAt := token.IssuedAt
	if issuedAt.IsZero() {
		issuedAt = now
	}
	var emailVerified any = true
	if token.EmailVerified != nil {
		emailVerified = token.EmailVerified
	}
	claims := jwt.MapClaims{
		"iss":            token.Issuer,
		"sub":            token.Subject,
		"aud":            token.Audience,
		"iat":            issuedAt.Unix(),
		"email_verified": emailVerified,
	}
	if !token.OmitExpiresAt {
		claims["exp"] = expiresAt.Unix()
	}
	for name, value := range map[string]string{"email": token.Email, "name": token.Name, "nonce": token.Nonce} {
		if value != "" {
			claims[name] = value
		}
	}
	maps.Copy(claims, token.Claims)
	var signingMethod jwt.SigningMethod = jwt.SigningMethodRS256
	if token.SigningMethod != "" {
		signingMethod = jwt.GetSigningMethod(token.SigningMethod)
		if signingMethod == nil {
			t.Fatalf("unknown signing method %q", token.SigningMethod)
		}
	}
	signed := jwt.NewWithClaims(signingMethod, claims)
	signed.Header["kid"] = KeyID
	if token.KeyID != "" {
		signed.Header["kid"] = token.KeyID
	}
	var signingKey any = p.key
	switch signingMethod.Alg() {
	case jwt.SigningMethodHS256.Alg():
		signingKey = []byte("signintest-secret")
	case jwt.SigningMethodNone.Alg():
		signingKey = jwt.UnsafeAllowNoneSignatureType
	}
	raw, err := signed.SignedString(signingKey)
	if err != nil {
		t.Fatalf("sign the ID token: %v", err)
	}
	return raw
}

// PrivateKeyPEM is a Sign in with Apple key in the form the Apple Developer
// account issues it: a P-256 key in a PKCS #8 PEM block.
func PrivateKeyPEM(t testing.TB) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate the apple key: %v", err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatalf("marshal the apple key: %v", err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// Verifier checks tokens against the key sets of the three providers.
func Verifier(apple, google, microsoft *Provider) *signin.Verifier {
	return signin.NewVerifier(signin.VerifierConfig{
		AppleKeysURL:     apple.KeysURL(),
		GoogleKeysURL:    google.KeysURL(),
		MicrosoftKeysURL: microsoft.KeysURL(),
	})
}

// MicrosoftToken is what Microsoft says of the account objectID in the
// directory tenantID to the app registration clientID. Its sub is one the
// registration alone is given, and it vouches for the address where
// domainOwnerVerified is set.
func MicrosoftToken(clientID, tenantID, objectID, email string, domainOwnerVerified bool, nonce string) Token {
	claims := map[string]any{"tid": tenantID, "oid": objectID, "ver": "2.0"}
	if domainOwnerVerified {
		claims["xms_edov"] = true
	}
	return Token{
		Issuer:   "https://login.microsoftonline.com/" + tenantID + "/v2.0",
		Subject:  "sub-of-" + objectID + "-for-" + clientID,
		Audience: clientID,
		Email:    email,
		Name:     "Microsoft Reader",
		Nonce:    nonce,
		Claims:   claims,
	}
}

// Exchange is one code the worker traded.
type Exchange struct {
	Credentials signin.AppleCredentials
	ClientID    string
	Code        string
	RedirectURI string
}

// Revocation is one refresh token the worker revoked.
type Revocation struct {
	Credentials  signin.AppleCredentials
	ClientID     string
	RefreshToken string
}

// AppleTokens records the calls the worker makes to Apple's token endpoints.
// Every exchange grants RefreshToken, or fails with ExchangeErr.
type AppleTokens struct {
	RefreshToken string
	ExchangeErr  error
	RevokeErr    error

	mu          sync.Mutex
	exchanges   []Exchange
	revocations []Revocation
}

func (a *AppleTokens) ExchangeCode(_ context.Context, creds signin.AppleCredentials, clientID, code, redirectURI string) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.exchanges = append(a.exchanges, Exchange{Credentials: creds, ClientID: clientID, Code: code, RedirectURI: redirectURI})
	if a.ExchangeErr != nil {
		return "", a.ExchangeErr
	}
	return a.RefreshToken, nil
}

func (a *AppleTokens) RevokeRefreshToken(_ context.Context, creds signin.AppleCredentials, clientID, refreshToken string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.revocations = append(a.revocations, Revocation{Credentials: creds, ClientID: clientID, RefreshToken: refreshToken})
	return a.RevokeErr
}

func (a *AppleTokens) Exchanges() []Exchange {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]Exchange(nil), a.exchanges...)
}

func (a *AppleTokens) Revocations() []Revocation {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]Revocation(nil), a.revocations...)
}
