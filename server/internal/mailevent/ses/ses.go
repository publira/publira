// Package ses is Amazon SES: SES publishes a notification of each bounce and
// complaint to an SNS topic, and the topic delivers it to the webhook through
// an HTTPS subscription. Both ways SES publishes one are read: the feedback
// notifications of an identity, and the events of a configuration set.
//
// SES replaces a mail's Message-ID with its own, and gives back the one the
// mail was handed over with only among the original headers, `mail.headers`.
// An identity's feedback notifications carry them once **Include original
// email headers** is on for the topic; a notification without them names no
// mail, and nothing is done about it.
//
// The SNS signature proves only that AWS SNS sent the request, and any AWS
// account can subscribe a topic of its own to the webhook. A request is
// therefore accepted only when it also carries the endpoint's webhook token as
// the password of the subscription URL's basic auth
// (`https://events:<token>@<host>/api/v1/webhook/mail-events/ses`), and names
// the topic the endpoint stored.
package ses

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/awssns"
	"github.com/publira/publira/server/internal/inboundprovider"
	"github.com/publira/publira/server/internal/mailevent"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

const (
	// ID is the provider id stored in the mail event settings.
	ID = "ses"

	// FieldWebhookToken is the password of the basic auth in the URL the
	// topic's subscription delivers to, and FieldTopicARN the ARN of the topic
	// SES publishes to.
	FieldWebhookToken = "webhook_token"
	FieldTopicARN     = "topic_arn"
)

// mailboxBounces are the subtypes of a permanent bounce that speak of the
// mailbox: its server refused the mail, or SES knows from recent hard bounces
// that it would. The others are mails SES kept back, because of a suppression
// list that a complaint about another mail also puts an address on, a
// validation score, or an unsubscription, and cost the sender no reputation.
var mailboxBounces = map[string]bool{
	"General":    true,
	"NoEmail":    true,
	"Suppressed": true,
}

// notComplaints are the feedback report types that are not a recipient marking
// the mail as spam.
var notComplaints = map[string]bool{
	"auth-failure": true,
	"not-spam":     true,
	"virus":        true,
}

// Provider is Amazon SES.
type Provider struct {
	httpClient *http.Client
	sns        *awssns.Receiver
}

type Option func(*Provider)

// WithHTTPClient has the provider make its requests to SNS with client.
func WithHTTPClient(client *http.Client) Option {
	return func(p *Provider) {
		p.httpClient = client
	}
}

func New(options ...Option) *Provider {
	p := &Provider{httpClient: &http.Client{Timeout: 10 * time.Second}}
	for _, option := range options {
		option(p)
	}
	p.sns = awssns.New(p.httpClient)
	return p
}

func (*Provider) Declaration() mailevent.Declaration {
	return mailevent.Declaration{
		ID:          ID,
		DisplayName: "Amazon SES",
		Fields: []mailevent.Field{
			{Name: FieldWebhookToken, Secret: true, Required: true, MinLength: inboundprovider.MinWebhookTokenLength},
			{Name: FieldTopicARN, Required: true},
		},
	}
}

// ReferenceHeaders answers none: a notification carries the original headers.
func (*Provider) ReferenceHeaders(string) []internalsmtp.Header {
	return nil
}

type recipient struct {
	EmailAddress string `json:"emailAddress"`
}

// notification is the part of an SES notification the provider reads. A
// feedback notification names its kind in notificationType, and an event of a
// configuration set in eventType.
type notification struct {
	NotificationType string `json:"notificationType"`
	EventType        string `json:"eventType"`
	Mail             struct {
		Headers []struct {
			Name  string `json:"name"`
			Value string `json:"value"`
		} `json:"headers"`
	} `json:"mail"`
	Bounce struct {
		Type       string      `json:"bounceType"`
		SubType    string      `json:"bounceSubType"`
		Recipients []recipient `json:"bouncedRecipients"`
	} `json:"bounce"`
	Complaint struct {
		// SubType is set for a mail SES kept back because the address was
		// already on a suppression list.
		SubType      string      `json:"complaintSubType"`
		FeedbackType string      `json:"complaintFeedbackType"`
		Recipients   []recipient `json:"complainedRecipients"`
	} `json:"complaint"`
}

func (n notification) messageID() string {
	for _, header := range n.Mail.Headers {
		if strings.EqualFold(header.Name, "Message-ID") {
			return inboundprovider.ParseMessageID(header.Value)
		}
	}
	return ""
}

func (p *Provider) ParseWebhook(ctx context.Context, payload []byte, headers http.Header, credentials mailevent.Credentials) ([]mailevent.Event, error) {
	// The token is checked before anything else, so a request that is not the
	// endpoint's never has the provider fetch a certificate.
	if !inboundprovider.BasicAuthorized(headers.Get("Authorization"), credentials[FieldWebhookToken]) {
		return nil, mailevent.ErrInvalidSignature
	}
	message, err := p.sns.Receive(ctx, payload, strings.TrimSpace(credentials[FieldTopicARN]))
	switch {
	case errors.Is(err, awssns.ErrInvalidSignature):
		return nil, mailevent.ErrInvalidSignature
	case errors.Is(err, awssns.ErrMalformedMessage):
		return nil, fmt.Errorf("%w: %w", mailevent.ErrMalformedRequest, err)
	case errors.Is(err, awssns.ErrUnavailable):
		return nil, fmt.Errorf("%w: %w", mailevent.ErrProviderUnavailable, err)
	case err != nil:
		return nil, err
	case message.Type != awssns.TypeNotification:
		return nil, nil
	}

	var n notification
	if err := json.Unmarshal([]byte(message.Message), &n); err != nil {
		// SES publishes one line of text, not JSON, to a topic a
		// configuration set is given.
		if !strings.HasPrefix(strings.TrimSpace(message.Message), "{") {
			return nil, nil
		}
		return nil, fmt.Errorf("%w: decode SES notification: %w", mailevent.ErrMalformedRequest, err)
	}
	kind := n.NotificationType
	if kind == "" {
		kind = n.EventType
	}
	switch {
	case kind == "Bounce" && n.Bounce.Type == "Permanent" && mailboxBounces[n.Bounce.SubType]:
		return events(mailevent.PermanentBounce, n.messageID(), n.Bounce.Recipients), nil
	case kind == "Complaint" && n.Complaint.SubType == "" && !notComplaints[n.Complaint.FeedbackType]:
		return events(mailevent.Complaint, n.messageID(), n.Complaint.Recipients), nil
	default:
		return nil, nil
	}
}

func events(kind mailevent.Kind, messageID string, recipients []recipient) []mailevent.Event {
	reported := make([]mailevent.Event, 0, len(recipients))
	for _, r := range recipients {
		address, ok := inboundprovider.ParseAddress(r.EmailAddress)
		if !ok {
			continue
		}
		reported = append(reported, mailevent.Event{Kind: kind, Recipient: address, MessageID: messageID})
	}
	return reported
}
