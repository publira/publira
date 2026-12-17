package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) updateRoyaltyConfig(tenant adminDBTenant) error {
	day := int32(5)
	_, err := e.royaltyClient().UpdateRoyaltyConfig(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateRoyaltyConfigRequest{
		Tenant:       tenant.tenantContext(),
		CloseMode:    publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_AUTOMATIC,
		AutoCloseDay: &day,
	})
	return err
}

// A change to how royalties close lands its entry with nothing from the
// recorder.
func TestDBRoyaltyConfigChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	if err := env.updateRoyaltyConfig(admin); err != nil {
		t.Fatalf("UpdateRoyaltyConfig: %v", err)
	}

	env.wantChangeAuditEntry(t, admin, "royalty_config_updated", admin.Tenant.PublicID)
}

// A change to how royalties close whose entry cannot be written changes
// nothing.
func TestDBRoyaltyConfigChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	env.refuseAuditEntries(t)
	wantInternalWithoutEntry(t, "UpdateRoyaltyConfig", env.updateRoyaltyConfig(admin))

	if got := env.countRows(t, "SELECT count(*) FROM tenant_royalty_config WHERE tenant_id = $1", admin.Tenant.ID); got != 0 {
		t.Errorf("royalty configs = %d, want none saved", got)
	}
}
