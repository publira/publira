package signin_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
)

const (
	webClientID = "123-web.apps.googleusercontent.com"
	iosClientID = "123-ios.apps.googleusercontent.com"
	servicesID  = "com.example.web"
	nonce       = "a-fresh-nonce"
)

func TestVerifyAcceptsATokenIssuedToOneOfTheTenantsClients(t *testing.T) {
	apple, google := signintest.NewProvider(t), signintest.NewProvider(t)
	verifier := signintest.Verifier(apple, google, signintest.NewProvider(t))
	raw := google.Sign(t, signintest.Token{
		Issuer:   signin.GoogleIssuer,
		Subject:  "google-subject",
		Audience: iosClientID,
		Email:    "reader@example.com",
		Name:     "Reader",
		Nonce:    nonce,
	})

	claims, err := verifier.Verify(context.Background(), signin.ProviderGoogle, raw, []string{webClientID, iosClientID}, nonce)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if claims.Subject != "google-subject" || claims.Audience != iosClientID || claims.Email != "reader@example.com" || !claims.EmailVerified || claims.Name != "Reader" {
		t.Fatalf("claims = %+v", claims)
	}
}

// Apple writes email_verified as a string, and an iOS app hands Apple the
// SHA-256 of its nonce rather than the nonce.
func TestVerifyReadsApplesStringClaimAndHashedNonce(t *testing.T) {
	apple, google := signintest.NewProvider(t), signintest.NewProvider(t)
	verifier := signintest.Verifier(apple, google, signintest.NewProvider(t))

	for _, tc := range []struct {
		name          string
		emailVerified string
		want          bool
	}{
		{name: "true", emailVerified: "true", want: true},
		{name: "false", emailVerified: "false", want: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := apple.Sign(t, signintest.Token{
				Issuer:        signin.AppleIssuer,
				Subject:       "apple-subject",
				Audience:      servicesID,
				Email:         "relay@privaterelay.appleid.com",
				EmailVerified: tc.emailVerified,
				Nonce:         signin.HashNonce(nonce),
			})
			claims, err := verifier.Verify(context.Background(), signin.ProviderApple, raw, []string{servicesID}, nonce)
			if err != nil {
				t.Fatalf("Verify: %v", err)
			}
			if claims.EmailVerified != tc.want {
				t.Fatalf("email_verified = %v, want %v", claims.EmailVerified, tc.want)
			}
		})
	}
}

func TestVerifyRefusesATokenThatIsNotForThisSignIn(t *testing.T) {
	apple, google := signintest.NewProvider(t), signintest.NewProvider(t)
	verifier := signintest.Verifier(apple, google, signintest.NewProvider(t))
	valid := signintest.Token{Issuer: signin.GoogleIssuer, Subject: "google-subject", Audience: webClientID, Email: "reader@example.com", Nonce: nonce}

	for _, tc := range []struct {
		name       string
		provider   string
		signer     *signintest.Provider
		change     func(*signintest.Token)
		nonce      string
		blankNonce bool
		audiences  []string
	}{
		{name: "another client's token", signer: google, change: func(tok *signintest.Token) { tok.Audience = "999-other.apps.googleusercontent.com" }},
		{name: "another issuer", signer: google, change: func(tok *signintest.Token) { tok.Issuer = "https://evil.example.com" }},
		{name: "HS256", signer: google, change: func(tok *signintest.Token) { tok.SigningMethod = "HS256" }},
		{name: "none", signer: google, change: func(tok *signintest.Token) { tok.SigningMethod = "none" }},
		{name: "expired", signer: google, change: func(tok *signintest.Token) { tok.ExpiresAt = time.Now().Add(-time.Hour) }},
		{name: "no expiry", signer: google, change: func(tok *signintest.Token) { tok.OmitExpiresAt = true }},
		{name: "issued in the future", signer: google, change: func(tok *signintest.Token) { tok.IssuedAt = time.Now().Add(time.Hour) }},
		{name: "no audiences", signer: google, change: func(*signintest.Token) {}, audiences: []string{}},
		{name: "another nonce", signer: google, change: func(*signintest.Token) {}, nonce: "another-nonce"},
		{name: "no nonce", signer: google, change: func(tok *signintest.Token) { tok.Nonce = "" }},
		{name: "blank nonce argument", signer: google, change: func(*signintest.Token) {}, blankNonce: true},
		{name: "no subject", signer: google, change: func(tok *signintest.Token) { tok.Subject = "" }},
		{name: "signed by another key", signer: apple, change: func(*signintest.Token) {}},
		{name: "a google token handed in as apple's", provider: signin.ProviderApple, signer: google, change: func(*signintest.Token) {}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := valid
			tc.change(&token)
			provider := tc.provider
			if provider == "" {
				provider = signin.ProviderGoogle
			}
			given := tc.nonce
			if given == "" && !tc.blankNonce {
				given = nonce
			}
			audiences := tc.audiences
			if audiences == nil {
				audiences = []string{webClientID}
			}
			_, err := verifier.Verify(context.Background(), provider, tc.signer.Sign(t, token), audiences, given)
			if !errors.Is(err, signin.ErrInvalidToken) {
				t.Fatalf("Verify error = %v, want ErrInvalidToken", err)
			}
		})
	}
}

