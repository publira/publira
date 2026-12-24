// Package awssns receives what an Amazon SNS topic posts to an HTTPS
// subscription: it verifies each message's signature with the certificate SNS
// serves, and confirms a subscription when the topic asks.
//
// The signature proves only that SNS sent the message, and any AWS account can
// subscribe a topic of its own to an endpoint, so a caller also checks a
// credential of its own before it calls [Receiver.Receive], which takes
// messages from one topic alone.
package awssns

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha1" //nolint:gosec // SNS signs SignatureVersion 1 with SHA1withRSA.
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
)

var (
	// ErrInvalidSignature reports a message of another topic, or one whose
	// signature does not verify.
	ErrInvalidSignature = errors.New("SNS message signature is invalid")
	// ErrMalformedMessage reports a request that is not an SNS message, or one
	// that verifies but asks for what cannot be done.
	ErrMalformedMessage = errors.New("SNS message is malformed")
	// ErrUnavailable reports SNS not answering for its certificate or for a
	// subscription's confirmation. SNS delivers the message again later.
	ErrUnavailable = errors.New("SNS is unavailable")
)

// The SNS message types an HTTPS subscription is posted.
const (
	TypeNotification             = "Notification"
	TypeSubscriptionConfirmation = "SubscriptionConfirmation"
	TypeUnsubscribeConfirmation  = "UnsubscribeConfirmation"
)

const (
	// maxCertificateBytes bounds a signing certificate.
	maxCertificateBytes = 64 << 10
	// maxCachedCertificates bounds the certificates kept between requests.
	// SNS signs with one certificate per region at a time, so a handful
	// covers every tenant until SNS rotates them.
	maxCachedCertificates = 32
)

// snsHostPattern is the host SNS serves its signing certificates and its
// subscription confirmations from, in one of its regions.
var snsHostPattern = regexp.MustCompile(`^sns\.[a-z0-9-]+\.amazonaws\.com$`)

// Message is the JSON document SNS posts to an HTTPS subscription.
type Message struct {
	Type      string `json:"Type"`
	MessageID string `json:"MessageId"`
	Token     string `json:"Token"`
	TopicArn  string `json:"TopicArn"`
	// Subject is signed only when the message carries one.
	Subject          *string `json:"Subject"`
	Message          string  `json:"Message"`
	Timestamp        string  `json:"Timestamp"`
	SignatureVersion string  `json:"SignatureVersion"`
	Signature        string  `json:"Signature"`
	SigningCertURL   string  `json:"SigningCertURL"`
	SubscribeURL     string  `json:"SubscribeURL"`
}

// stringToSign answers what SNS signs of m: the name and the value of each of
// its fields in a fixed order, each followed by a line feed.
func (m Message) stringToSign() string {
	type field struct{ name, value string }
	var fields []field
	if m.Type == TypeNotification {
		fields = []field{{"Message", m.Message}, {"MessageId", m.MessageID}}
		if m.Subject != nil {
			fields = append(fields, field{"Subject", *m.Subject})
		}
		fields = append(fields, field{"Timestamp", m.Timestamp}, field{"TopicArn", m.TopicArn}, field{"Type", m.Type})
	} else {
		fields = []field{
			{"Message", m.Message},
			{"MessageId", m.MessageID},
			{"SubscribeURL", m.SubscribeURL},
			{"Timestamp", m.Timestamp},
			{"Token", m.Token},
			{"TopicArn", m.TopicArn},
			{"Type", m.Type},
		}
	}
	var b strings.Builder
	for _, f := range fields {
		b.WriteString(f.name)
		b.WriteByte('\n')
		b.WriteString(f.value)
		b.WriteByte('\n')
	}
	return b.String()
}

// Receiver reads the messages SNS posts. It keeps the signing certificates it
// has fetched, so one lives as long as the process.
type Receiver struct {
	httpClient *http.Client

	mu           sync.Mutex
	certificates map[string]*signingCertificate
}

// New answers a Receiver that fetches signing certificates and confirms
// subscriptions with client.
func New(client *http.Client) *Receiver {
	return &Receiver{httpClient: client, certificates: map[string]*signingCertificate{}}
}

