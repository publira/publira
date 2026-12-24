package sendgrid_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/sendgrid"
)

func signed(t *testing.T, body string) (http.Header, mailevent.Credentials) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	der, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		t.Fatalf("marshal key: %v", err)
	}
	const timestamp = "1600112502"
	digest := sha256.Sum256([]byte(timestamp + body))
	signature, err := ecdsa.SignASN1(rand.Reader, key, digest[:])
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	headers := http.Header{}
	headers.Set(sendgrid.HeaderTimestamp, timestamp)
	headers.Set(sendgrid.HeaderSignature, base64.StdEncoding.EncodeToString(signature))
	return headers, mailevent.Credentials{sendgrid.FieldVerificationKey: base64.StdEncoding.EncodeToString(der)}
}

func TestParseWebhookReadsEveryReportOfABatch(t *testing.T) {
	body := `[
		{"event":"bounce","type":"bounce","email":"a@example.net","smtp-id":"<other@ismtpd-1>","publira_message_id":"ref-a@shop.example.com"},
		{"event":"bounce","type":"bounce","email":"b@example.net","smtp-id":"<ref-b@shop.example.com>"},
		{"event":"dropped","reason":"Bounced Address","email":"c@example.net","publira_message_id":"ref-c@shop.example.com"},
		{"event":"open","email":"d@example.net"},
		{"event":"spamreport","email":"e@example.net","publira_message_id":"ref-e@shop.example.com"}
	]`
	headers, credentials := signed(t, body)
	events, err := sendgrid.New().ParseWebhook(t.Context(), []byte(body), headers, credentials)
	want := []mailevent.Event{
		{Kind: mailevent.PermanentBounce, Recipient: "a@example.net", MessageID: "ref-a@shop.example.com"},
		{Kind: mailevent.PermanentBounce, Recipient: "b@example.net", MessageID: "ref-b@shop.example.com"},
		{Kind: mailevent.Complaint, Recipient: "e@example.net", MessageID: "ref-e@shop.example.com"},
	}
	if err != nil || !slices.Equal(events, want) {
		t.Fatalf("ParseWebhook = %+v, %v, want %+v", events, err, want)
	}

	if _, err := sendgrid.New().ParseWebhook(t.Context(), []byte(body+" "), headers, credentials); !errors.Is(err, mailevent.ErrInvalidSignature) {
		t.Fatalf("a body changed after it was signed = %v, want ErrInvalidSignature", err)
	}
	headers, credentials = signed(t, `{"event":"bounce"}`)
	if _, err := sendgrid.New().ParseWebhook(t.Context(), []byte(`{"event":"bounce"}`), headers, credentials); !errors.Is(err, mailevent.ErrMalformedRequest) {
		t.Fatalf("a body that is no batch = %v, want ErrMalformedRequest", err)
	}
}

func TestReferenceHeadersNameTheMailInItsUniqueArguments(t *testing.T) {
	headers := sendgrid.New().ReferenceHeaders("ref-a@shop.example.com")
	if len(headers) != 1 || headers[0].Name != "X-SMTPAPI" {
		t.Fatalf("headers = %+v, want one X-SMTPAPI", headers)
	}
	var value struct {
		UniqueArgs map[string]string `json:"unique_args"`
	}
	if err := json.Unmarshal([]byte(headers[0].Value), &value); err != nil || value.UniqueArgs[mailevent.ReferenceName] != "ref-a@shop.example.com" {
		t.Fatalf("X-SMTPAPI = %q (%v), want the reference", headers[0].Value, err)
	}
}
