package mailgun_test

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/mailgun"
)

const key = "key-mailgun-test"

func sign(key, timestamp, token string) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(timestamp + token))
	return hex.EncodeToString(mac.Sum(nil))
}

func TestParseWebhook(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	provider := mailgun.New(mailgun.WithClock(func() time.Time { return now }))
	credentials := mailevent.Credentials{mailgun.FieldWebhookSigningKey: key}
	event := func(reason, variables string) string {
		return fmt.Sprintf(`{"event":"failed","severity":"permanent","reason":%q,"recipient":"reader@example.net","message":{"headers":{"message-id":"sent@shop.example.com"}},"user-variables":%s}`, reason, variables)
	}
	bounce := func(messageID string) []mailevent.Event {
		return []mailevent.Event{{Kind: mailevent.PermanentBounce, Recipient: "reader@example.net", MessageID: messageID}}
	}

	for name, tc := range map[string]struct {
		signatureKey, parentKey string
		age                     time.Duration
		event                   string
		want                    []mailevent.Event
		wantErr                 error
	}{
		"the reference among the variables":            {signatureKey: key, event: event("bounce", `{"publira_message_id":"ref@shop.example.com"}`), want: bounce("ref@shop.example.com")},
		"a mail without variables":                     {signatureKey: key, event: event("bounce", `[]`), want: bounce("sent@shop.example.com")},
		"a mail kept back for an earlier bounce":       {signatureKey: key, event: event("suppress-bounce", `{}`)},
		"a mail Mailgun gave up on":                    {signatureKey: key, event: event("old", `{}`)},
		"a subaccount's event, by the primary's key":   {signatureKey: "subaccount", parentKey: key, event: event("bounce", `{}`), want: bounce("sent@shop.example.com")},
		"another account's event":                      {signatureKey: "another", event: event("bounce", `{}`), wantErr: mailevent.ErrInvalidSignature},
		"a retry within the hours Mailgun retries for": {signatureKey: key, age: 7 * time.Hour, event: event("bounce", `{}`), want: bounce("sent@shop.example.com")},
		"a timestamp past them":                        {signatureKey: key, age: 9 * time.Hour, event: event("bounce", `{}`), wantErr: mailevent.ErrInvalidSignature},
		"a timestamp ahead of the clock":               {signatureKey: key, age: -time.Hour, event: event("bounce", `{}`), wantErr: mailevent.ErrInvalidSignature},
	} {
		t.Run(name, func(t *testing.T) {
			timestamp := fmt.Sprint(now.Add(-tc.age).Unix())
			signature := map[string]string{"timestamp": timestamp, "token": "token", "signature": sign(tc.signatureKey, timestamp, "token")}
			if tc.parentKey != "" {
				signature["parent-signature"] = sign(tc.parentKey, timestamp, "token")
			}
			body, err := json.Marshal(map[string]any{"signature": signature, "event-data": json.RawMessage(tc.event)})
			if err != nil {
				t.Fatalf("encode: %v", err)
			}
			events, err := provider.ParseWebhook(t.Context(), body, nil, credentials)
			if !errors.Is(err, tc.wantErr) || !slices.Equal(events, tc.want) {
				t.Fatalf("ParseWebhook = %+v, %v, want %+v, %v", events, err, tc.want, tc.wantErr)
			}
		})
	}
}
