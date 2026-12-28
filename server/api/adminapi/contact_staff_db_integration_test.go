package adminapi

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) listContactMessages(t *testing.T, tenant adminDBTenant, status string, limit int32, token string) *publiraadminv1.ListContactMessagesResponse {
	t.Helper()

	res, err := e.contactClient().ListContactMessages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListContactMessagesRequest{
		Tenant: tenant.tenantContext(),
		Status: status,
		Limit:  limit,
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListContactMessages(%q): %v", status, err)
	}
	return res
}

func (e *adminDBEnv) assignContactMessage(tenant adminDBTenant, messageID, assigneeUserID string) (*publiraadminv1.ContactMessage, error) {
	res, err := e.contactClient().AssignContactMessage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AssignContactMessageRequest{
		Tenant:           tenant.tenantContext(),
		ContactMessageId: messageID,
		AssigneeUserId:   assigneeUserID,
	})
	if err != nil {
		return nil, err
	}
	return res.Message, nil
}

func (e *adminDBEnv) updateContactMessageStaffNote(tenant adminDBTenant, messageID, note string) (*publiraadminv1.ContactMessage, error) {
	res, err := e.contactClient().UpdateContactMessageStaffNote(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateContactMessageStaffNoteRequest{
		Tenant:           tenant.tenantContext(),
		ContactMessageId: messageID,
		StaffNote:        note,
	})
	if err != nil {
		return nil, err
	}
	return res.Message, nil
}

func (e *adminDBEnv) markContactMessageHandled(tenant adminDBTenant, messageID string, handled bool) (*publiraadminv1.ContactMessage, error) {
	res, err := e.contactClient().MarkContactMessageHandled(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.MarkContactMessageHandledRequest{
		Tenant:           tenant.tenantContext(),
		ContactMessageId: messageID,
		Handled:          handled,
	})
	if err != nil {
		return nil, err
	}
	return res.Message, nil
}

// mustMarkContactMessageHandled is markContactMessageHandled for a call the
// test expects to succeed.
func (e *adminDBEnv) mustMarkContactMessageHandled(t *testing.T, tenant adminDBTenant, messageID string, handled bool) *publiraadminv1.ContactMessage {
	t.Helper()

	message, err := e.markContactMessageHandled(tenant, messageID, handled)
	if err != nil {
		t.Fatalf("MarkContactMessageHandled(%t): %v", handled, err)
	}
	return message
}

func (e *adminDBEnv) storedContactMessageAssignee(t *testing.T, messageID string) uuid.NullUUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var assignee uuid.NullUUID
	if err := e.PG.DB.QueryRowContext(ctx, `SELECT assigned_to FROM contact_messages WHERE id = $1`, messageID).Scan(&assignee); err != nil {
		t.Fatalf("read assigned_to: %v", err)
	}
	return assignee
}

func assertContactMessageAssignee(t *testing.T, message *publiraadminv1.ContactMessage, want testutil.TenantUser) {
	t.Helper()

	if message.AssigneeUserId != want.ID.String() || message.AssigneePublicId != want.PublicID || message.AssigneeName != want.Name {
		t.Errorf("assignee = (%q, %q, %q), want (%q, %q, %q)",
			message.AssigneeUserId, message.AssigneePublicId, message.AssigneeName,
			want.ID.String(), want.PublicID, want.Name)
	}
}

func assertContactMessageUnassigned(t *testing.T, message *publiraadminv1.ContactMessage) {
	t.Helper()

	if message.AssigneeUserId != "" || message.AssigneePublicId != "" || message.AssigneeName != "" {
		t.Errorf("assignee = (%q, %q, %q), want none", message.AssigneeUserId, message.AssigneePublicId, message.AssigneeName)
	}
}

