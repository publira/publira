package ses_test

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/inboundprovider/ses/sestest"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/maileventtest"
	"github.com/publira/publira/server/internal/mailevent/ses"
)

const (
	recipient = "reader@example.net"
	messageID = "reference-1@shop.example.com"
)

func post(t *testing.T, sns *sestest.Fixture, notification string) ([]mailevent.Event, error) {
	t.Helper()
	credentials := maileventtest.Fixtures(t)[ses.ID].Credentials()
	body, headers := sns.Post(t, credentials[ses.FieldWebhookToken], sns.Notification(t, credentials[ses.FieldTopicARN], []byte(notification)))
	return ses.New(ses.WithHTTPClient(sns.HTTPClient())).ParseWebhook(t.Context(), body, headers, credentials)
}

func TestParseWebhookReadsWhatSESAttempted(t *testing.T) {
	sns := sestest.NewFixture(t, sestest.ActionSNS)
	values := map[string]string{"recipient": recipient, "message_id": messageID}
	bounce := maileventtest.Payload(t, ses.ID, maileventtest.Bounce, values)
	complaint := maileventtest.Payload(t, ses.ID, maileventtest.Complaint, values)
	bounced := []mailevent.Event{{Kind: mailevent.PermanentBounce, Recipient: recipient, MessageID: messageID}}
	edit := func(payload, from, to string) string {
		t.Helper()
		edited := strings.Replace(payload, from, to, 1)
		if edited == payload {
			t.Fatalf("payload does not hold %q", from)
		}
		return edited
	}

	for name, tc := range map[string]struct {
		payload string
		want    []mailevent.Event
	}{
		"a mailbox that does not exist":                     {edit(bounce, `"General"`, `"NoEmail"`), bounced},
		"a mailbox SES knows from recent hard bounces":      {edit(bounce, `"General"`, `"Suppressed"`), bounced},
		"an address on the account's suppression list":      {edit(bounce, `"General"`, `"OnAccountSuppressionList"`), nil},
		"an address on a tenant's suppression list":         {edit(bounce, `"General"`, `"OnTenantSuppressionList"`), nil},
		"an address SES judged invalid":                     {edit(bounce, `"General"`, `"EmailValidationSuppressed"`), nil},
		"a bounce SES could not tell the kind of":           {edit(bounce, `"Permanent"`, `"Undetermined"`), nil},
		"a complaint that is the suppression list speaking": {edit(complaint, `"complaintSubType": null`, `"complaintSubType": "OnAccountSuppressionList"`), nil},
		"a reader who said the mail is not spam":            {edit(complaint, `"abuse"`, `"not-spam"`), nil},
		"a delivery":                                        {`{"notificationType":"Delivery","mail":{},"delivery":{}}`, nil},
		"the text SES tests a topic with":                   {"Successfully validated SNS topic for Amazon SES event publishing.", nil},
		// SES's own id, in commonHeaders, is not one a mail was recorded under.
		"a notification without the original headers": {
			edit(bounce, `"name": "Message-ID"`, `"name": "X-Other"`),
			[]mailevent.Event{{Kind: mailevent.PermanentBounce, Recipient: recipient}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			events, err := post(t, sns, tc.payload)
			if err != nil || !slices.Equal(events, tc.want) {
				t.Fatalf("ParseWebhook = %+v, %v, want %+v", events, err, tc.want)
			}
		})
	}

	if _, err := post(t, sns, `{"notificationType":`); !errors.Is(err, mailevent.ErrMalformedRequest) {
		t.Fatalf("a notification that is cut short = %v, want ErrMalformedRequest", err)
	}
}

func TestParseWebhookConfirmsTheTopicsSubscription(t *testing.T) {
	sns := sestest.NewFixture(t, sestest.ActionSNS)
	credentials := maileventtest.Fixtures(t)[ses.ID].Credentials()
	provider := ses.New(ses.WithHTTPClient(sns.HTTPClient()))
	confirmation, token := sns.Confirmation(t, credentials[ses.FieldTopicARN])
	body, headers := sns.Post(t, credentials[ses.FieldWebhookToken], confirmation)

	sns.AnswerConfirmation(http.StatusServiceUnavailable)
	if _, err := provider.ParseWebhook(t.Context(), body, headers, credentials); !errors.Is(err, mailevent.ErrProviderUnavailable) {
		t.Fatalf("ParseWebhook while SNS is down = %v, want ErrProviderUnavailable", err)
	}
	sns.AnswerConfirmation(http.StatusOK)
	if events, err := provider.ParseWebhook(t.Context(), body, headers, credentials); err != nil || events != nil {
		t.Fatalf("ParseWebhook = %+v, %v, want nothing", events, err)
	}
	if got := sns.Confirmed(); !slices.Equal(got, []string{token}) {
		t.Fatalf("confirmed = %v, want %q", got, token)
	}
}

// The token and the topic are checked before SNS is asked for anything.
func TestParseWebhookRefusesAnotherTopicWithoutAskingSNS(t *testing.T) {
	sns := sestest.NewFixture(t, sestest.ActionSNS)
	fixture := maileventtest.Fixtures(t)[ses.ID]
	credentials, other := fixture.Credentials(), fixture.OtherCredentials()
	provider := ses.New(ses.WithHTTPClient(sns.HTTPClient()))
	for name, tc := range map[string]struct{ token, topic string }{
		"another topic": {credentials[ses.FieldWebhookToken], other[ses.FieldTopicARN]},
		"another token": {other[ses.FieldWebhookToken], credentials[ses.FieldTopicARN]},
		"no token":      {"", credentials[ses.FieldTopicARN]},
	} {
		confirmation, _ := sns.Confirmation(t, tc.topic)
		body, headers := sns.Post(t, tc.token, confirmation)
		if _, err := provider.ParseWebhook(t.Context(), body, headers, credentials); !errors.Is(err, mailevent.ErrInvalidSignature) {
			t.Errorf("%s = %v, want ErrInvalidSignature", name, err)
		}
	}
	if got := sns.Requests(); got != 0 {
		t.Fatalf("SNS was asked %d times", got)
	}
}
