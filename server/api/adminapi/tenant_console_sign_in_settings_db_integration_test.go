package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/testutil"
)

func updateDBConsoleSignInSettings(env *adminDBEnv, tenant adminDBTenant, req *publiraadminv1.UpdateTenantConsoleSignInSettingsRequest) (*publiraadminv1.TenantConsoleSignInSettings, error) {
	req.Tenant = tenant.tenantContext()
	resp, err := env.tenantSettingsClient().UpdateTenantConsoleSignInSettings(testutil.WithBearer(context.Background(), tenant.token()), req)
	if err != nil {
		return nil, err
	}
	return resp.Settings, nil
}

// The clients are read back with their secrets as hints only, a client a save
// does not name stays, and one that is removed takes its secret with it.
func TestDBConsoleSignInSettingsAreStoredAndKept(t *testing.T) {
	t.Parallel()

	const googleSecret, microsoftSecret = "GOCSPX-abcdefghijklmnopqrstuvwxyz12", "abc8Q~defghijklmnopqrstuvwxyz0123456789"
	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	get := func(tenant adminDBTenant) *publiraadminv1.TenantConsoleSignInSettings {
		t.Helper()
		resp, err := env.tenantSettingsClient().GetTenantConsoleSignInSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantConsoleSignInSettingsRequest{Tenant: tenant.tenantContext()})
		if err != nil {
			t.Fatalf("GetTenantConsoleSignInSettings: %v", err)
		}
		return resp.Settings
	}

	saved, err := updateDBConsoleSignInSettings(env, tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{
			ClientId:               testConsoleGoogleClientID,
			ClientSecretUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			ClientSecret:           googleSecret,
		},
		Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClientUpdate{
			ClientId:               testConsoleMicrosoftClientID,
			DirectoryId:            testConsoleDirectoryID,
			ClientSecretUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			ClientSecret:           microsoftSecret,
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantConsoleSignInSettings: %v", err)
	}
	want := &publiraadminv1.TenantConsoleSignInSettings{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClient{ClientId: testConsoleGoogleClientID, ClientSecretConfigured: true, ClientSecretHint: secrethint.Mask(googleSecret)},
		Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClient{
			ClientId: testConsoleMicrosoftClientID, DirectoryId: testConsoleDirectoryID, ClientSecretConfigured: true, ClientSecretHint: secrethint.Mask(microsoftSecret),
		},
		Revision: 1,
	}
	if !proto.Equal(saved, want) || !proto.Equal(get(tenant), want) {
		t.Fatalf("saved = %v, want %v", saved, want)
	}
	if got := get(other); got.Google.ClientId != "" || got.Microsoft.ClientId != "" || got.Revision != 0 {
		t.Fatalf("another tenant's settings = %v, want none", got)
	}

	// The same secret again changes nothing, and is no change to answer for.
	unchanged, err := updateDBConsoleSignInSettings(env, tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{
			ClientId:               testConsoleGoogleClientID,
			ClientSecretUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			ClientSecret:           googleSecret,
		},
		ExpectedRevision: 1,
	})
	if err != nil || !proto.Equal(unchanged, want) {
		t.Fatalf("save of the stored values = %v, %v, want them as they were", unchanged, err)
	}

	removed, err := updateDBConsoleSignInSettings(env, tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google:           &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{},
		ExpectedRevision: 1,
	})
	if err != nil {
		t.Fatalf("removing the Google client: %v", err)
	}
	if removed.Google.ClientId != "" || removed.Google.ClientSecretConfigured || !proto.Equal(removed.Microsoft, want.Microsoft) || removed.Revision != 2 {
		t.Fatalf("settings = %v, want the Microsoft client alone", removed)
	}
	for _, reason := range []string{"google=registered, microsoft=registered", "google=removed"} {
		if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND reason = $3", tenant.Tenant.ID, consolesignin.ActionSettingsUpdated, reason); got != 1 {
			t.Errorf("audit entries for %q = %d, want 1", reason, got)
		}
	}
	if got := tenantSettingAuditCount(t, env, tenant, consolesignin.ActionSettingsUpdated, "tenant_console_sign_in_settings"); got != 2 {
		t.Errorf("audit entries = %d, want 2", got)
	}
}

func TestDBConsoleSignInSettingsNameTheRefusedField(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	replace := publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	if _, err := updateDBConsoleSignInSettings(env, tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: testConsoleGoogleClientID, ClientSecretUpdateMode: replace, ClientSecret: "secret"},
	}); err != nil {
		t.Fatalf("UpdateTenantConsoleSignInSettings: %v", err)
	}

	for field, req := range map[string]*publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		"google":                 {},
		"expected_revision":      {Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{}, ExpectedRevision: -1},
		"google.client_id":       {Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: "not a client ID"}},
		"google.client_secret":   {Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: "456-other.apps.googleusercontent.com"}, ExpectedRevision: 1},
		"microsoft.client_id":    {Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClientUpdate{DirectoryId: testConsoleDirectoryID}},
		"microsoft.directory_id": {Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClientUpdate{ClientId: testConsoleMicrosoftClientID}},
	} {
		t.Run(field, func(t *testing.T) {
			_, err := updateDBConsoleSignInSettings(env, tenant, req)
			testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, field, "")
		})
	}

	_, err := updateDBConsoleSignInSettings(env, tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{},
	})
	assertCode(t, "save over a revision that moved on", err, connect.CodeFailedPrecondition)

	editor := tenant.as(env.seedMember(t, tenant, "TAEDITOR", "editor@tenant-a.example.com", auth.RoleTenantEditor))
	_, err = updateDBConsoleSignInSettings(env, editor, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{}, ExpectedRevision: 1,
	})
	assertCode(t, "save by an Editor", err, connect.CodePermissionDenied)
}
