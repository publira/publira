package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An access ticket opens a paid episode for free, so IssueAccessTicket refuses
// a reader or an episode of another tenant as if it did not exist, and a
// reader who may not sign in, and leaves neither a ticket nor an audit entry
// behind any of them.
func TestDBIssueAccessTicketRefusals(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	seriesClient := env.seriesClient()
	episodeID := env.episodeID(t, createDBEpisode(t, seriesClient, tenant, createDBSeries(t, seriesClient, tenant, "Ticket Series"), "Chapter One"))
	otherEpisodeID := env.episodeID(t, createDBEpisode(t, seriesClient, other, createDBSeries(t, seriesClient, other, "Elsewhere"), "Chapter One"))

	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "ENDUSERA0001", "reader@tenant-a.example.com", "Reader")
	otherReader := env.PG.SeedEndUser(t, other.Tenant.ID, "ENDUSERB0001", "reader@tenant-b.example.com", "Reader")
	suspended := env.PG.SeedEndUser(t, tenant.Tenant.ID, "ENDUSERA0002", "suspended@tenant-a.example.com", "Suspended Reader")
	inactive := env.PG.SeedEndUser(t, tenant.Tenant.ID, "ENDUSERA0003", "inactive@tenant-a.example.com", "Inactive Reader")
	for user, status := range map[uuid.UUID]string{suspended.ID: "suspended", inactive.ID: "inactive"} {
		if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE users SET status = $1 WHERE id = $2", status, user); err != nil {
			t.Fatalf("mark reader %s: %v", status, err)
		}
	}

	client := env.accessTicketClient()
	for _, tt := range []struct {
		name      string
		userID    string
		episodeID string
		code      connect.Code
		// field is the request field the refusal names, when it names one.
		field string
	}{
		{name: "another tenant's reader", userID: otherReader.ID.String(), episodeID: episodeID, code: connect.CodeNotFound, field: "user_id"},
		{name: "a reader that does not exist", userID: uuid.Must(uuid.NewV7()).String(), episodeID: episodeID, code: connect.CodeNotFound, field: "user_id"},
		{name: "another tenant's episode", userID: reader.ID.String(), episodeID: otherEpisodeID, code: connect.CodeNotFound, field: "episode_id"},
		{name: "an episode that does not exist", userID: reader.ID.String(), episodeID: uuid.Must(uuid.NewV7()).String(), code: connect.CodeNotFound, field: "episode_id"},
		{name: "a suspended reader", userID: suspended.ID.String(), episodeID: episodeID, code: connect.CodeFailedPrecondition},
		{name: "an inactive reader", userID: inactive.ID.String(), episodeID: episodeID, code: connect.CodeFailedPrecondition},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.IssueAccessTicketRequest{
				Tenant:    tenant.tenantContext(),
				UserId:    tt.userID,
				EpisodeId: tt.episodeID,
			})
			if connect.CodeOf(err) != tt.code {
				t.Fatalf("code = %v, want %v (err=%v)", connect.CodeOf(err), tt.code, err)
			}
			if tt.field != "" {
				assertBadRequestField(t, err, tt.field)
			}
		})
	}

	if got := env.countRows(t, "SELECT count(*) FROM access_tickets"); got != 0 {
		t.Fatalf("access tickets = %d, want none", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE action = 'access_ticket_issued'"); got != 0 {
		t.Fatalf("issue audit rows = %d, want none", got)
	}
}

// Another tenant's ticket is as missing to RevokeAccessTicket as one that was
// never issued: refused without revoking it and without an audit entry.
func TestDBRevokeAccessTicketRefusals(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	seriesClient := env.seriesClient()
	otherEpisodeID := env.episodeID(t, createDBEpisode(t, seriesClient, other, createDBSeries(t, seriesClient, other, "Elsewhere"), "Chapter One"))
	otherReader := env.PG.SeedEndUser(t, other.Tenant.ID, "ENDUSERB0001", "reader@tenant-b.example.com", "Reader")

	client := env.accessTicketClient()
	issued, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), other.token()), &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    other.tenantContext(),
		UserId:    otherReader.ID.String(),
		EpisodeId: otherEpisodeID,
	})
	if err != nil {
		t.Fatalf("IssueAccessTicket in the other tenant: %v", err)
	}

	for _, tt := range []struct {
		name     string
		ticketID string
	}{
		{name: "another tenant's ticket", ticketID: issued.Ticket.Id},
		{name: "a ticket that does not exist", ticketID: uuid.Must(uuid.NewV7()).String()},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := client.RevokeAccessTicket(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.RevokeAccessTicketRequest{
				Tenant:         tenant.tenantContext(),
				AccessTicketId: tt.ticketID,
			})
			if connect.CodeOf(err) != connect.CodeNotFound {
				t.Fatalf("code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
			}
		})
	}

	if got := env.countRows(t, "SELECT count(*) FROM access_tickets WHERE id = $1 AND revoked_at IS NULL", issued.Ticket.Id); got != 1 {
		t.Fatalf("unrevoked tickets of the other tenant = %d, want 1", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE action = 'access_ticket_revoked'"); got != 0 {
		t.Fatalf("revocation audit rows = %d, want none", got)
	}
}
