package platformapi

import (
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBGetDashboardSummaryNamesEachEventTarget(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")

	client := publirasplatformv1connect.NewPlatformDashboardServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetDashboardSummary(testutil.WithBearer(t.Context(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetDashboardSummaryRequest{})
	if err != nil {
		t.Fatalf("GetDashboardSummary: %v", err)
	}

	type eventKey struct{ eventType, target string }
	got := make(map[eventKey]string, len(resp.RecentEvents))
	for _, event := range resp.RecentEvents {
		got[eventKey{event.EventType, event.Target}] = event.TargetName
	}
	want := map[eventKey]string{
		{"tenant_created", "TENANT000001"}:           "Readers",
		{"operator_role_granted", operator.PublicID}: "Platform Operator",
		{"end_user_created", reader.PublicID}:        "Reader One",
	}
	for key, name := range want {
		if got[key] != name {
			t.Errorf("target_name of %s %s = %q, want %q (events: %v)", key.eventType, key.target, got[key], name, got)
		}
	}
}

// A tenant marked for deletion stays suspended until the worker erases it, but
// the dashboard counts it in the total alone, as the Tenants list's suspended
// filter leaves it out.
func TestDBGetDashboardSummaryLeavesDeletingTenantsOutOfSuspended(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	seedTenant(t, pg, "TENANT000001", "active.example.com", "Active")
	suspendedID := seedTenant(t, pg, "TENANT000002", "suspended.example.com", "Suspended")
	deletingID := seedTenant(t, pg, "TENANT000003", "deleting.example.com", "Deleting")

	queries := dbmodels.New(pg.DB)
	for _, id := range []uuid.UUID{suspendedID, deletingID} {
		if _, err := queries.UpdateTenantStatus(t.Context(), dbmodels.UpdateTenantStatusParams{ID: id, Status: "suspended"}); err != nil {
			t.Fatalf("UpdateTenantStatus: %v", err)
		}
	}
	if _, err := queries.MarkTenantForDeletion(t.Context(), deletingID); err != nil {
		t.Fatalf("MarkTenantForDeletion: %v", err)
	}

	client := publirasplatformv1connect.NewPlatformDashboardServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetDashboardSummary(testutil.WithBearer(t.Context(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetDashboardSummaryRequest{})
	if err != nil {
		t.Fatalf("GetDashboardSummary: %v", err)
	}
	if resp.TotalTenants != 3 || resp.ActiveTenants != 1 || resp.SuspendedTenants != 1 {
		t.Fatalf("total, active, suspended tenants = %d, %d, %d, want 3, 1, 1", resp.TotalTenants, resp.ActiveTenants, resp.SuspendedTenants)
	}
}
