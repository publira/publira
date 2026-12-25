// Package mailgun is Mailgun's event webhooks, `permanent_fail` and
// `complained`, each of which posts one event as JSON, signed with the
// account's HTTP webhook signing key.
//
// An event gives back the variables a mail names in its X-Mailgun-Variables
// header, and the mail's Message-ID is sent as one of them. The Message-ID
// among the event's headers stands in where the variables are missing.
package mailgun

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/inboundprovider"
	"github.com/publira/publira/server/internal/mailevent"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

const (
	// ID is the provider id stored in the mail event settings.
	ID = "mailgun"

	// FieldWebhookSigningKey is the one credential field Mailgun declares: the
	// account's HTTP webhook signing key. An event of a domain on a subaccount
	// is signed with the subaccount's key and again, in `parent-signature`,
	// with the primary account's, so either key verifies it.
	FieldWebhookSigningKey = "webhook_signing_key"

	// signatureMaxAge is how long ago a request's timestamp may be, and
	// signatureMaxSkew how far ahead, as for the posts of a Mailgun Route:
	// Mailgun retries for 8 hours and does not say that a retry is signed
	// anew.
	signatureMaxAge  = 8 * time.Hour
	signatureMaxSkew = 5 * time.Minute
)

// Provider is Mailgun's event webhooks.
type Provider struct {
	now func() time.Time
}

type Option func(*Provider)

// WithClock has the provider check a request's timestamp against now.
func WithClock(now func() time.Time) Option {
	return func(p *Provider) {
		p.now = now
	}
}

func New(options ...Option) *Provider {
	p := &Provider{now: time.Now}
	for _, option := range options {
		option(p)
	}
	return p
}

func (*Provider) Declaration() mailevent.Declaration {
	return mailevent.Declaration{
		ID:          ID,
		DisplayName: "Mailgun",
		Fields: []mailevent.Field{
			{Name: FieldWebhookSigningKey, Secret: true, Required: true},
		},
	}
}

func (*Provider) ReferenceHeaders(messageID string) []internalsmtp.Header {
	// A map of strings always encodes.
	value, _ := json.Marshal(map[string]string{mailevent.ReferenceName: messageID})
	return []internalsmtp.Header{{Name: "X-Mailgun-Variables", Value: string(value)}}
}

type signature struct {
	Timestamp string `json:"timestamp"`
	Token     string `json:"token"`
	Signature string `json:"signature"`
	Parent    string `json:"parent-signature"`
}

// post is the part of a webhook's JSON document the provider reads.
type post struct {
	Signature signature `json:"signature"`
	EventData struct {
		Event     string `json:"event"`
		Severity  string `json:"severity"`
		Reason    string `json:"reason"`
		Recipient string `json:"recipient"`
		Message   struct {
			Headers struct {
				MessageID string `json:"message-id"`
			} `json:"headers"`
		} `json:"message"`
		// UserVariables is an object, or an empty array for a mail that has
		// none.
		UserVariables json.RawMessage `json:"user-variables"`
	} `json:"event-data"`
}

func (p post) messageID() string {
	var variables map[string]any
	if err := json.Unmarshal(p.EventData.UserVariables, &variables); err == nil {
		if reference, ok := variables[mailevent.ReferenceName].(string); ok && reference != "" {
			return reference
		}
	}
	return inboundprovider.ParseMessageID(p.EventData.Message.Headers.MessageID)
}

// ParseWebhook counts a failure as a bounce only when its reason is `bounce`,
// the recipient's server refusing the mail. A permanent failure of another
// reason is Mailgun giving up, or keeping the mail back for what an earlier
// one did, whichever tenant's that was.
func (p *Provider) ParseWebhook(_ context.Context, payload []byte, _ http.Header, credentials mailevent.Credentials) ([]mailevent.Event, error) {
	key := credentials[FieldWebhookSigningKey]
	// The signature is inside the document, so the document is read first; one
	// that cannot be read carries no signature that verifies.
	var doc post
	if err := json.Unmarshal(payload, &doc); err != nil {
		return nil, fmt.Errorf("%w: decode the post: %w", mailevent.ErrInvalidSignature, err)
	}
	if key == "" || !verify(doc.Signature, key, p.now()) {
		return nil, mailevent.ErrInvalidSignature
	}
	var kind mailevent.Kind
	switch data := doc.EventData; {
	case data.Event == "failed" && data.Severity == "permanent" && data.Reason == "bounce":
		kind = mailevent.PermanentBounce
	case data.Event == "complained":
		kind = mailevent.Complaint
	default:
		return nil, nil
	}
	return []mailevent.Event{{
		Kind:      kind,
		Recipient: strings.TrimSpace(doc.EventData.Recipient),
		MessageID: doc.messageID(),
	}}, nil
}

// verify checks an event's signatures: one of them has to be the hex
// HMAC-SHA256 of the timestamp followed by the token. They do not cover the
// event, so whoever has seen one request could sign another with it for as long
// as the timestamp is accepted; what such a request can do is bounded by the
// Message-ID it has to name.
func verify(s signature, key string, now time.Time) bool {
	seconds, err := strconv.ParseInt(s.Timestamp, 10, 64)
	if err != nil || s.Token == "" {
		return false
	}
	if age := now.Sub(time.Unix(seconds, 0)); age > signatureMaxAge || age < -signatureMaxSkew {
		return false
	}
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(s.Timestamp + s.Token))
	want := mac.Sum(nil)
	for _, candidate := range []string{s.Signature, s.Parent} {
		decoded, err := hex.DecodeString(candidate)
		if err == nil && len(decoded) > 0 && hmac.Equal(decoded, want) {
			return true
		}
	}
	return false
}
