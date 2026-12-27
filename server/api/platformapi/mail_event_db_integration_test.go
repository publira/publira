package platformapi

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/mailevent/maileventtest"
	"github.com/publira/publira/server/internal/mailrelay"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPlatformMailEventWebhook(t *testing.T) {
	t.Parallel()

	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{5}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	fixtures := maileventtest.Fixtures(t)
	ts, pg := newDBIntegrationEnvWith(t, openMailGuard(), nil, nil, func(server *platformServer) {
		server.encryptor = encryptor
		server.mailEvents = maileventtest.Registry(fixtures)
	})
	client := publiraplatformv1connect.NewPlatformMailEventWebhookServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	maileventtest.RunEndpoint(t, &maileventtest.Endpoint{
		PG:       pg,
		Fixtures: fixtures,
		Secrets:  encryptor,
		Relay:    mailrelay.Platform,
		Deliver: func(ctx context.Context, _ testutil.Tenant, provider string, payload []byte, headers map[string]string) error {
			_, err := client.ProcessPlatformMailEventWebhook(ctx, &publiraplatformv1.ProcessPlatformMailEventWebhookRequest{
				Provider: provider,
				Payload:  payload,
				Headers:  headers,
			})
			return err
		},
	})
}

func TestDBPlatformMailEventSettings(t *testing.T) {
	t.Parallel()

	const (
		replace = publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
		key     = "key-0123456789abcdef0123456789abcdef"
	)
	env := newStepUpEnv(t)
	client := publiraplatformv1connect.NewPlatformMailEventSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	save := func(revision int64, enabled bool, fields ...*publiraplatformv1.MailEventCredentialFieldUpdate) (*publiraplatformv1.UpdatePlatformMailEventSettingsResponse, error) {
		return client.UpdatePlatformMailEventSettings(env.session(), &publiraplatformv1.UpdatePlatformMailEventSettingsRequest{
			Provider: "mailgun", Enabled: enabled, Fields: fields, ExpectedRevision: revision,
		})
	}

	providers, err := client.ListPlatformMailEventProviders(env.session(), &publiraplatformv1.ListPlatformMailEventProvidersRequest{})
	if err != nil || len(providers.Providers) != 3 || providers.Providers[0].WebhookPath != "/api/v1/webhook/mail-events/mailgun" {
		t.Fatalf("ListPlatformMailEventProviders = %+v, %v", providers, err)
	}
	empty, err := client.GetPlatformMailEventSettings(env.session(), &publiraplatformv1.GetPlatformMailEventSettingsRequest{})
	if err != nil || empty.Settings.Provider != "" || empty.Settings.Revision != 0 {
		t.Fatalf("settings before a save = %+v, %v, want none", empty, err)
	}

	signingKey := &publiraplatformv1.MailEventCredentialFieldUpdate{Name: "webhook_signing_key", Mode: replace, Value: key}
	saved, err := save(0, true, signingKey)
	if err != nil {
		t.Fatalf("UpdatePlatformMailEventSettings: %v", err)
	}
	if s := saved.Settings; !s.Ready || s.Revision != 1 || !s.Fields[0].Configured || strings.Contains(s.Fields[0].Hint, key) {
		t.Fatalf("settings = %+v, want them ready with the key masked", s)
	}
	if stored := platformScalar(t, env.pg, "SELECT credentials_encrypted::text FROM platform_mail_event_config"); strings.Contains(stored, key) {
		t.Fatal("the signing key is stored in plaintext")
	}

	// The same values again change nothing, and file nothing.
	if again, err := save(1, true, signingKey); err != nil || again.Settings.Revision != 1 {
		t.Fatalf("the same save again = %+v, %v, want revision 1", again, err)
	}
	if got := platformScalar(t, env.pg, "SELECT count(*)::text FROM platform_audit_logs WHERE action = 'platform_mail_event_settings_updated'"); got != "1" {
		t.Fatalf("audit entries = %s, want 1", got)
	}
	if _, err := save(0, false); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a save based on a revision moved past = %v, want failed_precondition", err)
	}

	auditor := env.pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Platform Auditor")
	auditorCtx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor))
	if _, err := client.GetPlatformMailEventSettings(auditorCtx, &publiraplatformv1.GetPlatformMailEventSettingsRequest{}); err != nil {
		t.Fatalf("GetPlatformMailEventSettings as an auditor: %v", err)
	}
	if _, err := client.UpdatePlatformMailEventSettings(auditorCtx, &publiraplatformv1.UpdatePlatformMailEventSettingsRequest{Provider: "mailgun", ExpectedRevision: 1}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UpdatePlatformMailEventSettings as an auditor = %v, want permission_denied", err)
	}
}
