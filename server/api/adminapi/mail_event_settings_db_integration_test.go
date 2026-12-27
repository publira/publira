package adminapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/mailevent/mailgun"
	"github.com/publira/publira/server/internal/mailevent/sendgrid"
	"github.com/publira/publira/server/internal/mailevent/ses"
	"github.com/publira/publira/server/internal/maileventsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) mailEventClient() publiraadminv1connect.AdminMailEventSettingsServiceClient {
	return publiraadminv1connect.NewAdminMailEventSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func mailEventField(name, value string) *publiraadminv1.MailEventCredentialFieldUpdate {
	return &publiraadminv1.MailEventCredentialFieldUpdate{
		Name:  name,
		Mode:  publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		Value: value,
	}
}

func TestDBMailEventSettings(t *testing.T) {
	t.Parallel()

	const signingKey = "key-0123456789abcdef0123456789abcdef"
	env := newAdminDBEnv(t)
	client := env.mailEventClient()
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	as := func(tenant adminDBTenant) context.Context {
		return testutil.WithBearer(context.Background(), tenant.token())
	}
	get := func(tenant adminDBTenant) *publiraadminv1.GetTenantMailEventSettingsResponse {
		t.Helper()
		resp, err := client.GetTenantMailEventSettings(as(tenant), &publiraadminv1.GetTenantMailEventSettingsRequest{Tenant: tenant.tenantContext()})
		if err != nil {
			t.Fatalf("GetTenantMailEventSettings: %v", err)
		}
		return resp
	}
	save := func(req *publiraadminv1.UpdateTenantMailEventSettingsRequest) (*publiraadminv1.UpdateTenantMailEventSettingsResponse, error) {
		req.Tenant = tenant.tenantContext()
		return client.UpdateTenantMailEventSettings(as(tenant), req)
	}

	providers, err := client.ListMailEventProviders(as(tenant), &publiraadminv1.ListMailEventProvidersRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("ListMailEventProviders: %v", err)
	}
	if p := providers.Providers; len(p) != 3 || p[0].Id != mailgun.ID || p[1].Id != sendgrid.ID || p[2].Id != ses.ID || p[2].WebhookPath != "/api/v1/webhook/mail-events/ses" {
		t.Fatalf("providers = %v, want mailgun, sendgrid, and ses in id order", p)
	}
	if s := get(tenant).Settings; s.Provider != "" || s.Revision != 0 {
		t.Fatalf("settings before a save = %v, want none", s)
	}

	for name, req := range map[string]*publiraadminv1.UpdateTenantMailEventSettingsRequest{
		"an unknown provider":           {Provider: "postmark"},
		"enabled without a credential":  {Provider: mailgun.ID, Enabled: true},
		"a field of another provider":   {Provider: mailgun.ID, Fields: []*publiraadminv1.MailEventCredentialFieldUpdate{mailEventField(sendgrid.FieldVerificationKey, "key")}},
		"a webhook token easy to guess": {Provider: ses.ID, Fields: []*publiraadminv1.MailEventCredentialFieldUpdate{mailEventField(ses.FieldWebhookToken, "token")}},
	} {
		if _, err := save(req); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("%s = %v, want invalid_argument", name, err)
		}
	}

	saved, err := save(&publiraadminv1.UpdateTenantMailEventSettingsRequest{
		Provider: mailgun.ID,
		Enabled:  true,
		Fields:   []*publiraadminv1.MailEventCredentialFieldUpdate{mailEventField(mailgun.FieldWebhookSigningKey, signingKey)},
	})
	if err != nil {
		t.Fatalf("UpdateTenantMailEventSettings: %v", err)
	}
	if s := saved.Settings; !s.Ready || s.Revision != 1 || !s.Fields[0].Configured || strings.Contains(s.Fields[0].Hint, signingKey) {
		t.Fatalf("settings = %v, want them ready with the key masked", s)
	}
	var stored, reason string
	if err := env.PG.DB.QueryRowContext(t.Context(), "SELECT credentials_encrypted::text FROM tenant_mail_event_config WHERE tenant_id = $1", tenant.Tenant.ID).Scan(&stored); err != nil {
		t.Fatalf("read the stored credentials: %v", err)
	}
	if err := env.PG.DB.QueryRowContext(t.Context(), "SELECT reason FROM audit_logs WHERE tenant_id = $1 AND action = $2", tenant.Tenant.ID, maileventsettings.ActionTenantUpdated).Scan(&reason); err != nil {
		t.Fatalf("read the audit record: %v", err)
	}
	if strings.Contains(stored, signingKey) || strings.Contains(reason, signingKey) || !strings.Contains(reason, "mailgun.webhook_signing_key") {
		t.Fatalf("stored %q with the audit reason %q, want the key sealed and only its field named", stored, reason)
	}

	if _, err := save(&publiraadminv1.UpdateTenantMailEventSettingsRequest{Provider: mailgun.ID}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a save based on a revision moved past = %v, want failed_precondition", err)
	}

	// Another provider starts without the credentials of the one before it.
	switched, err := save(&publiraadminv1.UpdateTenantMailEventSettingsRequest{Provider: sendgrid.ID, ExpectedRevision: 1})
	if err != nil || switched.Settings.Revision != 2 || switched.Settings.Fields[0].Configured {
		t.Fatalf("switching the provider = %v, %v, want no credential kept", switched, err)
	}

	if s := get(other).Settings; s.Provider != "" {
		t.Fatalf("another tenant's settings = %v, want none", s)
	}
	if _, err := client.GetTenantMailEventSettings(as(other), &publiraadminv1.GetTenantMailEventSettingsRequest{Tenant: tenant.tenantContext()}); err == nil {
		t.Fatal("another tenant's administrator read the settings")
	}
}
