package platformapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBCreateTenantAdminInvitationCommitsOutboxEventWithoutSMTP(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenantID := seedTenant(t, pg, "OUTBOXAPI001", "outbox-api.example.com", "Outbox API Tenant")
	queries := dbmodels.New(pg.DB)
	server := &platformServer{queries: queries, db: pg.DB, logger: slog.Default(), mail: openMailGuard()}
	operator := pg.SeedPlatformOperator(t, "OUTBOXOPS001", "operator@platform.example.com", "Operator")
	ctx := context.WithValue(context.Background(), platformActorContextKey{}, platformActor{UserID: operator.ID, Role: operator.Role})

	response, err := server.CreateTenantAdminInvitation(ctx, &publiraplatformv1.CreateTenantAdminInvitationRequest{
		TenantId: tenantID.String(),
		Email:    "admin@example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenantAdminInvitation: %v", err)
	}
	if response.Invitation == nil {
		t.Fatal("invitation is nil")
	}

	invitationID, err := uuid.Parse(response.Invitation.Id)
	if err != nil {
		t.Fatalf("parse invitation id: %v", err)
	}
	var eventType, idempotencyKey string
	var payload []byte
	if err := pg.DB.QueryRowContext(context.Background(), `
		SELECT event_type, payload, idempotency_key
		FROM outbox_events
		WHERE tenant_id = $1
	`, tenantID).Scan(&eventType, &payload, &idempotencyKey); err != nil {
		t.Fatalf("load outbox event: %v", err)
	}
	if eventType != outbox.EventTypeTenantAdminInvitationEmail {
		t.Fatalf("event type = %q, want %q", eventType, outbox.EventTypeTenantAdminInvitationEmail)
	}
	var body outbox.TenantAdminInvitationPayload
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode outbox payload: %v", err)
	}
	if body.TenantID != tenantID.String() || body.InvitationID != invitationID.String() || body.Token == "" {
		t.Fatalf("outbox payload = %+v, want tenant and invitation IDs plus token", body)
	}
	if !strings.HasPrefix(idempotencyKey, "tenant_admin_invitation_email:"+invitationID.String()+":") {
		t.Fatalf("idempotency key = %q", idempotencyKey)
	}
}
