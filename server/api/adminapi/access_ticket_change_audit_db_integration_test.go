package adminapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// accessTicketChangeAuditFixture is a tenant with an admin, an episode, a
// reader with no ticket to it, and a reader holding one.
type accessTicketChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	episode testutil.Episode
	reader  testutil.TenantUser
	ticket  dbmodels.AccessTicket
}

func newAccessTicketChangeAuditFixture(t *testing.T) *accessTicketChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series A", Published: true})
	episode := env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Title: "Episode 1", Status: testutil.EpisodeStatusPublished})
	holder := env.PG.SeedEndUser(t, tenantID, "READERA0001", "holder@tenant-a.example.com", "Holder")
	ticket, err := dbmodels.New(env.PG.DB).CreateAccessTicket(context.Background(), dbmodels.CreateAccessTicketParams{
		ID:              uuid.Must(uuid.NewV7()),
		TenantID:        tenantID,
		PublicID:        "TICKET000001",
		EpisodeID:       episode.ID,
		UserID:          holder.ID,
		CreatedByUserID: uuid.NullUUID{UUID: admin.User.ID, Valid: true},
	})
	if err != nil {
		t.Fatalf("seed an access ticket: %v", err)
	}
	return &accessTicketChangeAuditFixture{
		env:     env,
		admin:   admin,
		episode: episode,
		reader:  env.PG.SeedEndUser(t, tenantID, "READERA0002", "reader@tenant-a.example.com", "Reader"),
		ticket:  ticket,
	}
}

// change issues a ticket to the reader and revokes the one the holder has,
// answering each RPC's error by its name and the issued ticket's public ID.
func (f *accessTicketChangeAuditFixture) change() (map[string]error, string) {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.accessTicketClient()
	errs := map[string]error{}
	issued, err := client.IssueAccessTicket(ctx, &publiraadminv1.IssueAccessTicketRequest{Tenant: tenant, UserId: f.reader.ID.String(), EpisodeId: f.episode.ID.String()})
	errs["IssueAccessTicket"] = err
	_, errs["RevokeAccessTicket"] = client.RevokeAccessTicket(ctx, &publiraadminv1.RevokeAccessTicketRequest{Tenant: tenant, AccessTicketId: f.ticket.ID.String()})
	return errs, issued.GetTicket().GetPublicId()
}

// Issuing and revoking a ticket land their entry with nothing from the
// recorder.
func TestDBAccessTicketChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newAccessTicketChangeAuditFixture(t)
	errs, issued := f.change()
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "access_ticket_issued", issued)
	f.env.wantChangeAuditEntry(t, f.admin, "access_ticket_revoked", f.ticket.PublicID)
}

// A ticket change whose entry cannot be written issues and revokes nothing.
func TestDBAccessTicketChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newAccessTicketChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	errs, _ := f.change()
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
	}

	if got := f.env.countRows(t, "SELECT count(*) FROM access_tickets WHERE tenant_id = $1 AND user_id = $2", f.admin.Tenant.ID, f.reader.ID); got != 0 {
		t.Errorf("tickets of the reader = %d, want none issued", got)
	}
	if got := f.env.countRows(t, "SELECT count(*) FROM access_tickets WHERE id = $1 AND revoked_at IS NULL", f.ticket.ID); got != 1 {
		t.Errorf("unrevoked tickets of the holder = %d, want the ticket kept", got)
	}
}
