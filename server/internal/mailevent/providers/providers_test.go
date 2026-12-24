package providers_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/maileventtest"
	"github.com/publira/publira/server/internal/mailevent/providers"
)

func TestEveryRegisteredProviderReadsItsReports(t *testing.T) {
	const recipient, messageID = "reader@example.net", "3f0d9a52-2f0e-4f0c-9b57-3a4c1d1f7a10@shop.example.com"
	fixtures := maileventtest.Fixtures(t)
	for _, registered := range providers.Registry().Providers() {
		id := registered.Declaration().ID
		t.Run(id, func(t *testing.T) {
			fixture, ok := fixtures[id]
			if !ok {
				t.Fatalf("provider %q has no fixture in maileventtest", id)
			}
			provider, credentials := fixture.Provider(), fixture.Credentials()
			for payload, want := range map[string][]mailevent.Event{
				maileventtest.Bounce:          {{Kind: mailevent.PermanentBounce, Recipient: recipient, MessageID: messageID}},
				maileventtest.TemporaryBounce: nil,
				maileventtest.Complaint:       {{Kind: mailevent.Complaint, Recipient: recipient, MessageID: messageID}},
			} {
				body, headers := fixture.Post(t, credentials, payload, recipient, messageID)
				events, err := provider.ParseWebhook(t.Context(), body, headers, credentials)
				if err != nil || !slices.Equal(events, want) {
					t.Errorf("%s = %+v, %v, want %+v", payload, events, err, want)
				}
			}

			body, headers := fixture.Post(t, fixture.OtherCredentials(), maileventtest.Bounce, recipient, messageID)
			if events, err := provider.ParseWebhook(t.Context(), body, headers, credentials); !errors.Is(err, mailevent.ErrInvalidSignature) || events != nil {
				t.Errorf("a request signed with other credentials = %+v, %v, want ErrInvalidSignature", events, err)
			}
			if events, err := provider.ParseWebhook(t.Context(), []byte("{}"), nil, credentials); !errors.Is(err, mailevent.ErrInvalidSignature) || events != nil {
				t.Errorf("an unsigned request = %+v, %v, want ErrInvalidSignature", events, err)
			}
			body, headers = fixture.Post(t, credentials, maileventtest.Bounce, recipient, messageID)
			if events, err := provider.ParseWebhook(t.Context(), body, headers, mailevent.Credentials{}); !errors.Is(err, mailevent.ErrInvalidSignature) || events != nil {
				t.Errorf("a request to an endpoint without credentials = %+v, %v, want ErrInvalidSignature", events, err)
			}
			for _, field := range provider.Declaration().Fields {
				if field.TooShort(credentials[field.Name]) {
					t.Errorf("%s is shorter than the %d characters the provider declares", field.Name, field.MinLength)
				}
			}
		})
	}
}
