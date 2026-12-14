package googleplaytest

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/publira/publira/server/internal/googleplay"
)

// Issuer stands in for Google as the issuer of the OIDC tokens Cloud Pub/Sub
// pushes with: it publishes a key set of its own and signs tokens with it.
type Issuer struct {
	server *httptest.Server
	key    *rsa.PrivateKey
	kid    string
}

// NewIssuer starts a key set server, closed when t ends.
func NewIssuer(t testing.TB) *Issuer {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate signing key: %v", err)
	}
	i := &Issuer{key: key, kid: "test-key"}
	i.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": i.kid,
			"kty": "RSA",
			"alg": "RS256",
			"use": "sig",
			"n":   base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	t.Cleanup(i.server.Close)
	return i
}

// CertsURL is where this issuer publishes its key set.
func (i *Issuer) CertsURL() string {
	return i.server.URL
}

// Verifier trusts this issuer's key set and nothing else.
func (i *Issuer) Verifier() *googleplay.PushVerifier {
	return googleplay.NewPushVerifier(googleplay.PushConfig{CertsURL: i.CertsURL()})
}

// Authorization answers the Authorization header of a push to audience,
// authenticated as serviceAccountEmail, as Cloud Pub/Sub sends it.
func (i *Issuer) Authorization(t testing.TB, audience, serviceAccountEmail string) string {
	t.Helper()
	return i.AuthorizationWith(t, audience, serviceAccountEmail, jwt.SigningMethodRS256, nil)
}

// AuthorizationWith answers the Authorization header [Issuer.Authorization]
// does, with its token signed by method and its claims changed by edit first,
// for a token the verifier has to refuse. The token is signed with this
// issuer's RSA key whatever method names.
func (i *Issuer) AuthorizationWith(t testing.TB, audience, serviceAccountEmail string, method jwt.SigningMethod, edit func(jwt.MapClaims)) string {
	t.Helper()
	now := time.Now()
	claims := jwt.MapClaims{
		"iss":            "https://accounts.google.com",
		"aud":            audience,
		"sub":            "111111111111111111111",
		"email":          serviceAccountEmail,
		"email_verified": true,
		"iat":            now.Unix(),
		"exp":            now.Add(time.Hour).Unix(),
	}
	if edit != nil {
		edit(claims)
	}
	token := jwt.NewWithClaims(method, claims)
	token.Header["kid"] = i.kid
	signed, err := token.SignedString(i.key)
	if err != nil {
		t.Fatalf("sign push token: %v", err)
	}
	return "Bearer " + signed
}

// PushBody answers the body Cloud Pub/Sub pushes for a message carrying
// notification.
func PushBody(t testing.TB, notification map[string]any) []byte {
	t.Helper()
	data, err := json.Marshal(notification)
	if err != nil {
		t.Fatalf("encode notification: %v", err)
	}
	body, err := json.Marshal(map[string]any{
		"message": map[string]any{
			"data":        base64.StdEncoding.EncodeToString(data),
			"messageId":   "2070443601311540",
			"publishTime": time.Now().UTC().Format(time.RFC3339Nano),
		},
		"subscription": "projects/reader-app/subscriptions/play-notifications",
	})
	if err != nil {
		t.Fatalf("encode push: %v", err)
	}
	return body
}