// Receive reads payload as a message of the topic topicARN, verifies it, and
// confirms the subscription when that is what it asks. The caller acts on a
// message of [TypeNotification], whose Message is what was published, and
// ignores any other.
//
// The topic is checked before anything is fetched. A subscription with raw
// message delivery on posts what was published without the SNS message around
// it, which names no topic and is signed by nothing, so it is refused here.
func (r *Receiver) Receive(ctx context.Context, payload []byte, topicARN string) (Message, error) {
	var message Message
	if topicARN == "" {
		return message, ErrInvalidSignature
	}
	if err := json.Unmarshal(payload, &message); err != nil {
		return message, fmt.Errorf("%w: decode: %w", ErrMalformedMessage, err)
	}
	if message.TopicArn != topicARN {
		return message, ErrInvalidSignature
	}
	switch message.Type {
	case TypeNotification, TypeSubscriptionConfirmation, TypeUnsubscribeConfirmation:
	default:
		return message, nil
	}
	if err := r.verify(ctx, message); err != nil {
		return message, err
	}
	if message.Type == TypeSubscriptionConfirmation {
		if err := r.confirm(ctx, message.SubscribeURL); err != nil {
			return message, err
		}
	}
	return message, nil
}

// signingCertificate is a certificate SNS signs messages with.
type signingCertificate struct {
	key *rsa.PublicKey
}

// verify checks m's signature with the certificate it names, which is fetched
// over HTTPS from an SNS host and nowhere else. The TLS handshake with that
// host is what proves the certificate is AWS's.
func (r *Receiver) verify(ctx context.Context, m Message) error {
	var hashFunc crypto.Hash
	var digest hash.Hash
	switch m.SignatureVersion {
	case "1":
		hashFunc, digest = crypto.SHA1, sha1.New() //nolint:gosec // SignatureVersion 1 is SHA1withRSA.
	case "2":
		hashFunc, digest = crypto.SHA256, sha256.New()
	default:
		return ErrInvalidSignature
	}
	certURL, ok := snsURL(m.SigningCertURL)
	if !ok || !strings.HasSuffix(certURL.Path, ".pem") {
		return ErrInvalidSignature
	}
	signature, err := base64.StdEncoding.DecodeString(m.Signature)
	if err != nil {
		return ErrInvalidSignature
	}
	certificate, err := r.certificate(ctx, certURL)
	if err != nil {
		return err
	}
	digest.Write([]byte(m.stringToSign()))
	if rsa.VerifyPKCS1v15(certificate.key, hashFunc, digest.Sum(nil), signature) != nil {
		return ErrInvalidSignature
	}
	return nil
}

// certificate answers the signing certificate at certURL, fetching it the
// first time it is named.
func (r *Receiver) certificate(ctx context.Context, certURL *url.URL) (*signingCertificate, error) {
	key := certURL.String()
	r.mu.Lock()
	cached, ok := r.certificates[key]
	r.mu.Unlock()
	if ok {
		return cached, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, key, nil)
	if err != nil {
		return nil, fmt.Errorf("build signing certificate request: %w", err)
	}
	res, err := r.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: fetch the signing certificate: %w", ErrUnavailable, err)
	}
	defer res.Body.Close() //nolint:errcheck
	body, err := io.ReadAll(io.LimitReader(res.Body, maxCertificateBytes))
	if err != nil {
		return nil, fmt.Errorf("%w: read the signing certificate: %w", ErrUnavailable, err)
	}
	switch {
	case res.StatusCode >= http.StatusInternalServerError:
		return nil, fmt.Errorf("%w: SNS answered %d for the signing certificate", ErrUnavailable, res.StatusCode)
	case res.StatusCode != http.StatusOK:
		return nil, ErrInvalidSignature
	}
	block, _ := pem.Decode(body)
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, ErrInvalidSignature
	}
	parsed, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, ErrInvalidSignature
	}
	publicKey, ok := parsed.PublicKey.(*rsa.PublicKey)
	if !ok {
		return nil, ErrInvalidSignature
	}
	certificate := &signingCertificate{key: publicKey}

	r.mu.Lock()
	if len(r.certificates) >= maxCachedCertificates {
		clear(r.certificates)
	}
	r.certificates[key] = certificate
	r.mu.Unlock()
	return certificate, nil
}

// confirm confirms a subscription by fetching the URL its confirmation names.
func (r *Receiver) confirm(ctx context.Context, subscribeURL string) error {
	target, ok := snsURL(subscribeURL)
	if !ok {
		return fmt.Errorf("%w: the subscribe URL is not on SNS", ErrMalformedMessage)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return fmt.Errorf("build subscription confirmation request: %w", err)
	}
	res, err := r.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: confirm the subscription: %w", ErrUnavailable, err)
	}
	defer res.Body.Close() //nolint:errcheck
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: SNS answered %d to the subscription confirmation", ErrUnavailable, res.StatusCode)
	}
	return nil
}

// snsURL answers raw as a URL when it is an HTTPS URL on an SNS host.
func snsURL(raw string) (*url.URL, bool) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Port() != "" {
		return nil, false
	}
	if !snsHostPattern.MatchString(parsed.Hostname()) {
		return nil, false
	}
	return parsed, true
}
