package push

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"github.com/publira/publira/server/internal/publicaddr"
)

// ErrEndpointGone reports that a Web Push service has permanently removed a
// subscription endpoint.
var ErrEndpointGone = errors.New("push: subscription endpoint is no longer valid")

type WebPushConfig struct {
	VAPIDPublicKey  string
	VAPIDPrivateKey string
	Subscriber      string
	// HTTPClient carries the send, which is how the tests reach a local push
	// endpoint. Nil builds one that dials only public addresses.
	HTTPClient *http.Client
}

type WebPushSubscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

type WebPushMessage struct {
	Title string            `json:"title"`
	Body  string            `json:"body"`
	Data  map[string]string `json:"data,omitempty"`
}

type WebPushClient struct {
	options webpush.Options
}

func NewWebPushClient(cfg WebPushConfig) (*WebPushClient, error) {
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = newWebPushHTTPClient()
	}
	options := webpush.Options{
		// webpush-go prefixes every subscriber but an https: URL with mailto:,
		// so a mailto: subject goes in as its bare address.
		Subscriber:      strings.TrimPrefix(strings.TrimSpace(cfg.Subscriber), "mailto:"),
		VAPIDPublicKey:  strings.TrimSpace(cfg.VAPIDPublicKey),
		VAPIDPrivateKey: strings.TrimSpace(cfg.VAPIDPrivateKey),
		TTL:             60,
		HTTPClient:      httpClient,
	}
	if err := ValidateWebPushConfig(cfg); err != nil {
		return nil, err
	}
	return &WebPushClient{options: options}, nil
}

// ValidateWebPushConfig ensures that a process will not advertise Web Push
// when its VAPID credentials cannot sign deliveries.
func ValidateWebPushConfig(cfg WebPushConfig) error {
	if strings.TrimSpace(cfg.Subscriber) == "" || strings.TrimSpace(cfg.VAPIDPublicKey) == "" || strings.TrimSpace(cfg.VAPIDPrivateKey) == "" {
		return errors.New("push: Web Push VAPID configuration is incomplete")
	}
	return validateVAPIDKeyPair(strings.TrimSpace(cfg.VAPIDPublicKey), strings.TrimSpace(cfg.VAPIDPrivateKey))
}

// ValidateWebPushEndpoint accepts only absolute HTTPS subscription URLs. The
// sender also resolves and filters the host on every dial, because DNS can
// change after registration.
func ValidateWebPushEndpoint(raw string) (string, error) {
	endpoint := strings.TrimSpace(raw)
	parsed, err := url.ParseRequestURI(endpoint)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return "", errors.New("push: Web Push endpoint must be an absolute HTTPS URL")
	}
	return endpoint, nil
}

// webPushTimeout bounds a whole delivery, from resolving the endpoint's host
// to reading the push service's answer.
const webPushTimeout = 15 * time.Second

// newWebPushHTTPClient follows no redirect, which would take a delivery
// somewhere the subscription did not name, and dials through
// [publicaddr.Dial] with nothing allowed: the endpoint is the browser's
// choice, and every push service a browser names is public.
func newWebPushHTTPClient() *http.Client {
	dialer := &net.Dialer{Timeout: webPushTimeout}
	return &http.Client{
		Timeout: webPushTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
		Transport: &http.Transport{
			Proxy: nil,
			DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
				return publicaddr.Dial(ctx, dialer, network, address, nil)
			},
		},
	}
}

func validateVAPIDKeyPair(publicKey, privateKey string) error {
	public, err := base64.RawURLEncoding.DecodeString(publicKey)
	if err != nil {
		return fmt.Errorf("push: decode VAPID public key: %w", err)
	}
	private, err := base64.RawURLEncoding.DecodeString(privateKey)
	if err != nil {
		return fmt.Errorf("push: decode VAPID private key: %w", err)
	}
	curve := ecdh.P256()
	parsedPublic, err := curve.NewPublicKey(public)
	if err != nil {
		return fmt.Errorf("push: VAPID public key is not a P-256 point: %w", err)
	}
	parsedPrivate, err := curve.NewPrivateKey(private)
	if err != nil {
		return fmt.Errorf("push: VAPID private key is not a P-256 scalar: %w", err)
	}
	if !bytes.Equal(parsedPublic.Bytes(), parsedPrivate.PublicKey().Bytes()) {
		return errors.New("push: VAPID public and private keys do not match")
	}
	return nil
}

func (c *WebPushClient) Send(ctx context.Context, subscription WebPushSubscription, message WebPushMessage) error {
	endpoint, err := ValidateWebPushEndpoint(subscription.Endpoint)
	if err != nil {
		return err
	}
	payload, err := json.Marshal(message)
	if err != nil {
		return fmt.Errorf("push: encode Web Push message: %w", err)
	}
	response, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: endpoint,
		Keys: webpush.Keys{
			P256dh: strings.TrimSpace(subscription.P256dh),
			Auth:   strings.TrimSpace(subscription.Auth),
		},
	}, &c.options)
	if err != nil {
		return fmt.Errorf("push: send Web Push: %w", err)
	}
	defer response.Body.Close() //nolint:errcheck
	// RFC 8030 section 7.3 requires 404 for an expired subscription, and push
	// services answer 410 for one as well.
	if response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusGone {
		return ErrEndpointGone
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("push: Web Push returned HTTP %d", response.StatusCode)
	}
	return nil
}