func TestDBContactMessageIsMarkedHandledAndPutBack(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT7", "contact7.example.com", "Aoto Press", "CONTACTSTF7", "staff@contact7.example.com")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG7", sql.NullString{})

	if listed := env.listContactMessages(t, tenant, "unhandled", 20, "").Messages; len(listed) != 1 || listed[0].Id != messageID {
		t.Fatalf("the unhandled list = %+v, want the message %s", listed, messageID)
	}

	marked := env.mustMarkContactMessageHandled(t, tenant, messageID, true)
	if marked.HandledAt == "" {
		t.Fatal("the message was marked handled and carries no handled time")
	}

	// A second press is not a second handling, so the recorded time stands.
	if again := env.mustMarkContactMessageHandled(t, tenant, messageID, true); again.HandledAt != marked.HandledAt {
		t.Errorf("handled_at moved from %q to %q", marked.HandledAt, again.HandledAt)
	}

	if len(env.listContactMessages(t, tenant, "unhandled", 20, "").Messages) != 0 {
		t.Error("a handled message is still in the unhandled list")
	}
	if len(env.listContactMessages(t, tenant, "handled", 20, "").Messages) != 1 {
		t.Error("a handled message is not in the handled list")
	}

	if reopened := env.mustMarkContactMessageHandled(t, tenant, messageID, false); reopened.HandledAt != "" {
		t.Errorf("a reopened message still carries handled_at = %q", reopened.HandledAt)
	}
	if len(env.listContactMessages(t, tenant, "unhandled", 20, "").Messages) != 1 {
		t.Error("a reopened message is not back in the unhandled list")
	}

	if _, err := env.markContactMessageHandled(tenant, "not-a-uuid", true); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("MarkContactMessageHandled with a malformed contact_message_id = %v, want invalid_argument", err)
	}
}

func TestDBContactMessageIsReadableOneAtATime(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT8", "contact8.example.com", "Aoto Press", "CONTACTSTF8", "staff@contact8.example.com")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG8", sql.NullString{String: "A question", Valid: true})
	env.seedContactMessage(t, tenant, "CONTACTMSG8B", sql.NullString{String: "Another question", Valid: true})

	if got := env.getContactMessage(t, tenant, "CONTACTMSG8"); got.Id != messageID || got.Subject != "A question" {
		t.Errorf("GetContactMessage = (%q, %q), want the message %s", got.Id, got.Subject, messageID)
	}

	_, err := env.contactClient().GetContactMessage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetContactMessageRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: "NOSUCHMSG01",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetContactMessage of a message that does not exist = %v, want not_found", err)
	}
}

// A message belongs to the tenant it was sent to, and to no other.
func TestDBContactMessageStaysOnItsOwnTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "CONTACTSTFA", "staff@tenant-a.example.com")
	second := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "CONTACTSTFB", "staff@tenant-b.example.com")
	messageID := env.seedContactMessage(t, first, "CONTACTMSGA", sql.NullString{})

	if listed := env.listContactMessages(t, second, "", 20, "").Messages; len(listed) != 0 {
		t.Errorf("the other tenant listed %d of these messages", len(listed))
	}
	_, err := env.contactClient().GetContactMessage(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.GetContactMessageRequest{
		Tenant:   second.tenantContext(),
		PublicId: "CONTACTMSGA",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetContactMessage across tenants = %v, want not_found", err)
	}
	if _, err := env.markContactMessageHandled(second, messageID, true); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("MarkContactMessageHandled across tenants = %v, want not_found", err)
	}
}

