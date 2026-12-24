// Package sendgrid is SendGrid's Event Webhook, which posts batches of events
// as one JSON array, signed with the key pair of the webhook's **Signed Event
// Webhook** setting.
//
// An event gives back the unique arguments a mail names in its X-SMTPAPI
// header, and the mail's Message-ID is sent as one of them. SendGrid's own
// `smtp-id` stands in where the arguments are missing, as they are for a
// bounce that came back to the Return-Path after the mail was accepted.
package sendgrid

import (
	"context"
	"crypto/ecdsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/publira/publira/server/internal/inboundprovider"
	"github.com/publira/publira/server/internal/mailevent"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

const (
	// ID is the provider id stored in the mail event settings.
	ID = "sendgrid"

	// FieldVerificationKey is the one credential field SendGrid declares: the
	// public key of the Signed Event Webhook, in base64 as SendGrid shows it.
	// It verifies and cannot sign, so it is not a secret.
	FieldVerificationKey = "verification_key"

	// The headers that carry a request's signature and what it covers beside
	// the body.
	HeaderSignature = "X-Twilio-Email-Event-Webhook-Signature"
	HeaderTimestamp = "X-Twilio-Email-Event-Webhook-Timestamp"
)

// Provider is SendGrid's Event Webhook.
type Provider struct{}

func New() *Provider {
	return &Provider{}
}

func (*Provider) Declaration() mailevent.Declaration {
	return mailevent.Declaration{
		ID:          ID,
		DisplayName: "SendGrid",
		Fields: []mailevent.Field{
			{Name: FieldVerificationKey, Required: true},
		},
	}
}

func (*Provider) ReferenceHeaders(messageID string) []internalsmtp.Header {
	// A map of strings always encodes.
	value, _ := json.Marshal(map[string]any{
		"unique_args": map[string]string{mailevent.ReferenceName: messageID},
	})
	return []internalsmtp.Header{{Name: "X-SMTPAPI", Value: string(value)}}
}

// event is the part of an event the provider reads. A mail's unique arguments
// are members of the event itself.
type event struct {
	Event string `json:"event"`
	// Type tells a bounce for good (`bounce`) from one the receiving server
	// may still take later (`blocked`).
	Type      string `json:"type"`
	Email     string `json:"email"`
	SMTPID    string `json:"smtp-id"`
	Reference string `json:"publira_message_id"`
}

// ParseWebhook leaves out `dropped` events: SendGrid drops a mail without
// sending it for what an earlier mail to the address did, whichever tenant's
// that was.
func (*Provider) ParseWebhook(_ context.Context, payload []byte, headers http.Header, credentials mailevent.Credentials) ([]mailevent.Event, error) {
	if !verify(payload, headers, credentials[FieldVerificationKey]) {
		return nil, mailevent.ErrInvalidSignature
	}
	var batch []event
	if err := json.Unmarshal(payload, &batch); err != nil {
		return nil, fmt.Errorf("%w: decode events: %w", mailevent.ErrMalformedRequest, err)
	}
	var reported []mailevent.Event
	for _, e := range batch {
		var kind mailevent.Kind
		switch {
		case e.Event == "bounce" && e.Type == "bounce":
			kind = mailevent.PermanentBounce
		case e.Event == "spamreport":
			kind = mailevent.Complaint
		default:
			continue
		}
		messageID := e.Reference
		if messageID == "" {
			messageID = inboundprovider.ParseMessageID(e.SMTPID)
		}
		reported = append(reported, mailevent.Event{Kind: kind, Recipient: strings.TrimSpace(e.Email), MessageID: messageID})
	}
	return reported, nil
}

// verify checks a request's signature: ECDSA over the SHA-256 of the timestamp
// followed by the raw body, in ASN.1 and base64. The timestamp is held to no
// age, because SendGrid does not say that a retry is signed anew, and a
// request replayed acts on nothing twice.
func verify(payload []byte, headers http.Header, key string) bool {
	timestamp := headers.Get(HeaderTimestamp)
	signature, err := base64.StdEncoding.DecodeString(headers.Get(HeaderSignature))
	if err != nil || len(signature) == 0 || timestamp == "" {
		return false
	}
	der, err := base64.StdEncoding.DecodeString(strings.TrimSpace(key))
	if err != nil {
		return false
	}
	parsed, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		return false
	}
	publicKey, ok := parsed.(*ecdsa.PublicKey)
	if !ok {
		return false
	}
	digest := sha256.New()
	digest.Write([]byte(timestamp))
	digest.Write(payload)
	return ecdsa.VerifyASN1(publicKey, digest.Sum(nil), signature)
}
