package publicapi

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mailevent/maileventtest"
	"github.com/publira/publira/server/internal/mailrelay"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBMailEventWebhookOfATenantsRelay(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newPublicTestEncryptor(t)
	fixtures := maileventtest.Fixtures(t)
	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	server.mailEvents = maileventtest.Registry(fixtures)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewNotificationServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	maileventtest.RunEndpoint(t, &maileventtest.Endpoint{
		PG:       pg,
		Fixtures: fixtures,
		Secrets:  encryptor,
		Relay:    mailrelay.Tenant,
		Deliver: func(ctx context.Context, tenant testutil.Tenant, provider string, payload []byte, headers map[string]string) error {
			_, err := client.ProcessMailEventWebhook(ctx, &publirav1.ProcessMailEventWebhookRequest{
				Tenant:   tenantContext(tenant),
				Provider: provider,
				Payload:  payload,
				Headers:  headers,
			})
			return err
		},
	})
}