func TestDBContactMessageIsAssignedReassignedAndCleared(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT9", "contact9.example.com", "Aoto Press", "CONTACTSTF9A", "first@contact9.example.com")
	first := tenant.User
	second := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "CONTACTSTF9B", "second@contact9.example.com", "Mio Sato")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG9", sql.NullString{})
	assertContactMessageUnassigned(t, env.getContactMessage(t, tenant, "CONTACTMSG9"))

	assigned, err := env.assignContactMessage(tenant, messageID, first.ID.String())
	if err != nil {
		t.Fatalf("AssignContactMessage to the caller: %v", err)
	}
	assertContactMessageAssignee(t, assigned, first)

	reassigned, err := env.assignContactMessage(tenant, messageID, second.ID.String())
	if err != nil {
		t.Fatalf("AssignContactMessage to another member of staff: %v", err)
	}
	assertContactMessageAssignee(t, reassigned, second)

	// The list and the single read carry the assignee as the answer did.
	assertContactMessageAssignee(t, env.listContactMessages(t, tenant, "", 20, "").Messages[0], second)
	assertContactMessageAssignee(t, env.getContactMessage(t, tenant, "CONTACTMSG9"), second)

	// Handling and reopening are the handled flag's business and leave the
	// assignee where it is, though somebody else did the handling.
	assertContactMessageAssignee(t, env.mustMarkContactMessageHandled(t, tenant, messageID, true), second)
	assertContactMessageAssignee(t, env.mustMarkContactMessageHandled(t, tenant, messageID, false), second)

	cleared, err := env.assignContactMessage(tenant, messageID, "")
	if err != nil {
		t.Fatalf("AssignContactMessage to nobody: %v", err)
	}
	assertContactMessageUnassigned(t, cleared)
	if stored := env.storedContactMessageAssignee(t, messageID); stored.Valid {
		t.Errorf("assigned_to = %s after the assignment was cleared", stored.UUID)
	}

	// Clearing what is already clear is the same statement made again.
	if _, err := env.assignContactMessage(tenant, messageID, ""); err != nil {
		t.Fatalf("AssignContactMessage to nobody twice: %v", err)
	}
}

// Only an account that can open the inbox can be handed a message from it.
func TestDBContactMessageRefusesAnAssigneeWhoCannotWorkTheInbox(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "CONTACTSTF10", "staff@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "CONTACTOTH10", "staff@tenant-b.example.com")
	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "CONTACTRDR10", "reader@tenant-a.example.com", "Rin Amagai")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "CONTACTEDT10", "editor@tenant-a.example.com", "Editor", auth.RoleTenantEditor)
	suspended := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "CONTACTSUS10", "suspended@tenant-a.example.com", "Suspended")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, suspended.ID); err != nil {
		t.Fatalf("suspend the account: %v", err)
	}
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG10", sql.NullString{})

	for _, testCase := range []struct {
		name     string
		assignee string
	}{
		{name: "a reader", assignee: reader.ID.String()},
		{name: "an editor, who cannot open the inbox", assignee: editor.ID.String()},
		{name: "a suspended tenant_admin", assignee: suspended.ID.String()},
		{name: "another tenant's tenant_admin", assignee: other.User.ID.String()},
		{name: "an account that does not exist", assignee: uuid.Must(uuid.NewV7()).String()},
		{name: "a public ID in place of the user ID", assignee: tenant.User.PublicID},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := env.assignContactMessage(tenant, messageID, testCase.assignee)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("AssignContactMessage = %v, want invalid_argument", err)
			}
		})
	}

	if stored := env.storedContactMessageAssignee(t, messageID); stored.Valid {
		t.Errorf("a refused assignment stored assigned_to = %s", stored.UUID)
	}
}

// The assignee's account going away leaves the message where it was, waiting
// for somebody else.
func TestDBContactMessageOutlivesItsAssigneesAccount(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT11", "contact11.example.com", "Aoto Press", "CONTACTSTF11", "staff@contact11.example.com")
	leaving := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "CONTACTLVG11", "leaving@contact11.example.com", "Leaving")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG11", sql.NullString{})
	if _, err := env.assignContactMessage(tenant, messageID, leaving.ID.String()); err != nil {
		t.Fatalf("AssignContactMessage: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, leaving.ID); err != nil {
		t.Fatalf("delete the assignee's account: %v", err)
	}

	listed := env.listContactMessages(t, tenant, "", 20, "").Messages
	if len(listed) != 1 || listed[0].Id != messageID {
		t.Fatalf("the inbox lists %d messages after the assignee's account was deleted, want the one", len(listed))
	}
	assertContactMessageUnassigned(t, listed[0])
	if stored := env.storedContactMessageAssignee(t, messageID); stored.Valid {
		t.Errorf("assigned_to = %s names a deleted account", stored.UUID)
	}
}

