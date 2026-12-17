package adminapi

import (
	"context"
	"database/sql"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// contactChangeAuditFixture is a tenant with an admin, a colleague to assign
// a message to, and one message for each change the inbox makes: one to mark
// handled, one to assign, one to note, and one to answer.
type contactChangeAuditFixture struct {
	env       *adminDBEnv
	admin     adminDBTenant
	colleague testutil.TenantUser
	handled   string
	assigned  string
	noted     string
	answered  string
}

func newContactChangeAuditFixture(t *testing.T) *contactChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "CNTAUDIT", "contact-audit.example.com", "Contact Audit", "CNTADMIN01", "admin@contact-audit.example.com")
	return &contactChangeAuditFixture{
		env:       env,
		admin:     admin,
		colleague: env.PG.SeedTenantAdmin(t, admin.Tenant.ID, "CNTCOLLEAG", "colleague@contact-audit.example.com", "Colleague"),
		handled:   env.seedContactMessage(t, admin, "CNTHANDLED", sql.NullString{}),
		assigned:  env.seedContactMessage(t, admin, "CNTASSIGNE", sql.NullString{}),
		noted:     env.seedContactMessage(t, admin, "CNTNOTED01", sql.NullString{}),
		answered:  env.seedContactMessage(t, admin, "CNTANSWERE", sql.NullString{}),
	}
}

// changeAll makes each change to the inbox and answers each RPC's error by
// its name.
func (f *contactChangeAuditFixture) changeAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.contactClient()
	errs := map[string]error{}
	_, errs["MarkContactMessageHandled"] = client.MarkContactMessageHandled(ctx, &publiraadminv1.MarkContactMessageHandledRequest{Tenant: tenant, ContactMessageId: f.handled, Handled: true})
	_, errs["AssignContactMessage"] = client.AssignContactMessage(ctx, &publiraadminv1.AssignContactMessageRequest{Tenant: tenant, ContactMessageId: f.assigned, AssigneeUserId: f.colleague.ID.String()})
	_, errs["UpdateContactMessageStaffNote"] = client.UpdateContactMessageStaffNote(ctx, &publiraadminv1.UpdateContactMessageStaffNoteRequest{Tenant: tenant, ContactMessageId: f.noted, StaffNote: "Asked the reader for the order number."})
	_, errs["ReplyToContactMessage"] = client.ReplyToContactMessage(ctx, &publiraadminv1.ReplyToContactMessageRequest{Tenant: tenant, ContactMessageId: f.answered, Body: "We have corrected it."})
	return errs
}

// Every change to the inbox lands its entry with nothing from the recorder.
func TestDBContactMessageChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newContactChangeAuditFixture(t)
	for name, err := range f.changeAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "contact_message_handled", "CNTHANDLED")
	f.env.wantChangeAuditEntry(t, f.admin, "contact_message_assigned", "CNTASSIGNE")
	f.env.wantChangeAuditEntry(t, f.admin, "contact_message_staff_note_updated", "CNTNOTED01")
	f.env.wantChangeAuditEntry(t, f.admin, "contact_message_replied", "CNTANSWERE")
}

// A change to the inbox whose entry cannot be written changes nothing, and
// an answer whose entry cannot be written is neither stored nor mailed.
func TestDBContactMessageChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newContactChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.changeAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		id    string
	}{
		{"SELECT count(*) FROM contact_messages WHERE id = $1 AND handled_at IS NOT NULL", f.handled},
		{"SELECT count(*) FROM contact_messages WHERE id = $1 AND assigned_to IS NOT NULL", f.assigned},
		{"SELECT count(*) FROM contact_messages WHERE id = $1 AND staff_note IS NOT NULL", f.noted},
		{"SELECT count(*) FROM contact_messages WHERE id = $1 AND handled_at IS NOT NULL", f.answered},
		{"SELECT count(*) FROM contact_message_entries WHERE contact_message_id = $1", f.answered},
	} {
		if got := f.env.countRows(t, row.query, row.id); got != 0 {
			t.Errorf("%s = %d, want the change rolled back", row.query, got)
		}
	}
	if events := f.env.storedReplyEmailEvents(t, f.admin); len(events) != 0 {
		t.Errorf("reply email events = %d, want none", len(events))
	}
}
