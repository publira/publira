package adminapi

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	testSignInServicesID        = "com.example.reader.web"
	testSignInWebClientID       = "123-web.apps.googleusercontent.com"
	testSignInIOSClientID       = "123-ios.apps.googleusercontent.com"
	testSignInMicrosoftClientID = "11111111-2222-3333-4444-555555555555"
)

func updateDBSignInSettings(env *adminDBEnv, tenant adminDBTenant, req *publiraadminv1.UpdateTenantSignInSettingsRequest) (*publiraadminv1.TenantSignInSettings, error) {
	req.Tenant = tenant.tenantContext()
	resp, err := env.tenantSettingsClient().UpdateTenantSignInSettings(testutil.WithBearer(context.Background(), tenant.token()), req)
	if err != nil {
		return nil, err
	}
	return resp.Settings, nil
}

// An administrator stores the Sign in with Apple key and the Google clients,
// and reads the key back as a hint only.
func TestDBSignInSettingsAreStoredAndReadBackMasked(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	keyPEM := signintest.PrivateKeyPEM(t)

	saved, err := updateDBSignInSettings(env, tenant, &publiraadminv1.UpdateTenantSignInSettingsRequest{
		Apple: &publiraadminv1.AppleSignInSettingsUpdate{
			Enabled:              true,
			ServicesId:           testSignInServicesID,
			TeamId:               "TEAM123456",
			KeyId:                "KEY1234567",
			PrivateKeyUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			PrivateKey:           keyPEM,
		},
		Google: &publiraadminv1.GoogleSignInSettingsUpdate{
			Enabled:     true,
			WebClientId: testSignInWebClientID,
			IosClientId: testSignInIOSClientID,
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantSignInSettings: %v", err)
	}
	if !saved.Apple.Ready || !saved.Apple.PrivateKeyConfigured || saved.Apple.PrivateKeyHint == "" || !saved.Google.Ready {
		t.Fatalf("saved = %v, want both providers ready", saved)
	}

	got, err := env.tenantSettingsClient().GetTenantSignInSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantSignInSettingsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantSignInSettings: %v", err)
	}
	body, err := json.Marshal(got)
	if err != nil {
		t.Fatalf("marshal the response: %v", err)
	}
	keyBody := strings.Join(strings.Split(strings.TrimSpace(keyPEM), "\n")[1:2], "")
	if strings.Contains(string(body), keyBody) {
		t.Fatal("GetTenantSignInSettings answered the private key")
	}
	if got.Settings.Apple.ServicesId != testSignInServicesID || got.Settings.Google.IosClientId != testSignInIOSClientID {
		t.Fatalf("settings = %v", got.Settings)
	}

	stored := env.countRows(t, "SELECT count(*) FROM tenant_apple_sign_in_config WHERE tenant_id = $1 AND private_key_encrypted LIKE 'enc:%'", tenant.Tenant.ID)
	if stored != 1 {
		t.Fatalf("sealed apple keys = %d, want 1", stored)
	}
	audited := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2", tenant.Tenant.ID, signin.ActionSettingsUpdated)
	if audited != 1 {
		t.Fatalf("audit entries = %d, want 1", audited)
	}
}

// A key sent again is stored sealed anew, so a save that sends one is a change
// to answer for even when every other value is as it was.
func TestDBSignInSettingsSaveThatSendsTheKeyIsAudited(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	keyPEM := signintest.PrivateKeyPEM(t)
	req := func() *publiraadminv1.UpdateTenantSignInSettingsRequest {
		return &publiraadminv1.UpdateTenantSignInSettingsRequest{
			Apple: &publiraadminv1.AppleSignInSettingsUpdate{
				Enabled:              true,
				ServicesId:           testSignInServicesID,
				TeamId:               "TEAM123456",
				KeyId:                "KEY1234567",
				PrivateKeyUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
				PrivateKey:           keyPEM,
			},
		}
	}
	for range 2 {
		if _, err := updateDBSignInSettings(env, tenant, req()); err != nil {
			t.Fatalf("UpdateTenantSignInSettings: %v", err)
		}
	}
	if got := tenantSettingAuditCount(t, env, tenant, signin.ActionSettingsUpdated, "tenant_sign_in_settings"); got != 2 {
		t.Fatalf("audit entries = %d, want one per save that sent the key", got)
	}
}

// The Microsoft settings are read back with the secret as a hint only, and a
// save from a console that does not know them leaves them as they are.
func TestDBMicrosoftSignInSettingsAreStoredAndKept(t *testing.T) {
	t.Parallel()

	const secret = "abc8Q~defghijklmnopqrstuvwxyz0123456789"
	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	saved, err := updateDBSignInSettings(env, tenant, &publiraadminv1.UpdateTenantSignInSettingsRequest{
		Microsoft: &publiraadminv1.MicrosoftSignInSettingsUpdate{
			Enabled:                true,
			ClientId:               testSignInMicrosoftClientID,
			ClientSecretUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			ClientSecret:           secret,
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantSignInSettings: %v", err)
	}
	if got := saved.Microsoft; !got.Ready || got.ClientId != testSignInMicrosoftClientID || !got.ClientSecretConfigured || got.ClientSecretHint != secrethint.Mask(secret) {
		t.Fatalf("saved microsoft = %v, want it ready with the secret's hint", got)
	}
	if stored := env.countRows(t, "SELECT count(*) FROM tenant_microsoft_sign_in_config WHERE tenant_id = $1 AND client_secret_encrypted LIKE 'enc:%'", tenant.Tenant.ID); stored != 1 {
		t.Fatalf("sealed client secrets = %d, want 1", stored)
	}
	if audited := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND reason LIKE '%microsoft.enabled=true, microsoft.client_secret=replaced'", tenant.Tenant.ID, signin.ActionSettingsUpdated); audited != 1 {
		t.Fatalf("audit entries naming the change = %d, want 1", audited)
	}

	if _, err := updateDBSignInSettings(env, tenant, &publiraadminv1.UpdateTenantSignInSettingsRequest{
		Google: &publiraadminv1.GoogleSignInSettingsUpdate{Enabled: true, WebClientId: testSignInWebClientID},
	}); err != nil {
		t.Fatalf("UpdateTenantSignInSettings without microsoft: %v", err)
	}
	got, err := env.tenantSettingsClient().GetTenantSignInSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantSignInSettingsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantSignInSettings: %v", err)
	}
	if !got.Settings.Google.Ready || !proto.Equal(got.Settings.Microsoft, saved.Microsoft) {
		t.Fatalf("settings = %v, want microsoft as it was saved", got.Settings)
	}
}

func TestDBMicrosoftSignInSettingsNameTheRefusedField(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	for _, tc := range []struct {
		name   string
		update *publiraadminv1.MicrosoftSignInSettingsUpdate
		field  string
	}{
		{name: "enabled without a client", update: &publiraadminv1.MicrosoftSignInSettingsUpdate{Enabled: true}, field: "microsoft.client_id"},
		{name: "a client that is not a UUID", update: &publiraadminv1.MicrosoftSignInSettingsUpdate{ClientId: "publira"}, field: "microsoft.client_id"},
		{name: "a blank secret", update: &publiraadminv1.MicrosoftSignInSettingsUpdate{ClientSecretUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE}, field: "microsoft.client_secret"},
		{name: "an unknown update mode", update: &publiraadminv1.MicrosoftSignInSettingsUpdate{ClientSecretUpdateMode: 9}, field: "microsoft.client_secret_update_mode"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := updateDBSignInSettings(env, tenant, &publiraadminv1.UpdateTenantSignInSettingsRequest{Microsoft: tc.update})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdateTenantSignInSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			assertBadRequestField(t, err, tc.field)
		})
	}
}

