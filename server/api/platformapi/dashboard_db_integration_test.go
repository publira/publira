package platformapi

import (
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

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