func TestDBContactMessageStaffNoteIsSavedEditedAndCleared(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT12", "contact12.example.com", "Aoto Press", "CONTACTSTF12", "staff@contact12.example.com")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG12", sql.NullString{})
	if note := env.getContactMessage(t, tenant, "CONTACTMSG12").StaffNote; note != "" {
		t.Fatalf("a new message carries staff_note = %q", note)
	}

	saved, err := env.updateContactMessageStaffNote(tenant, messageID, "  Asked the reader for their device.  ")
	if err != nil {
		t.Fatalf("UpdateContactMessageStaffNote: %v", err)
	}
	if saved.StaffNote != "Asked the reader for their device." {
		t.Errorf("staff_note = %q, want the note trimmed", saved.StaffNote)
	}

	edited, err := env.updateContactMessageStaffNote(tenant, messageID, "The reader uses an old tablet.")
	if err != nil {
		t.Fatalf("UpdateContactMessageStaffNote to edit: %v", err)
	}
	if edited.StaffNote != "The reader uses an old tablet." {
		t.Errorf("staff_note = %q after an edit", edited.StaffNote)
	}
	if listed := env.listContactMessages(t, tenant, "", 20, "").Messages[0]; listed.StaffNote != edited.StaffNote {
		t.Errorf("the list carries staff_note = %q, want %q", listed.StaffNote, edited.StaffNote)
	}

	// The limit counts characters, so a note in any script may be as long.
	longest := strings.Repeat("あ", 4000)
	if _, err := env.updateContactMessageStaffNote(tenant, messageID, longest); err != nil {
		t.Fatalf("UpdateContactMessageStaffNote at the limit: %v", err)
	}
	if _, err := env.updateContactMessageStaffNote(tenant, messageID, longest+"あ"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateContactMessageStaffNote past the limit = %v, want invalid_argument", err)
	}

	cleared, err := env.updateContactMessageStaffNote(tenant, messageID, "   ")
	if err != nil {
		t.Fatalf("UpdateContactMessageStaffNote to clear: %v", err)
	}
	if cleared.StaffNote != "" {
		t.Errorf("staff_note = %q after it was cleared", cleared.StaffNote)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var stored sql.NullString
	if err := env.PG.DB.QueryRowContext(ctx, `SELECT staff_note FROM contact_messages WHERE id = $1`, messageID).Scan(&stored); err != nil {
		t.Fatalf("read staff_note: %v", err)
	}
	if stored.Valid {
		t.Errorf("a cleared note is stored as %q rather than NULL", stored.String)
	}
}

// The inbox is a tenant_admin's, and so are the two things staff write on a
// message in it.
func TestDBContactMessageStaffFieldsRequireATenantAdmin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT13", "contact13.example.com", "Aoto Press", "CONTACTSTF13", "staff@contact13.example.com")
	editor := tenant.as(env.PG.SeedTenantUser(t, tenant.Tenant.ID, "CONTACTEDT13", "editor@contact13.example.com", "Editor", auth.RoleTenantEditor))
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG13", sql.NullString{})

	if _, err := env.assignContactMessage(editor, messageID, editor.User.ID.String()); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("AssignContactMessage as an editor = %v, want permission_denied", err)
	}
	if _, err := env.updateContactMessageStaffNote(editor, messageID, "A note."); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("UpdateContactMessageStaffNote as an editor = %v, want permission_denied", err)
	}
}

func TestDBContactMessageStaffFieldsStayOnTheirOwnTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "CONTACTSTFA", "staff@tenant-a.example.com")
	second := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "CONTACTSTFB", "staff@tenant-b.example.com")
	messageID := env.seedContactMessage(t, first, "CONTACTMSG14", sql.NullString{})

	if _, err := env.assignContactMessage(second, messageID, second.User.ID.String()); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("AssignContactMessage across tenants = %v, want not_found", err)
	}
	if _, err := env.updateContactMessageStaffNote(second, messageID, "A note."); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("UpdateContactMessageStaffNote across tenants = %v, want not_found", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var assignee uuid.NullUUID
	var note sql.NullString
	if err := env.PG.DB.QueryRowContext(ctx, `SELECT assigned_to, staff_note FROM contact_messages WHERE id = $1`, messageID).Scan(&assignee, &note); err != nil {
		t.Fatalf("read the message: %v", err)
	}
	if assignee.Valid || note.Valid {
		t.Errorf("another tenant wrote assigned_to = %v, staff_note = %v", assignee, note)
	}
}

