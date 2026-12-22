package push

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/golang-jwt/jwt/v5"

	"github.com/publira/publira/server/internal/publicaddr"
)

func TestNewWebPushClientValidatesVAPIDKeyPair(t *testing.T) {
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	if _, err := NewWebPushClient(WebPushConfig{
		VAPIDPublicKey: publicKey, VAPIDPrivateKey: privateKey, Subscriber: "mailto:push@example.test",
	}); err != nil {
		t.Fatalf("NewWebPushClient: %v", err)
	}
	if _, err := NewWebPushClient(WebPushConfig{
		VAPIDPublicKey: publicKey, VAPIDPrivateKey: "not-a-key", Subscriber: "mailto:push@example.test",
	}); err == nil {
		t.Fatal("NewWebPushClient error = nil, want invalid key rejection")
	}
}

// The sub claim is the contact a push service reaches the operator at, so it
// has to be the subject as saved, in either form RFC 8292 allows.
func TestWebPushClientSignsTheSubjectAsConfigured(t *testing.T) {
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	browserKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	subscription := WebPushSubscription{
		P256dh: base64.RawURLEncoding.EncodeToString(browserKey.PublicKey().Bytes()),
		Auth:   base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
	}

	for _, subject := range []string{"mailto:push@example.test", "https://example.test/contact"} {
		t.Run(subject, func(t *testing.T) {
			authorization := make(chan string, 1)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				authorization <- r.Header.Get("Authorization")
				w.WriteHeader(http.StatusCreated)
			}))
			defer server.Close()

			client, err := NewWebPushClient(WebPushConfig{VAPIDPublicKey: publicKey, VAPIDPrivateKey: privateKey, Subscriber: subject, HTTPClient: server.Client()})
			if err != nil {
				t.Fatalf("NewWebPushClient: %v", err)
			}
			subscription.Endpoint = server.URL
			if err := client.Send(context.Background(), subscription, WebPushMessage{Title: "New episode"}); err != nil {
				t.Fatalf("Send: %v", err)
			}

			token, _, _ := strings.Cut(strings.TrimPrefix(<-authorization, "vapid t="), ", k=")
			claims := jwt.MapClaims{}
			if _, _, err := jwt.NewParser().ParseUnverified(token, claims); err != nil {
				t.Fatalf("parse the VAPID token: %v", err)
			}
			if sub, err := claims.GetSubject(); err != nil || sub != subject {
				t.Fatalf("sub = %q, %v; want %q", sub, err, subject)
			}
		})
	}
}

// A gone endpoint has its device row deleted, so only the answers that say the
// subscription itself is over may report one: a payload refused, a rate limit,
// or a failing push service leaves the subscription in place.
func TestWebPushClientMapsTheAnswerOfThePushService(t *testing.T) {
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	browserKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}

	for _, tt := range []struct {
		status int
		gone   bool
		// failure is what the error of an answer that is neither a delivery
		// nor a gone endpoint reads.
		failure string
	}{
		{status: http.StatusCreated},
		{status: http.StatusNotFound, gone: true},
		{status: http.StatusGone, gone: true},
		{status: http.StatusRequestEntityTooLarge, failure: "push: Web Push returned HTTP 413"},
		{status: http.StatusTooManyRequests, failure: "push: Web Push returned HTTP 429"},
		{status: http.StatusInternalServerError, failure: "push: Web Push returned HTTP 500"},
	} {
		t.Run(strconv.Itoa(tt.status), func(t *testing.T) {
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
			}))
			defer server.Close()

			client, err := NewWebPushClient(WebPushConfig{VAPIDPublicKey: publicKey, VAPIDPrivateKey: privateKey, Subscriber: "mailto:push@example.test", HTTPClient: server.Client()})
			if err != nil {
				t.Fatalf("NewWebPushClient: %v", err)
			}
			err = client.Send(context.Background(), WebPushSubscription{
				Endpoint: server.URL,
				P256dh:   base64.RawURLEncoding.EncodeToString(browserKey.PublicKey().Bytes()),
				Auth:     base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
			}, WebPushMessage{Title: "New episode"})
			if errors.Is(err, ErrEndpointGone) != tt.gone {
				t.Fatalf("Send = %v, want a gone endpoint: %t", err, tt.gone)
			}
			if tt.gone {
				return
			}
			got := ""
			if err != nil {
				got = err.Error()
			}
			if got != tt.failure {
				t.Fatalf("Send = %q, want %q", got, tt.failure)
			}
		})
	}
}