func TestDBSignInSettingsRefuseAnEnabledProviderMissingWhatItNeeds(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	for _, tc := range []struct {
		name string
		req  *publiraadminv1.UpdateTenantSignInSettingsRequest
	}{
		{name: "apple without a key", req: &publiraadminv1.UpdateTenantSignInSettingsRequest{
			Apple: &publiraadminv1.AppleSignInSettingsUpdate{Enabled: true, ServicesId: testSignInServicesID, TeamId: "TEAM123456", KeyId: "KEY1234567"},
		}},
		{name: "google without a client", req: &publiraadminv1.UpdateTenantSignInSettingsRequest{
			Google: &publiraadminv1.GoogleSignInSettingsUpdate{Enabled: true},
		}},
		{name: "a key that is not one", req: &publiraadminv1.UpdateTenantSignInSettingsRequest{
			Apple: &publiraadminv1.AppleSignInSettingsUpdate{
				PrivateKeyUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
				PrivateKey:           "not a key",
			},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := updateDBSignInSettings(env, tenant, tc.req); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdateTenantSignInSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
		})
	}
}

// A reader deleted from the console takes their links with them, so the Apple
// token a link held is queued for revocation first.
func TestDBAdminDeleteReaderQueuesTheRevocationOfItsAppleToken(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "RDLTENANT001", "reader-delete.example.com", "Delete", "RDLADMIN0001", "admin@reader-delete.example.com")
	reader := env.PG.SeedEndUser(t, admin.Tenant.ID, "RDLREADER001", "reader@reader-delete.example.com", "Reader")
	if _, err := env.PG.DB.Exec(`INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link, refresh_token_encrypted, refresh_token_client_id)
		VALUES ($1, $2, $3, 'apple', 'apple-subject', $4, 'enc:v1:k1:sealed', $5)`,
		uuid.Must(uuid.NewV7()), admin.Tenant.ID, reader.ID, reader.Email, testSignInServicesID); err != nil {
		t.Fatalf("seed the link: %v", err)
	}

	if _, err := env.userClient().DeleteReader(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.DeleteReaderRequest{
		Tenant:   admin.tenantContext(),
		ReaderId: reader.ID.String(),
	}); err != nil {
		t.Fatalf("DeleteReader: %v", err)
	}

	queued := env.countRows(t, "SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND payload->>'refresh_token_encrypted' = 'enc:v1:k1:sealed' AND payload->>'client_id' = $3",
		admin.Tenant.ID, outbox.EventTypeAppleSignInTokenRevoke, testSignInServicesID)
	if queued != 1 {
		t.Fatalf("queued revocations = %d, want 1", queued)
	}
}