var contactMessageStatuses = []string{contactMessageStatusUnhandled, contactMessageStatusInProgress, contactMessageStatusHandled}

// assertContactMessageStatus checks where a message stands from every side the
// console reads it: the answer an action returned, the single read, and the
// inbox, where it lists under its own status's filter and under no other.
func (e *adminDBEnv) assertContactMessageStatus(t *testing.T, tenant adminDBTenant, answer *publiraadminv1.ContactMessage, want string) {
	t.Helper()

	if answer.Status != want {
		t.Errorf("the answer carries status = %q, want %q", answer.Status, want)
	}
	if got := e.getContactMessage(t, tenant, answer.PublicId); got.Status != want {
		t.Errorf("GetContactMessage carries status = %q, want %q", got.Status, want)
	}

	for _, filter := range append([]string{""}, contactMessageStatuses...) {
		var listed *publiraadminv1.ContactMessage
		for _, message := range e.listContactMessages(t, tenant, filter, 100, "").Messages {
			if message.Id == answer.Id {
				listed = message
			}
			if filter != "" && message.Status != filter {
				t.Errorf("ListContactMessages(%q) lists %s with status = %q", filter, message.PublicId, message.Status)
			}
		}
		switch {
		case filter == "" || filter == want:
			if listed == nil {
				t.Errorf("ListContactMessages(%q) leaves out a message whose status is %q", filter, want)
			} else if listed.Status != want {
				t.Errorf("ListContactMessages(%q) carries status = %q, want %q", filter, listed.Status, want)
			}
		case listed != nil:
			t.Errorf("ListContactMessages(%q) lists a message whose status is %q", filter, want)
		}
	}
}

func (e *adminDBEnv) storedContactMessageHandler(t *testing.T, messageID string) uuid.NullUUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var handler uuid.NullUUID
	if err := e.PG.DB.QueryRowContext(ctx, `SELECT handled_by FROM contact_messages WHERE id = $1`, messageID).Scan(&handler); err != nil {
		t.Fatalf("read handled_by: %v", err)
	}
	return handler
}