func TestValidateWebPushEndpoint(t *testing.T) {
	tests := []struct {
		name     string
		endpoint string
		valid    bool
	}{
		{name: "HTTPS endpoint", endpoint: "https://push.example.test/subscription", valid: true},
		{name: "HTTP endpoint", endpoint: "http://push.example.test/subscription"},
		{name: "relative endpoint", endpoint: "/subscription"},
		{name: "credentials", endpoint: "https://reader:secret@push.example.test/subscription"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := ValidateWebPushEndpoint(tt.endpoint)
			if (err == nil) != tt.valid {
				t.Fatalf("ValidateWebPushEndpoint(%q) error = %v, valid = %t", tt.endpoint, err, tt.valid)
			}
		})
	}
}

// A subscription is the browser's to name, so a client built without an
// HTTPClient must not let one point the worker at a host on this machine.
func TestWebPushClientRefusesARestrictedEndpoint(t *testing.T) {
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	browserKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	reached := make(chan struct{}, 1)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached <- struct{}{}
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	client, err := NewWebPushClient(WebPushConfig{VAPIDPublicKey: publicKey, VAPIDPrivateKey: privateKey, Subscriber: "mailto:push@example.test"})
	if err != nil {
		t.Fatalf("NewWebPushClient: %v", err)
	}
	err = client.Send(context.Background(), WebPushSubscription{
		Endpoint: server.URL,
		P256dh:   base64.RawURLEncoding.EncodeToString(browserKey.PublicKey().Bytes()),
		Auth:     base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
	}, WebPushMessage{Title: "New episode"})
	if !errors.Is(err, publicaddr.ErrRestricted) {
		t.Fatalf("Send to %s = %v, want %v", server.URL, err, publicaddr.ErrRestricted)
	}
	select {
	case <-reached:
		t.Fatal("the endpoint received the delivery")
	default:
	}
}

// An endpoint is refused by the ranges every other destination a tenant or a
// reader chooses is refused by, so a host given as one of the addresses that
// carry an IPv4 address, or as a block no push service sits in, is never
// dialled. The hosts are literals so that refusing them reaches no resolver
// and no network.
func TestWebPushClientRefusesSpecialPurposeAddresses(t *testing.T) {
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	browserKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	client, err := NewWebPushClient(WebPushConfig{VAPIDPublicKey: publicKey, VAPIDPrivateKey: privateKey, Subscriber: "mailto:push@example.test"})
	if err != nil {
		t.Fatalf("NewWebPushClient: %v", err)
	}
	for _, host := range []string{
		"[64:ff9b::a00:1]",
		"[64:ff9b:1::a00:1]",
		"[2002:a00:1::1]",
		"[::ffff:10.0.0.1]",
		"[fe80::1]",
		"0.1.2.3",
		"192.0.0.1",
		"198.18.0.1",
		"240.0.0.1",
		"224.0.0.1",
	} {
		t.Run(host, func(t *testing.T) {
			err := client.Send(context.Background(), WebPushSubscription{
				Endpoint: "https://" + host + "/subscription",
				P256dh:   base64.RawURLEncoding.EncodeToString(browserKey.PublicKey().Bytes()),
				Auth:     base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
			}, WebPushMessage{Title: "New episode"})
			if !errors.Is(err, publicaddr.ErrRestricted) {
				t.Fatalf("Send to %s = %v, want %v", host, err, publicaddr.ErrRestricted)
			}
		})
	}
}

func TestWebPushTransportDoesNotFollowRedirects(t *testing.T) {
	client := newWebPushHTTPClient()
	if err := client.CheckRedirect(nil, nil); err != http.ErrUseLastResponse {
		t.Fatalf("CheckRedirect error = %v, want %v", err, http.ErrUseLastResponse)
	}
}
