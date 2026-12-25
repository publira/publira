package outbox

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// An alert about an episode's comments is filed for every active member of the
// tenant's staff, whichever role they hold, and for nobody else.
func TestStaffCommentNotificationReachesEveryActiveStaffMemberInTheDatabase(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STAFFCMT0001", "staff-comment.example.com", "Staff Comment Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIES000001", Title: "Seed Series", Published: true})
	pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODE00001",
		Title:    "Episode Three",
		Status:   testutil.EpisodeStatusPublished,
	})

	want := map[uuid.UUID]string{
		pg.SeedTenantAdmin(t, tenant.ID, "STAFFCMTADM1", "admin@staff-comment.example.com", "Admin").ID:                      "admin",
		pg.SeedTenantUser(t, tenant.ID, "STAFFCMTEDT1", "editor@staff-comment.example.com", "Editor", "tenant_editor").ID:    "editor",
		pg.SeedTenantUser(t, tenant.ID, "STAFFCMTAUD1", "auditor@staff-comment.example.com", "Auditor", "tenant_auditor").ID: "auditor",
	}
	suspended := pg.SeedTenantAdmin(t, tenant.ID, "STAFFCMTSUS1", "suspended@staff-comment.example.com", "Suspended")
	pg.SetUserStatus(t, suspended.ID, "suspended")
	inactive := pg.SeedTenantUser(t, tenant.ID, "STAFFCMTINA1", "inactive@staff-comment.example.com", "Inactive", "tenant_editor")
	pg.SetUserStatus(t, inactive.ID, "inactive")
	pg.SeedEndUser(t, tenant.ID, "STAFFCMTRDR1", "reader@staff-comment.example.com", "Reader")

	cfg := StaffNotificationHandlerConfig{DB: pg.DB}
	for _, tt := range []struct {
		eventType        string
		notificationType string
		handler          Handler
	}{
		{EventTypeCommentAwaitingApprovalNotification, NotificationTypeCommentAwaitingApproval, NewCommentAwaitingApprovalNotificationHandler(cfg)},
		{EventTypeCommentReportedNotification, NotificationTypeCommentReported, NewCommentReportedNotificationHandler(cfg)},
	} {
		t.Run(tt.notificationType, func(t *testing.T) {
			if err := tt.handler(ctx, staffCommentEvent(t, tenant.ID, tt.eventType)); err != nil {
				t.Fatalf("handler: %v", err)
			}

			rows, err := pg.DB.QueryContext(ctx,
				"SELECT user_id FROM notifications WHERE tenant_id = $1 AND notification_type = $2", tenant.ID, tt.notificationType)
			if err != nil {
				t.Fatalf("list notifications: %v", err)
			}
			defer rows.Close() //nolint:errcheck
			got := map[uuid.UUID]bool{}
			for rows.Next() {
				var userID uuid.UUID
				if err := rows.Scan(&userID); err != nil {
					t.Fatalf("scan notification: %v", err)
				}
				if _, ok := want[userID]; !ok {
					t.Errorf("notified %s, who is not active staff", userID)
				}
				got[userID] = true
			}
			if err := rows.Err(); err != nil {
				t.Fatalf("read notifications: %v", err)
			}
			for userID, role := range want {
				if !got[userID] {
					t.Errorf("missing notification for the %s", role)
				}
			}
		})
	}
}
