package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// creatorLabelChangeAuditFixture is a tenant with an admin, a creator, and a
// label for the console's creator and label writes to change.
type creatorLabelChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	creator testutil.Creator
	label   testutil.Label
}

func newCreatorLabelChangeAuditFixture(t *testing.T) *creatorLabelChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	return &creatorLabelChangeAuditFixture{
		env:     env,
		admin:   admin,
		creator: env.PG.SeedCreator(t, admin.Tenant.ID, testutil.CreatorSeed{PublicID: "CREATOR01", Name: "Author A"}),
		label:   env.PG.SeedLabel(t, admin.Tenant.ID, testutil.LabelSeed{PublicID: "LABEL01", Name: "Label A"}),
	}
}

// changeAll creates a creator and a label and renames the fixture's, and
// answers each RPC's error by its name and the public ID of what each create
// made.
func (f *creatorLabelChangeAuditFixture) changeAll() (map[string]error, map[string]string) {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs := map[string]error{}
	created := map[string]string{}

	createdCreator, err := f.env.creatorClient().CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{Tenant: tenant, Name: "New author"})
	errs["CreateCreator"], created["CreateCreator"] = err, createdCreator.GetCreator().GetPublicId()
	_, errs["UpdateCreator"] = f.env.creatorClient().UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{Tenant: tenant, CreatorId: f.creator.ID.String(), Name: "Author A, renamed"})
	createdLabel, err := f.env.labelClient().CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{Tenant: tenant, Name: "New label"})
	errs["CreateLabel"], created["CreateLabel"] = err, createdLabel.GetLabel().GetPublicId()
	_, errs["UpdateLabel"] = f.env.labelClient().UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{Tenant: tenant, LabelId: f.label.ID.String(), Name: "Label A, renamed"})
	return errs, created
}

// Every creator and label write lands its entry with nothing from the
// recorder.
func TestDBCreatorAndLabelWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newCreatorLabelChangeAuditFixture(t)
	errs, created := f.changeAll()
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "creator_created", created["CreateCreator"])
	f.env.wantChangeAuditEntry(t, f.admin, "creator_updated", f.creator.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "label_created", created["CreateLabel"])
	f.env.wantChangeAuditEntry(t, f.admin, "label_updated", f.label.PublicID)
}

// A creator or label write whose entry cannot be written changes nothing.
func TestDBCreatorAndLabelWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newCreatorLabelChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	errs, _ := f.changeAll()
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM creators WHERE tenant_id = $1", []any{f.admin.Tenant.ID}, 1},
		{"SELECT count(*) FROM creators WHERE id = $1 AND name = $2", []any{f.creator.ID, f.creator.Name}, 1},
		{"SELECT count(*) FROM labels WHERE tenant_id = $1", []any{f.admin.Tenant.ID}, 1},
		{"SELECT count(*) FROM labels WHERE id = $1 AND name = $2", []any{f.label.ID, f.label.Name}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
