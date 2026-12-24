package adminapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) listReaderWaitFreeStates(tenant adminDBTenant, readerID string, limit int32, token string) (*publiraadminv1.ListReaderWaitFreeStatesResponse, error) {
	return e.userClient().ListReaderWaitFreeStates(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListReaderWaitFreeStatesRequest{
		Tenant:   tenant.tenantContext(),
		ReaderId: readerID,
		Limit:    limit,
		Token:    token,
	})
}

func (e *adminDBEnv) seedWaitFreeTicket(t *testing.T, tenantID uuid.UUID, publicID string, episodeID, readerID uuid.UUID, source, expiresIn string, revoked bool) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(t.Context(), `
		INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id, source, expires_at, revoked_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW() + $7::interval, CASE WHEN $8 THEN NOW() END)
	`, uuid.Must(uuid.NewV7()), tenantID, publicID, episodeID, readerID, source, expiresIn, revoked); err != nil {
		t.Fatalf("seed ticket %s: %v", publicID, err)
	}
}

func TestDBListReaderWaitFreeStates(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "RWFTENANT001", "reader-wait-free.example.com", "Aoto Press", "RWFADMIN0001", "admin@reader-wait-free.example.com")
	other := env.seedTenantWithAdmin(t, "RWFTENANT002", "reader-wait-free-2.example.com", "Other Press", "RWFADMIN0002", "admin@reader-wait-free-2.example.com")
	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "RWFREADER001", "mika@reader-wait-free.example.com", "Mika")
	neighbor := env.PG.SeedEndUser(t, tenant.Tenant.ID, "RWFREADER002", "sora@reader-wait-free.example.com", "Sora")

	charging := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "RWFSERIES001", Title: "The Lighthouse Keeper"})
	ready := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "RWFSERIES002", Title: "The Shore"})
	unused := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "RWFSERIES003", Title: "Never opened"})
	soon := env.PG.SeedEpisode(t, tenant.Tenant.ID, charging.ID, testutil.EpisodeSeed{PublicID: "RWFEPISODE01", Title: "Chapter 1"})
	late := env.PG.SeedEpisode(t, tenant.Tenant.ID, charging.ID, testutil.EpisodeSeed{PublicID: "RWFEPISODE02", Title: "Chapter 2", OrderIndex: 1})
	closed := env.PG.SeedEpisode(t, tenant.Tenant.ID, ready.ID, testutil.EpisodeSeed{PublicID: "RWFEPISODE03", Title: "Chapter 1"})

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := env.PG.DB.ExecContext(t.Context(), query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	for _, seriesID := range []uuid.UUID{charging.ID, unused.ID} {
		exec(`INSERT INTO series_wait_free_settings (tenant_id, series_id, enabled) VALUES ($1, $2, true)`, tenant.Tenant.ID, seriesID)
	}
	exec(`INSERT INTO wait_free_ticket_states (tenant_id, user_id, series_id, next_available_at) VALUES
		($1, $2, $3, NOW() + INTERVAL '20 hours'), ($1, $2, $4, NOW() - INTERVAL '2 days'), ($1, $5, $4, NOW() + INTERVAL '5 hours')`,
		tenant.Tenant.ID, reader.ID, charging.ID, ready.ID, neighbor.ID)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET001", late.ID, reader.ID, "wait_free", "70 hours", false)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET002", soon.ID, reader.ID, "wait_free", "3 hours", false)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET003", closed.ID, reader.ID, "wait_free", "-1 hours", false)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET004", closed.ID, reader.ID, "wait_free", "3 hours", true)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET005", closed.ID, reader.ID, "staff", "3 hours", false)
	env.seedWaitFreeTicket(t, tenant.Tenant.ID, "RWFTICKET006", closed.ID, neighbor.ID, "wait_free", "3 hours", false)

	all, err := env.listReaderWaitFreeStates(tenant, reader.ID.String(), 0, "")
	if err != nil {
		t.Fatalf("ListReaderWaitFreeStates: %v", err)
	}
	if len(all.States) != 2 || all.NextToken != "" || all.PreviousToken != "" {
		t.Fatalf("listed %d states with tokens (%q, %q), want the two series the reader used a ticket on", len(all.States), all.PreviousToken, all.NextToken)
	}
	first, second := all.States[0], all.States[1]
	if first.SeriesId != charging.ID.String() || first.SeriesPublicId != charging.PublicID || first.SeriesTitle != "The Lighthouse Keeper" || !first.Offered {
		t.Errorf("first state = %+v, want the series still charging, which offers the rule", first)
	}
	if at, err := time.Parse(time.RFC3339, first.NextAvailableAt); err != nil || !at.After(time.Now()) {
		t.Errorf("next_available_at = %q, want an instant ahead", first.NextAvailableAt)
	}
	// The ticket closing first comes first.
	if len(first.OpenTickets) != 2 || first.OpenTickets[0].EpisodeId != soon.ID.String() || first.OpenTickets[1].EpisodeId != late.ID.String() {
		t.Fatalf("open tickets = %+v, want both episodes, soonest to close first", first.OpenTickets)
	}
	if ticket := first.OpenTickets[0]; ticket.EpisodePublicId != soon.PublicID || ticket.EpisodeTitle != "Chapter 1" || ticket.ExpiresAt == "" {
		t.Errorf("open ticket = %+v, want the episode named with its end", ticket)
	}
	// An expired ticket, a revoked one, one staff issued, and another reader's
	// are none of this reader's open wait-for-free tickets.
	if second.SeriesId != ready.ID.String() || second.Offered || second.NextAvailableAt != "" || len(second.OpenTickets) != 0 {
		t.Errorf("second state = %+v, want the series with a ticket ready, no rule, and nothing open", second)
	}

	page, err := env.listReaderWaitFreeStates(tenant, reader.ID.String(), 1, "")
	if err != nil || len(page.States) != 1 || page.States[0].SeriesId != first.SeriesId || page.NextToken == "" || page.PreviousToken != "" {
		t.Fatalf("first page = %+v, %v, want the first state and a next token", page, err)
	}
	next, err := env.listReaderWaitFreeStates(tenant, reader.ID.String(), 1, page.NextToken)
	if err != nil || len(next.States) != 1 || next.States[0].SeriesId != second.SeriesId || next.NextToken != "" || next.PreviousToken == "" {
		t.Fatalf("second page = %+v, %v, want the second state and a previous token", next, err)
	}
	back, err := env.listReaderWaitFreeStates(tenant, reader.ID.String(), 1, next.PreviousToken)
	if err != nil || len(back.States) != 1 || back.States[0].SeriesId != first.SeriesId {
		t.Fatalf("page back = %+v, %v, want the first state", back, err)
	}
	if _, err := env.listReaderWaitFreeStates(tenant, neighbor.ID.String(), 1, page.NextToken); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("another reader's token: %v, want invalid_argument", err)
	}

	if _, err := env.listReaderWaitFreeStates(other, reader.ID.String(), 0, ""); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("another tenant's reader: %v, want not_found", err)
	}
	if _, err := env.listReaderWaitFreeStates(tenant, "", 0, ""); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("no reader: %v, want invalid_argument", err)
	}
}
