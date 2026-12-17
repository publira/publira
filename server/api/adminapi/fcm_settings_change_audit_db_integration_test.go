package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/fcmsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) fcmClient() publiraadminv1connect.AdminFcmSettingsServiceClient {
	return publiraadminv1connect.NewAdminFcmSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

// saveFcmCredentials stores a key of projectID as the tenant's push
// credentials.
func (e *adminDBEnv) saveFcmCredentials(t *testing.T, tenant adminDBTenant, projectID string) error {
	t.Helper()

	_, err := e.fcmClient().SaveTenantFcmCredentials(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.SaveTenantFcmCredentialsRequest{
		Tenant:             tenant.tenantContext(),
		ProjectId:          projectID,
		ServiceAccountJson: testutil.ServiceAccountJSON(t, projectID, "push@"+projectID+".iam.gserviceaccount.com"),
	})
	return err
}

func (e *adminDBEnv) deleteFcmCredentials(tenant adminDBTenant) error {
	_, err := e.fcmClient().DeleteTenantFcmCredentials(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeleteTenantFcmCredentialsRequest{
		Tenant: tenant.tenantContext(),
	})
	return err
}

// Storing and removing the push credentials land their entry with nothing
// from the recorder.
func TestDBFcmSettingsChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	if err := env.saveFcmCredentials(t, admin, "tenant-a"); err != nil {
		t.Fatalf("SaveTenantFcmCredentials: %v", err)
	}
	if err := env.deleteFcmCredentials(admin); err != nil {
		t.Fatalf("DeleteTenantFcmCredentials: %v", err)
	}

	env.wantChangeAuditEntry(t, admin, fcmsettings.ActionSaved, admin.Tenant.PublicID)
	env.wantChangeAuditEntry(t, admin, fcmsettings.ActionDeleted, admin.Tenant.PublicID)
}

// A change to the push credentials whose entry cannot be written leaves the
// stored ones as they were.
func TestDBFcmSettingsChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	if err := env.saveFcmCredentials(t, admin, "tenant-a"); err != nil {
		t.Fatalf("SaveTenantFcmCredentials: %v", err)
	}
	env.refuseAuditEntries(t)

	wantInternalWithoutEntry(t, "SaveTenantFcmCredentials", env.saveFcmCredentials(t, admin, "tenant-a-replaced"))
	wantInternalWithoutEntry(t, "DeleteTenantFcmCredentials", env.deleteFcmCredentials(admin))

	if got := env.countRows(t, "SELECT count(*) FROM tenant_fcm_config WHERE tenant_id = $1 AND project_id = 'tenant-a'", admin.Tenant.ID); got != 1 {
		t.Errorf("stored credentials of tenant-a = %d, want them kept", got)
	}
}
