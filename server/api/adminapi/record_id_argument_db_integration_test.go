package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Every RPC answers a record ID it cannot read the same way, whichever record
// it names, so a client needs one reading of the mistake.
func TestDBAdminRPCsRefuseAnUnreadableRecordIDOneWay(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "RECTENANT01", "record-id.example.com", "Record ID", "RECADMIN001", "admin@record-id.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	for _, rpc := range []struct {
		name  string
		field string
		call  func(id string) error
	}{
		{"GetAnnouncement", "announcement_id", func(id string) error {
			_, err := env.announcementClient().GetAnnouncement(ctx, &publiraadminv1.GetAnnouncementRequest{Tenant: tenant.tenantContext(), AnnouncementId: id})
			return err
		}},
		{"UpdateAnnouncement", "announcement_id", func(id string) error {
			_, err := env.announcementClient().UpdateAnnouncement(ctx, &publiraadminv1.UpdateAnnouncementRequest{Tenant: tenant.tenantContext(), AnnouncementId: id})
			return err
		}},
		{"DeleteAnnouncement", "announcement_id", func(id string) error {
			_, err := env.announcementClient().DeleteAnnouncement(ctx, &publiraadminv1.DeleteAnnouncementRequest{Tenant: tenant.tenantContext(), AnnouncementId: id})
			return err
		}},
		{"UnpinAnnouncement", "announcement_id", func(id string) error {
			_, err := env.announcementClient().UnpinAnnouncement(ctx, &publiraadminv1.UnpinAnnouncementRequest{Tenant: tenant.tenantContext(), AnnouncementId: id})
			return err
		}},
		{"MarkNotificationAsRead", "notification_id", func(id string) error {
			_, err := env.notificationClient().MarkNotificationAsRead(ctx, &publiraadminv1.MarkNotificationAsReadRequest{Tenant: tenant.tenantContext(), NotificationId: id})
			return err
		}},
		{"GetPage", "page_id", func(id string) error {
			_, err := env.pagesClient().GetPage(ctx, &publiraadminv1.GetPageRequest{Tenant: tenant.tenantContext(), PageId: id})
			return err
		}},
		{"GetVersion", "version_id", func(id string) error {
			_, err := env.pagesClient().GetVersion(ctx, &publiraadminv1.GetVersionRequest{Tenant: tenant.tenantContext(), PageId: tenant.Tenant.ID.String(), VersionId: id})
			return err
		}},
		{"RevokeAccessTicket", "access_ticket_id", func(id string) error {
			_, err := env.accessTicketClient().RevokeAccessTicket(ctx, &publiraadminv1.RevokeAccessTicketRequest{Tenant: tenant.tenantContext(), AccessTicketId: id})
			return err
		}},
		{"MarkContactMessageHandled", "contact_message_id", func(id string) error {
			_, err := env.contactClient().MarkContactMessageHandled(ctx, &publiraadminv1.MarkContactMessageHandledRequest{Tenant: tenant.tenantContext(), ContactMessageId: id})
			return err
		}},
		{"DeleteReaderIconPreset", "preset_id", func(id string) error {
			_, err := env.tenantSettingsClient().DeleteReaderIconPreset(ctx, &publiraadminv1.DeleteReaderIconPresetRequest{Tenant: tenant.tenantContext(), PresetId: id})
			return err
		}},
		{"ListPaymentReconciliationFindings", "reconciliation_id", func(id string) error {
			_, err := env.reconciliationClient().ListPaymentReconciliationFindings(ctx, &publiraadminv1.ListPaymentReconciliationFindingsRequest{Tenant: tenant.tenantContext(), ReconciliationId: id})
			return err
		}},
		{"ResolveCommentReport", "report_id", func(id string) error {
			_, err := env.commentClient().ResolveCommentReport(ctx, &publiraadminv1.ResolveCommentReportRequest{Tenant: tenant.tenantContext(), ReportId: id, Resolution: "resolved"})
			return err
		}},
		{"HideComment", "comment_id", func(id string) error {
			_, err := env.commentClient().HideComment(ctx, &publiraadminv1.HideCommentRequest{Tenant: tenant.tenantContext(), CommentId: id})
			return err
		}},
		{"SuspendReader", "reader_id", func(id string) error {
			_, err := env.userClient().SuspendReader(ctx, &publiraadminv1.SuspendReaderRequest{Tenant: tenant.tenantContext(), ReaderId: id})
			return err
		}},
		{"RemoveTenantMember", "user_id", func(id string) error {
			_, err := env.tenantMemberClient().RemoveTenantMember(ctx, &publiraadminv1.RemoveTenantMemberRequest{Tenant: tenant.tenantContext(), UserId: id})
			return err
		}},
		{"CancelTenantAdminInvitation", "invitation_id", func(id string) error {
			_, err := env.tenantMemberClient().CancelTenantAdminInvitation(ctx, &publiraadminv1.CancelTenantAdminInvitationRequest{Tenant: tenant.tenantContext(), InvitationId: id})
			return err
		}},
	} {
		for id, want := range map[string]string{
			"":           rpc.field + " is required",
			"not-a-uuid": rpc.field + " is not an identifier",
		} {
			err := rpc.call(id)
			if connect.CodeOf(err) != connect.CodeInvalidArgument || err.Error() != "invalid_argument: "+want {
				t.Errorf("%s with %q = %v, want invalid_argument: %s", rpc.name, id, err, want)
				continue
			}
			testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, rpc.field, "")
		}
	}
}

// An empty page ID names no page for a role, so only a malformed one is refused.
func TestDBUpdateTenantLegalPagesRefusesAMalformedPageID(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "RELTENANT01", "record-id-legal.example.com", "Record ID Legal", "RELADMIN001", "admin@record-id-legal.example.com")

	_, err := updateDBTenantLegalPages(env, tenant, "", "not-a-uuid")
	if err == nil || err.Error() != "invalid_argument: privacy_page_id is not an identifier" {
		t.Fatalf("UpdateTenantLegalPages with a malformed privacy page = %v, want invalid_argument: privacy_page_id is not an identifier", err)
	}
	testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "privacy_page_id", "")
}

// A key inside a list or a credit is named in the error, while the violation
// stays on the request field that holds it.
func TestParseNestedRecordIDNamesTheKeyAndBlamesTheField(t *testing.T) {
	t.Parallel()

	for id, want := range map[string]string{
		"":           "invalid_argument: creator_id is required",
		"not-a-uuid": "invalid_argument: creator_id is not an identifier",
	} {
		_, err := parseNestedRecordID(id, "creator_id", "creators")
		if err == nil || err.Error() != want {
			t.Fatalf("parseNestedRecordID(%q) = %v, want %s", id, err, want)
		}
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "creators", "")
	}
}