func TestVerifyReportsAKeySetItCannotRead(t *testing.T) {
	google := signintest.NewProvider(t)
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	t.Cleanup(down.Close)
	verifier := signin.NewVerifier(signin.VerifierConfig{GoogleKeysURL: down.URL})
	raw := google.Sign(t, signintest.Token{Issuer: signin.GoogleIssuer, Subject: "s", Audience: webClientID, Nonce: nonce})

	_, err := verifier.Verify(context.Background(), signin.ProviderGoogle, raw, []string{webClientID}, nonce)
	if !errors.Is(err, signin.ErrKeysUnavailable) {
		t.Fatalf("Verify error = %v, want ErrKeysUnavailable", err)
	}
}

// Tokens naming a key the set does not hold refetch the set at most once a
// minute, so forged key IDs cannot turn into a stream of requests.
func TestVerifyBoundsTheRefetchesAnUnknownKeyCauses(t *testing.T) {
	google := signintest.NewProvider(t)
	var fetches atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fetches.Add(1)
		resp, err := http.Get(google.KeysURL())
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		defer resp.Body.Close() //nolint:errcheck
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.Copy(w, resp.Body)
	}))
	t.Cleanup(proxy.Close)
	verifier := signin.NewVerifier(signin.VerifierConfig{GoogleKeysURL: proxy.URL})
	token := signintest.Token{Issuer: signin.GoogleIssuer, Subject: "s", Audience: webClientID, Nonce: nonce}
	if _, err := verifier.Verify(context.Background(), signin.ProviderGoogle, google.Sign(t, token), []string{webClientID}, nonce); err != nil {
		t.Fatalf("Verify: %v", err)
	}

	token.KeyID = "unpublished-key"
	forged := google.Sign(t, token)
	for range 5 {
		if _, err := verifier.Verify(context.Background(), signin.ProviderGoogle, forged, []string{webClientID}, nonce); !errors.Is(err, signin.ErrInvalidToken) {
			t.Fatalf("Verify forged error = %v, want ErrInvalidToken", err)
		}
	}
	if got := fetches.Load(); got != 1 {
		t.Fatalf("key set fetches = %d, want 1", got)
	}
}

// testClock is a Now a test moves forward by hand.
type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// A key endpoint that keeps failing is asked once a minute however many
// tokens arrive, rather than once per token.
func TestVerifyAsksAFailingKeyEndpointOncePerInterval(t *testing.T) {
	google := signintest.NewProvider(t)
	var fetches atomic.Int32
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fetches.Add(1)
		time.Sleep(50 * time.Millisecond)
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	t.Cleanup(down.Close)
	clock := &testClock{now: time.Now()}
	verifier := signin.NewVerifier(signin.VerifierConfig{GoogleKeysURL: down.URL, Now: clock.Now})
	raw := google.Sign(t, signintest.Token{Issuer: signin.GoogleIssuer, Subject: "s", Audience: webClientID, Nonce: nonce})
	verify := func() error {
		_, err := verifier.Verify(context.Background(), signin.ProviderGoogle, raw, []string{webClientID}, nonce)
		return err
	}

	var wg sync.WaitGroup
	errs := make(chan error, 20)
	for range 20 {
		wg.Go(func() { errs <- verify() })
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if !errors.Is(err, signin.ErrKeysUnavailable) {
			t.Fatalf("Verify error = %v, want ErrKeysUnavailable", err)
		}
	}
	for range 5 {
		if err := verify(); !errors.Is(err, signin.ErrKeysUnavailable) {
			t.Fatalf("Verify error = %v, want ErrKeysUnavailable", err)
		}
	}
	if got := fetches.Load(); got != 1 {
		t.Fatalf("key set fetches within the interval = %d, want 1", got)
	}

	clock.Advance(time.Minute + time.Second)
	if err := verify(); !errors.Is(err, signin.ErrKeysUnavailable) {
		t.Fatalf("Verify error = %v, want ErrKeysUnavailable", err)
	}
	if got := fetches.Load(); got != 2 {
		t.Fatalf("key set fetches after the interval = %d, want 2", got)
	}
}

