// Package mailevent is the contract between the mail event webhooks and a mail
// provider that reports, after its relay took a mail, that the mail bounced or
// that its recipient marked it as spam: verifying one webhook request and
// reading the reports out of it. A provider is a package that implements
// [Provider]; the webhooks and the worker know nothing else about it.
package mailevent

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"unicode/utf8"

	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// ErrInvalidSignature reports a request whose signature or token does not
// verify against the endpoint's credentials.
var ErrInvalidSignature = errors.New("mail event webhook signature is invalid")

// ErrMalformedRequest reports a request that verifies but cannot be read as
// the reports it says it carries.
var ErrMalformedRequest = errors.New("mail event webhook request is malformed")

// ErrProviderUnavailable reports a provider that did not answer for what a
// request is verified with. The provider delivers the request again later, so
// the caller answers with a status it retries on.
var ErrProviderUnavailable = errors.New("mail event provider is unavailable")

// Field is one credential a provider needs.
type Field struct {
	// Name is the key the value is stored and passed under.
	Name string
	// Secret fields are stored encrypted and never shown back in full.
	Secret bool
	// Required fields must be stored before the provider's reports are
	// accepted.
	Required bool
	// MinLength is the fewest characters a value may have, or 0 for no bound.
	MinLength int
}

// TooShort reports whether value has fewer characters than f allows.
func (f Field) TooShort(value string) bool {
	return utf8.RuneCountInString(value) < f.MinLength
}

// Declaration is what a provider tells the rest of the server about itself.
type Declaration struct {
	// ID names the provider in stored settings and in the webhook route.
	ID          string
	DisplayName string
	Fields      []Field
}

// Field answers the field of d named name.
func (d Declaration) Field(name string) (Field, bool) {
	for _, field := range d.Fields {
		if field.Name == name {
			return field, true
		}
	}
	return Field{}, false
}

// Missing names the required fields of d that have no value in values.
func (d Declaration) Missing(values map[string]string) []string {
	var missing []string
	for _, field := range d.Fields {
		if field.Required && values[field.Name] == "" {
			missing = append(missing, field.Name)
		}
	}
	return missing
}

// WebhookPath answers the path the provider posts its reports to, on a
// tenant's storefront for the tenant's own relay and on the Platform Console
// for the platform's.
func (d Declaration) WebhookPath() string {
	return "/api/v1/webhook/mail-events/" + d.ID
}

// Credentials are an endpoint's credential values keyed by [Field.Name].
type Credentials map[string]string

func (Credentials) String() string {
	return "mailevent.Credentials{redacted}"
}

func (c Credentials) GoString() string {
	return c.String()
}

func (Credentials) LogValue() slog.Value {
	return slog.StringValue("redacted")
}

// Kind is what a report says became of a mail.
type Kind int

const (
	// PermanentBounce is a mail the recipient's server refused for good.
	PermanentBounce Kind = iota + 1
	// Complaint is a mail its recipient marked as spam.
	Complaint
)

func (k Kind) String() string {
	switch k {
	case PermanentBounce:
		return "permanent_bounce"
	case Complaint:
		return "complaint"
	default:
		return "unknown"
	}
}

// Event is one report about one recipient of one mail.
type Event struct {
	Kind Kind
	// Recipient is the bare address the report is about.
	Recipient string
	// MessageID is the Message-ID the mail was handed to the relay with,
	// without its angle brackets, or empty when the report names none.
	MessageID string
}

// ReferenceName is the key a provider that carries a sender's own data with a
// mail is given the mail's Message-ID under, for the reports to give back.
const ReferenceName = "publira_message_id"

// Provider is one mail provider.
type Provider interface {
	Declaration() Declaration
	// ReferenceHeaders answers the headers a mail needs beside its Message-ID
	// for the provider's reports to name that Message-ID, or none for a
	// provider whose reports carry the mail's own headers.
	ReferenceHeaders(messageID string) []internalsmtp.Header
	// ParseWebhook verifies one webhook request against the endpoint's
	// credentials and answers the permanent bounces and the complaints it
	// reports. Everything else a provider posts is left out: a temporary
	// bounce, an event of another kind, and a mail the provider kept back
	// itself because of what an earlier mail, possibly another tenant's, had
	// done. It answers [ErrInvalidSignature] for a request that does not
	// verify, [ErrMalformedRequest] for one that verifies but cannot be read,
	// and [ErrProviderUnavailable] when what verifies it cannot be fetched.
	ParseWebhook(ctx context.Context, payload []byte, headers http.Header, credentials Credentials) ([]Event, error)
}
