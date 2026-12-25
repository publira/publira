// Package maileventtest posts bounces and complaints the way each mail event
// provider does, and holds what every endpoint that takes them has to do about
// one.
package maileventtest

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/inboundprovider/ses/sestest"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/mailgun"
	"github.com/publira/publira/server/internal/mailevent/sendgrid"
	"github.com/publira/publira/server/internal/mailevent/ses"
)

// The payloads are the examples each provider documents, with the recipient and
// the reference of the mail left to fill in.
//
//go:embed testdata/*.json
var payloads embed.FS

// The payloads a [Fixture] posts.
const (
	Bounce          = "bounce"
	TemporaryBounce = "temporary_bounce"
	Complaint       = "complaint"
)

// Fixture is one provider's webhook requests, signed on demand.
type Fixture interface {
	// Provider answers the provider as the fixture's requests reach it.
	Provider() mailevent.Provider
	Credentials() mailevent.Credentials
	// OtherCredentials are of the same shape and sign differently, as another
	// endpoint's would.
	OtherCredentials() mailevent.Credentials
	// Post answers the signed request that reports payload about the mail sent
	// to recipient as messageID.
	Post(t testing.TB, credentials mailevent.Credentials, payload, recipient, messageID string) ([]byte, http.Header)
}

// Fixtures answers a fixture of every provider providers.Registry registers,
// keyed by id. They live as long as t.
func Fixtures(t testing.TB) map[string]Fixture {
	return map[string]Fixture{
		mailgun.ID:  mailgunFixture{},
		sendgrid.ID: newSendGridFixture(t),
		ses.ID:      sesFixture{sns: sestest.NewFixture(t, sestest.ActionSNS)},
	}
}

// Registry registers the providers of fixtures.
func Registry(fixtures map[string]Fixture) *mailevent.Registry {
	providers := make([]mailevent.Provider, 0, len(fixtures))
	for _, fixture := range fixtures {
		providers = append(providers, fixture.Provider())
	}
	return mailevent.NewRegistry(providers...)
}

// Payload answers the payload of provider's file name with its placeholders
// filled in.
func Payload(t testing.TB, provider, name string, values map[string]string) string {
	t.Helper()
	raw, err := payloads.ReadFile("testdata/" + provider + "_" + name + ".json")
	if err != nil {
		t.Fatalf("read payload: %v", err)
	}
	pairs := make([]string, 0, 2*len(values))
	for key, value := range values {
		pairs = append(pairs, "{{"+key+"}}", value)
	}
	return strings.NewReplacer(pairs...).Replace(string(raw))
}

type mailgunFixture struct{}

func (mailgunFixture) Provider() mailevent.Provider { return mailgun.New() }

func (mailgunFixture) Credentials() mailevent.Credentials {
	return mailevent.Credentials{mailgun.FieldWebhookSigningKey: "key-mailgun-contract"}
}

func (mailgunFixture) OtherCredentials() mailevent.Credentials {
	return mailevent.Credentials{mailgun.FieldWebhookSigningKey: "key-mailgun-another"}
}

func (mailgunFixture) Post(t testing.TB, credentials mailevent.Credentials, payload, recipient, messageID string) ([]byte, http.Header) {
	t.Helper()
	timestamp, token := strconv.FormatInt(time.Now().Unix(), 10), strings.ReplaceAll(uuid.NewString(), "-", "")
	mac := hmac.New(sha256.New, []byte(credentials[mailgun.FieldWebhookSigningKey]))
	mac.Write([]byte(timestamp + token))
	return []byte(Payload(t, mailgun.ID, payload, map[string]string{
		"recipient":  recipient,
		"message_id": messageID,
		"timestamp":  timestamp,
		"token":      token,
		"signature":  hex.EncodeToString(mac.Sum(nil)),
	})), http.Header{"Content-Type": {"application/json"}}
}

// sendGridFixture holds the private key of each verification key it hands out.
type sendGridFixture struct {
	key, otherKey string
	private       map[string]*ecdsa.PrivateKey
}

func newSendGridFixture(t testing.TB) sendGridFixture {
	t.Helper()
	f := sendGridFixture{private: map[string]*ecdsa.PrivateKey{}}
	for _, public := range []*string{&f.key, &f.otherKey} {
		private, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatalf("generate key: %v", err)
		}
		der, err := x509.MarshalPKIXPublicKey(&private.PublicKey)
		if err != nil {
			t.Fatalf("marshal public key: %v", err)
		}
		*public = base64.StdEncoding.EncodeToString(der)
		f.private[*public] = private
	}
	return f
}

func (sendGridFixture) Provider() mailevent.Provider { return sendgrid.New() }

func (f sendGridFixture) Credentials() mailevent.Credentials {
	return mailevent.Credentials{sendgrid.FieldVerificationKey: f.key}
}

func (f sendGridFixture) OtherCredentials() mailevent.Credentials {
	return mailevent.Credentials{sendgrid.FieldVerificationKey: f.otherKey}
}

func (f sendGridFixture) Post(t testing.TB, credentials mailevent.Credentials, payload, recipient, messageID string) ([]byte, http.Header) {
	t.Helper()
	body := Payload(t, sendgrid.ID, payload, map[string]string{"recipient": recipient, "message_id": messageID})
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	digest := sha256.Sum256([]byte(timestamp + body))
	signature, err := ecdsa.SignASN1(rand.Reader, f.private[credentials[sendgrid.FieldVerificationKey]], digest[:])
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	headers := http.Header{}
	headers.Set("Content-Type", "application/json")
	headers.Set(sendgrid.HeaderSignature, base64.StdEncoding.EncodeToString(signature))
	headers.Set(sendgrid.HeaderTimestamp, timestamp)
	return []byte(body), headers
}

// sesFixture publishes through the fake SNS of the inbound provider's fixture.
type sesFixture struct {
	sns *sestest.Fixture
}

func (f sesFixture) Provider() mailevent.Provider {
	return ses.New(ses.WithHTTPClient(f.sns.HTTPClient()))
}

func (sesFixture) Credentials() mailevent.Credentials {
	return mailevent.Credentials{
		ses.FieldWebhookToken: "events-token-0123456789abcdefghijkl",
		ses.FieldTopicARN:     "arn:aws:sns:" + sestest.Region + ":123456789012:publira-mail-events",
	}
}

func (sesFixture) OtherCredentials() mailevent.Credentials {
	return mailevent.Credentials{
		ses.FieldWebhookToken: "another-token-0123456789abcdefghijk",
		ses.FieldTopicARN:     "arn:aws:sns:" + sestest.Region + ":210987654321:another-topic",
	}
}

func (f sesFixture) Post(t testing.TB, credentials mailevent.Credentials, payload, recipient, messageID string) ([]byte, http.Header) {
	t.Helper()
	body := Payload(t, ses.ID, payload, map[string]string{"recipient": recipient, "message_id": messageID})
	return f.sns.Post(t, credentials[ses.FieldWebhookToken], f.sns.Notification(t, credentials[ses.FieldTopicARN], []byte(body)))
}