// A fetch that a token naming an unknown key started does not hold up a token
// whose key the set already holds.
func TestVerifyDoesNotHoldAKnownKeyBehindAFetch(t *testing.T) {
	google := signintest.NewProvider(t)
	var fetches atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fetches.Add(1) > 1 {
			close(started)
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
		}
		resp, err := http.Get(google.KeysURL())
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		defer resp.Body.Close() //nolint:errcheck
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.Copy(w, resp.Body)
	}))
	t.Cleanup(proxy.Close)
	var releaseOnce sync.Once
	releaseFetch := func() { releaseOnce.Do(func() { close(release) }) }
	// Registered after proxy.Close, so it runs first and lets Close return.
	t.Cleanup(releaseFetch)
	clock := &testClock{now: time.Now()}
	verifier := signin.NewVerifier(signin.VerifierConfig{GoogleKeysURL: proxy.URL, Now: clock.Now})
	token := signintest.Token{Issuer: signin.GoogleIssuer, Subject: "s", Audience: webClientID, Nonce: nonce}
	known := google.Sign(t, token)
	if _, err := verifier.Verify(context.Background(), signin.ProviderGoogle, known, []string{webClientID}, nonce); err != nil {
		t.Fatalf("Verify: %v", err)
	}

	clock.Advance(time.Minute + time.Second)
	token.KeyID = "unpublished-key"
	forged := google.Sign(t, token)
	forgedErr := make(chan error, 1)
	go func() {
		_, err := verifier.Verify(context.Background(), signin.ProviderGoogle, forged, []string{webClientID}, nonce)
		forgedErr <- err
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("the unknown key did not make the set be fetched")
	}

	knownErr := make(chan error, 1)
	go func() {
		_, err := verifier.Verify(context.Background(), signin.ProviderGoogle, known, []string{webClientID}, nonce)
		knownErr <- err
	}()
	select {
	case err := <-knownErr:
		if err != nil {
			t.Fatalf("Verify known key during the fetch: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a token with a known key waited for the fetch")
	}

	releaseFetch()
	if err := <-forgedErr; !errors.Is(err, signin.ErrInvalidToken) {
		t.Fatalf("Verify forged error = %v, want ErrInvalidToken", err)
	}
	if got := fetches.Load(); got != 2 {
		t.Fatalf("key set fetches = %d, want 2", got)
	}
}

func TestVerifyRefusesAKeySetOverTheSizeLimit(t *testing.T) {
	google := signintest.NewProvider(t)
	resp, err := http.Get(google.KeysURL())
	if err != nil {
		t.Fatalf("read the provider's key set: %v", err)
	}
	var set map[string]any
	err = json.NewDecoder(resp.Body).Decode(&set)
	_ = resp.Body.Close()
	if err != nil {
		t.Fatalf("decode the provider's key set: %v", err)
	}
	// The padding comes first in the object, so the keys are past the limit.
	padded, err := json.Marshal(struct {
		Padding string `json:"padding"`
		Keys    any    `json:"keys"`
	}{Padding: strings.Repeat("x", 1<<20), Keys: set["keys"]})
	if err != nil {
		t.Fatalf("encode the padded key set: %v", err)
	}
	large := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(padded)
	}))
	t.Cleanup(large.Close)
	verifier := signin.NewVerifier(signin.VerifierConfig{GoogleKeysURL: large.URL})
	raw := google.Sign(t, signintest.Token{Issuer: signin.GoogleIssuer, Subject: "s", Audience: webClientID, Nonce: nonce})

	_, err = verifier.Verify(context.Background(), signin.ProviderGoogle, raw, []string{webClientID}, nonce)
	if !errors.Is(err, signin.ErrKeysUnavailable) {
		t.Fatalf("Verify error = %v, want ErrKeysUnavailable", err)
	}
}

func TestVerifierConfigFromEnvReadsTheKeySetURLs(t *testing.T) {
	t.Run("unset keeps the providers' key sets", func(t *testing.T) {
		t.Setenv("PUBLIRA_SIGN_IN_APPLE_KEYS_URL", "")
		t.Setenv("PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL", "")
		t.Setenv("PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL", "")
		cfg, err := signin.VerifierConfigFromEnv()
		if err != nil {
			t.Fatalf("VerifierConfigFromEnv: %v", err)
		}
		if cfg.AppleKeysURL != "" || cfg.GoogleKeysURL != "" || cfg.MicrosoftKeysURL != "" {
			t.Fatalf("cfg = %+v", cfg)
		}
	})

	t.Run("set replaces them", func(t *testing.T) {
		t.Setenv("PUBLIRA_SIGN_IN_APPLE_KEYS_URL", "http://127.0.0.1:8400/keys")
		t.Setenv("PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL", " https://keys.example/google ")
		t.Setenv("PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL", "https://keys.example/microsoft")
		cfg, err := signin.VerifierConfigFromEnv()
		if err != nil {
			t.Fatalf("VerifierConfigFromEnv: %v", err)
		}
		if cfg.AppleKeysURL != "http://127.0.0.1:8400/keys" || cfg.GoogleKeysURL != "https://keys.example/google" || cfg.MicrosoftKeysURL != "https://keys.example/microsoft" {
			t.Fatalf("cfg = %+v", cfg)
		}
	})

	for _, value := range []string{"keys.example/google", "file:///tmp/keys.json", "http://"} {
		for _, name := range []string{"PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL", "PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL"} {
			t.Run("refuses "+value+" in "+name, func(t *testing.T) {
				t.Setenv("PUBLIRA_SIGN_IN_APPLE_KEYS_URL", "")
				t.Setenv("PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL", "")
				t.Setenv("PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL", "")
				t.Setenv(name, value)
				if _, err := signin.VerifierConfigFromEnv(); err == nil {
					t.Fatal("VerifierConfigFromEnv accepted the URL")
				}
			})
		}
	}
}