// The status is derived from the handled flag and the assignee together, so
// every way either one changes moves the message between the three filters.
func TestDBContactMessageStatusFollowsHandlingAndAssignment(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT14", "contact14.example.com", "Aoto Press", "CONTACTST14A", "first@contact14.example.com")
	first := tenant.User
	second := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "CONTACTST14B", "second@contact14.example.com", "Mio Sato")
	messageID := env.seedContactMessage(t, tenant, "CONTACTMSG15", sql.NullString{})
	env.assertContactMessageStatus(t, tenant, env.getContactMessage(t, tenant, "CONTACTMSG15"), "unhandled")

	assigned, err := env.assignContactMessage(tenant, messageID, first.ID.String())
	if err != nil {
		t.Fatalf("AssignContactMessage: %v", err)
	}
	env.assertContactMessageStatus(t, tenant, assigned, "in_progress")

	reassigned, err := env.assignContactMessage(tenant, messageID, second.ID.String())
	if err != nil {
		t.Fatalf("AssignContactMessage to another member of staff: %v", err)
	}
	env.assertContactMessageStatus(t, tenant, reassigned, "in_progress")

	// The first member of staff completes a message the second one owns: the
	// row records each of them in its own column.
	handled := env.mustMarkContactMessageHandled(t, tenant, messageID, true)
	env.assertContactMessageStatus(t, tenant, handled, "handled")
	assertContactMessageAssignee(t, handled, second)
	if stored := env.storedContactMessageHandler(t, messageID); stored.UUID != first.ID {
		t.Errorf("handled_by = %v, want the member of staff who marked it, %s", stored, first.ID)
	}
	if stored := env.storedContactMessageAssignee(t, messageID); stored.UUID != second.ID {
		t.Errorf("assigned_to = %v after the message was handled, want %s", stored, second.ID)
	}

	// Reopening keeps the assignee, so the message is somebody's work again
	// rather than back in the untouched queue.
	reopened := env.mustMarkContactMessageHandled(t, tenant, messageID, false)
	env.assertContactMessageStatus(t, tenant, reopened, "in_progress")
	assertContactMessageAssignee(t, reopened, second)

	cleared, err := env.assignContactMessage(tenant, messageID, "")
	if err != nil {
		t.Fatalf("AssignContactMessage to nobody: %v", err)
	}
	env.assertContactMessageStatus(t, tenant, cleared, "unhandled")

	// A message nobody owns is handled all the same, and reopening it with
	// nobody assigned puts it back in the untouched queue.
	env.assertContactMessageStatus(t, tenant, env.mustMarkContactMessageHandled(t, tenant, messageID, true), "handled")
	env.assertContactMessageStatus(t, tenant, env.mustMarkContactMessageHandled(t, tenant, messageID, false), "unhandled")

	// Assigning a handled message leaves it handled.
	env.mustMarkContactMessageHandled(t, tenant, messageID, true)
	assignedAfterHandling, err := env.assignContactMessage(tenant, messageID, first.ID.String())
	if err != nil {
		t.Fatalf("AssignContactMessage on a handled message: %v", err)
	}
	env.assertContactMessageStatus(t, tenant, assignedAfterHandling, "handled")
}

// The two halves of the queue page apart: a page of one filter is filled with
// that filter's messages, not cut short by the other half's.
func TestDBContactMessageStatusFiltersPageIndependently(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT15", "contact15.example.com", "Aoto Press", "CONTACTSTF15", "staff@contact15.example.com")

	// Six messages: the newest is handled, and behind it assigned ones
	// alternate with untouched ones, so neither half of the queue is a run the
	// other could hide behind a page boundary.
	for i := range 6 {
		env.seedContactMessage(t, tenant, fmt.Sprintf("CONTACTPAGE%d", i), sql.NullString{})
	}
	all := env.listContactMessages(t, tenant, "", 20, "").Messages
	if len(all) != 6 {
		t.Fatalf("the inbox lists %d messages, want 6", len(all))
	}
	want := map[string][]string{}
	for i, message := range all {
		switch {
		case i == 0:
			env.mustMarkContactMessageHandled(t, tenant, message.Id, true)
			want["handled"] = append(want["handled"], message.Id)
		case i%2 == 1:
			if _, err := env.assignContactMessage(tenant, message.Id, tenant.User.ID.String()); err != nil {
				t.Fatalf("AssignContactMessage: %v", err)
			}
			want["in_progress"] = append(want["in_progress"], message.Id)
		default:
			want["unhandled"] = append(want["unhandled"], message.Id)
		}
	}

	for _, status := range contactMessageStatuses {
		var got []string
		token := ""
		for {
			page := env.listContactMessages(t, tenant, status, 1, token)
			for _, message := range page.Messages {
				got = append(got, message.Id)
			}
			if page.NextToken == "" {
				break
			}
			token = page.NextToken
		}
		if strings.Join(got, ",") != strings.Join(want[status], ",") {
			t.Errorf("paging ListContactMessages(%q) one at a time = %v, want %v", status, got, want[status])
		}
	}
}

func TestDBContactMessageStatusFilterRefusesAnUnknownState(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "CONTACT16", "contact16.example.com", "Aoto Press", "CONTACTSTF16", "staff@contact16.example.com")

	_, err := env.contactClient().ListContactMessages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListContactMessagesRequest{
		Tenant: tenant.tenantContext(),
		Status: "assigned",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListContactMessages(%q) = %v, want invalid_argument", "assigned", err)
	}
}
