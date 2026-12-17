package adminapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"regexp"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func ticketDetailColumns() []string {
	return []string{
		"id", "tenant_id", "public_id", "episode_id", "episode_public_id", "episode_title",
		"series_public_id", "series_title", "user_id", "user_public_id", "user_name", "user_email",
		"expires_at", "revoked_at", "note", "created_by_user_id", "created_at",
	}
}

func TestIssueAccessTicketRequiresTenantAdmin(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		UserId:    uuid.Must(uuid.NewV7()).String(),
		EpisodeId: uuid.Must(uuid.NewV7()).String(),
	}

	_, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("IssueAccessTicket code = %v, want permission_denied", connect.CodeOf(err))
	}

	assertExpectations(t, mock)
}

func TestIssueAccessTicketSuccess(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForTenant)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, memberID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}).
			AddRow(memberID, "MEMBER001", "Sample Member", "member@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}).
			AddRow(episodeID, "EPISODE001", "Episode 1", int32(1), int32(500), nil, nil, nil, int32(0), "published", nil, now, nil, nil, nil, nil, nil, nil, "all", uuid.Must(uuid.NewV7())))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNonRevokedAccessTicketForUserEpisode)).
		WithArgs(tenantID, memberID, episodeID).
		WillReturnError(sql.ErrNoRows)

	mock.ExpectBegin()
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateAccessTicket)).
		WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), episodeID, memberID, sql.NullTime{}, sql.NullString{}, uuid.NullUUID{UUID: actorID, Valid: true}).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "episode_id", "user_id", "expires_at", "revoked_at", "note", "created_by_user_id", "created_at", "source"}).
			AddRow(ticketID, tenantID, "TICKET000001", episodeID, memberID, nil, nil, nil, actorID, now, "staff"))
	expectPublicIDAttemptReleased(mock)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, nil, nil, actorID, now,
		))

	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		UserId:    memberID.String(),
		EpisodeId: episodeID.String(),
	}

	resp, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("IssueAccessTicket: %v", err)
	}
	if resp.Ticket == nil {
		t.Fatal("ticket is nil")
	}
	if resp.Ticket.PublicId != "TICKET000001" {
		t.Fatalf("public_id = %q, want TICKET000001", resp.Ticket.PublicId)
	}
	if resp.Ticket.Id != ticketID.String() {
		t.Fatalf("id = %q, want %s", resp.Ticket.Id, ticketID)
	}
	if resp.Ticket.Status != "active" {
		t.Fatalf("status = %q, want active", resp.Ticket.Status)
	}
	if resp.Ticket.UserPublicId != "MEMBER001" {
		t.Fatalf("user_public_id = %q, want MEMBER001", resp.Ticket.UserPublicId)
	}
	if !resp.Created {
		t.Fatal("created = false, want true for a newly issued ticket")
	}

	assertExpectations(t, mock)
}

func TestIssueAccessTicketRefusesAUserIDThatIsNotAnIdentifier(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		UserId:    "MEMBER001",
		EpisodeId: uuid.Must(uuid.NewV7()).String(),
	}

	_, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("IssueAccessTicket code = %v, want invalid_argument", connect.CodeOf(err))
	}

	assertExpectations(t, mock)
}

func TestIssueAccessTicketReturnsExistingNonRevoked(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForTenant)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, memberID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}).
			AddRow(memberID, "MEMBER001", "Sample Member", "member@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}).
			AddRow(episodeID, "EPISODE001", "Episode 1", int32(1), int32(500), nil, nil, nil, int32(0), "published", nil, now, nil, nil, nil, nil, nil, nil, "all", uuid.Must(uuid.NewV7())))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNonRevokedAccessTicketForUserEpisode)).
		WithArgs(tenantID, memberID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "episode_id", "user_id", "expires_at", "revoked_at", "note", "created_by_user_id", "created_at", "source"}).
			AddRow(ticketID, tenantID, "TICKETEXIST01", episodeID, memberID, nil, nil, nil, actorID, now, "staff"))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKETEXIST01", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, nil, nil, actorID, now,
		))

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		UserId:    memberID.String(),
		EpisodeId: episodeID.String(),
		// Requested expiry is ignored when a non-revoked ticket already exists.
		ExpiresAt: time.Now().Add(48 * time.Hour).UTC().Format(time.RFC3339),
	}

	resp, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("IssueAccessTicket: %v", err)
	}
	if resp.Ticket.PublicId != "TICKETEXIST01" {
		t.Fatalf("public_id = %q, want TICKETEXIST01", resp.Ticket.PublicId)
	}
	if resp.Ticket.ExpiresAt != "" {
		t.Fatalf("expires_at = %q, want empty (existing ticket unchanged)", resp.Ticket.ExpiresAt)
	}
	if resp.Created {
		t.Fatal("created = true, want false for the existing ticket")
	}

	assertExpectations(t, mock)
}

// A concurrent issue for the same pair can win the unique index between the
// lookup and the insert. The winner's ticket comes back as an existing one.
func TestIssueAccessTicketReturnsConcurrentWinnerAsExisting(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForTenant)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, memberID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}).
			AddRow(memberID, "MEMBER001", "Sample Member", "member@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}).
			AddRow(episodeID, "EPISODE001", "Episode 1", int32(1), int32(500), nil, nil, nil, int32(0), "published", nil, now, nil, nil, nil, nil, nil, nil, "all", uuid.Must(uuid.NewV7())))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNonRevokedAccessTicketForUserEpisode)).
		WithArgs(tenantID, memberID, episodeID).
		WillReturnError(sql.ErrNoRows)

	mock.ExpectBegin()
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateAccessTicket)).
		WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), episodeID, memberID, sql.NullTime{}, sql.NullString{}, uuid.NullUUID{UUID: actorID, Valid: true}).
		WillReturnError(&pgconn.PgError{Code: "23505", ConstraintName: "idx_access_tickets_active_staff_user_episode"})
	mock.ExpectRollback()

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNonRevokedAccessTicketForUserEpisode)).
		WithArgs(tenantID, memberID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "episode_id", "user_id", "expires_at", "revoked_at", "note", "created_by_user_id", "created_at", "source"}).
			AddRow(ticketID, tenantID, "TICKETWIN001", episodeID, memberID, nil, nil, nil, actorID, now, "staff"))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKETWIN001", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, nil, nil, actorID, now,
		))

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.IssueAccessTicketRequest{
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		UserId:    memberID.String(),
		EpisodeId: episodeID.String(),
	})
	if err != nil {
		t.Fatalf("IssueAccessTicket: %v", err)
	}
	if resp.Ticket.PublicId != "TICKETWIN001" {
		t.Fatalf("public_id = %q, want TICKETWIN001", resp.Ticket.PublicId)
	}
	if resp.Created {
		t.Fatal("created = true, want false for the concurrent winner's ticket")
	}

	assertExpectations(t, mock)
}

func TestIssueAccessTicketRejectsInvalidExpiresAt(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))

	t.Run("malformed", func(t *testing.T) {
		expectTenantScope(mock, tenantID, now)
		expectTenantLookup(mock, tenantID, "TENANT", now)
		expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForTenant)).
			WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, memberID).
			WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}).
				AddRow(memberID, "MEMBER001", "Sample Member", "member@example.com", "active", tenantID, now))

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
			WithArgs(tenantID, episodeID).
			WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}).
				AddRow(episodeID, "EPISODE001", "Episode 1", int32(1), int32(500), nil, nil, nil, int32(0), "published", nil, now, nil, nil, nil, nil, nil, nil, "all", uuid.Must(uuid.NewV7())))

		req := &publiraadminv1.IssueAccessTicketRequest{
			Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			UserId:    memberID.String(),
			EpisodeId: episodeID.String(),
			ExpiresAt: "not-a-timestamp",
		}

		_, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("code = %v, want invalid_argument", connect.CodeOf(err))
		}
	})

	t.Run("past", func(t *testing.T) {
		expectTenantScope(mock, tenantID, now)
		expectTenantLookup(mock, tenantID, "TENANT", now)
		expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForTenant)).
			WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, memberID).
			WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}).
				AddRow(memberID, "MEMBER001", "Sample Member", "member@example.com", "active", tenantID, now))

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByIDForTenant)).
			WithArgs(tenantID, episodeID).
			WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "order_index", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "availability", "purchase_availability", "resolved_purchase_availability", "series_id"}).
				AddRow(episodeID, "EPISODE001", "Episode 1", int32(1), int32(500), nil, nil, nil, int32(0), "published", nil, now, nil, nil, nil, nil, nil, nil, "all", uuid.Must(uuid.NewV7())))

		req := &publiraadminv1.IssueAccessTicketRequest{
			Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			UserId:    memberID.String(),
			EpisodeId: episodeID.String(),
			ExpiresAt: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
		}
		_, err := client.IssueAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("code = %v, want invalid_argument", connect.CodeOf(err))
		}
	})

	assertExpectations(t, mock)
}

func TestRevokeAccessTicketSuccess(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	revokedAt := now.Add(time.Minute)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, nil, nil, actorID, now,
		))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.RevokeAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "episode_id", "user_id", "expires_at", "revoked_at", "note", "created_by_user_id", "created_at", "source"}).
			AddRow(ticketID, tenantID, "TICKET000001", episodeID, memberID, nil, revokedAt, nil, actorID, now, "staff"))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, revokedAt, nil, actorID, now,
		))

	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.RevokeAccessTicketRequest{
		Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		AccessTicketId: ticketID.String(),
	}

	resp, err := client.RevokeAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("RevokeAccessTicket: %v", err)
	}
	if resp.Ticket.Status != "revoked" {
		t.Fatalf("status = %q, want revoked", resp.Ticket.Status)
	}
	if resp.Ticket.RevokedAt == "" {
		t.Fatal("revoked_at is empty")
	}

	assertExpectations(t, mock)
}

func TestRevokeAccessTicketAlreadyRevoked(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	memberID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	revokedAt := now.Add(-time.Minute)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", episodeID, "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", memberID, "MEMBER001", "Sample Member", "member@example.com",
			nil, revokedAt, nil, actorID, now,
		))

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.RevokeAccessTicketRequest{
		Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		AccessTicketId: ticketID.String(),
	}

	resp, err := client.RevokeAccessTicket(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("RevokeAccessTicket: %v", err)
	}
	if resp.Ticket.Status != "revoked" {
		t.Fatalf("status = %q, want revoked", resp.Ticket.Status)
	}

	// No update and no audit insert should have been expected beyond the get above.
	assertExpectations(t, mock)
}

// tenantAuditEntries keeps the tenant entries a handler records. The recorder
// the sqlmock server otherwise writes through logs an insert nobody expected
// and carries on, so an entry a branch must not write would fail nothing.
type tenantAuditEntries struct {
	mu      sync.Mutex
	entries []auditlog.TenantEntry
}

func (r *tenantAuditEntries) RecordPlatform(context.Context, auditlog.PlatformEntry) {}

func (r *tenantAuditEntries) RecordTenant(_ context.Context, e auditlog.TenantEntry) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.entries = append(r.entries, e)
}

func (r *tenantAuditEntries) actions() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	actions := make([]string, 0, len(r.entries))
	for _, e := range r.entries {
		actions = append(actions, e.Action)
	}
	return actions
}

// newRevokeRaceClient serves RevokeAccessTicket for a ticket that is still
// unrevoked when it is looked up and that the conditional update then finds
// no longer revocable, as when another request revoked it in between. The
// expectations of the re-read that follows are the caller's.
func newRevokeRaceClient(
	t *testing.T,
	tenantID, ticketID uuid.UUID,
) (publiraadminv1connect.AdminAccessTicketServiceClient, sqlmock.Sqlmock, string, *tenantAuditEntries) {
	t.Helper()

	recorded := &tenantAuditEntries{}
	testServer, mock := newTestAdminServerWithStorage(t, &testStorageProvider{}, func(server *adminServer) {
		server.recorder = recorded
		server.requestScopedRecorder = false
	})
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", uuid.Must(uuid.NewV7()), "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", uuid.Must(uuid.NewV7()), "MEMBER001", "Sample Member", "member@example.com",
			nil, nil, nil, actorID, now,
		))
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.RevokeAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	client := publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	return client, mock, sessionToken, recorded
}

// A ticket another request revoked between the lookup and the update comes
// back revoked, as a double-submitted revoke expects, and only the request
// that revoked it records the revocation.
func TestRevokeAccessTicketRevokedConcurrently(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	client, mock, sessionToken, recorded := newRevokeRaceClient(t, tenantID, ticketID)

	now := time.Now().UTC().Truncate(time.Microsecond)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()).AddRow(
			ticketID, tenantID, "TICKET000001", uuid.Must(uuid.NewV7()), "EPISODE001", "Episode 1",
			"SERIES001", "Series 1", uuid.Must(uuid.NewV7()), "MEMBER001", "Sample Member", "member@example.com",
			nil, now, nil, uuid.Must(uuid.NewV7()), now.Add(-time.Hour),
		))

	resp, err := client.RevokeAccessTicket(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.RevokeAccessTicketRequest{
		Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		AccessTicketId: ticketID.String(),
	})
	if err != nil {
		t.Fatalf("RevokeAccessTicket: %v", err)
	}
	if resp.Ticket.Status != "revoked" || resp.Ticket.RevokedAt == "" {
		t.Fatalf("ticket status = %q (revoked_at %q), want revoked", resp.Ticket.Status, resp.Ticket.RevokedAt)
	}
	if got := recorded.actions(); len(got) != 0 {
		t.Fatalf("audit entries = %v, want none", got)
	}

	assertExpectations(t, mock)
}

// A ticket that is gone by the time the update runs is not found, as it would
// have been had it been gone at the lookup.
func TestRevokeAccessTicketRemovedConcurrently(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	client, mock, sessionToken, recorded := newRevokeRaceClient(t, tenantID, ticketID)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAccessTicketForTenant)).
		WithArgs(tenantID, ticketID).
		WillReturnError(sql.ErrNoRows)

	_, err := client.RevokeAccessTicket(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.RevokeAccessTicketRequest{
		Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		AccessTicketId: ticketID.String(),
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if got := recorded.actions(); len(got) != 0 {
		t.Fatalf("audit entries = %v, want none", got)
	}

	assertExpectations(t, mock)
}

func newAccessTicketClient(
	t *testing.T,
	tenantID, actorID uuid.UUID,
	now time.Time,
) (publiraadminv1connect.AdminAccessTicketServiceClient, sqlmock.Sqlmock, string) {
	t.Helper()
	testServer, mock := newTestAdminServer(t)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)
	return publiraadminv1connect.NewAdminAccessTicketServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock, sessionToken
}

func newListAccessTicketsRequest(
	tenantID uuid.UUID,
) *publiraadminv1.ListAccessTicketsRequest {
	req := &publiraadminv1.ListAccessTicketsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	return req
}

func addTicketRow(
	rows *sqlmock.Rows,
	id uuid.UUID,
	publicID, note string,
	createdAt time.Time,
) *sqlmock.Rows {
	var noteValue driver.Value
	if note != "" {
		noteValue = note
	}
	return rows.AddRow(
		id, uuid.Must(uuid.NewV7()), publicID, uuid.Must(uuid.NewV7()), "EPISODE001", "Episode 1",
		"SERIES001", "Series 1", uuid.Must(uuid.NewV7()), "MEMBER001", "Sample Member", "member@example.com",
		nil, nil, noteValue, uuid.Must(uuid.NewV7()), createdAt,
	)
}

func ticketPublicIDs(tickets []*publiraadminv1.AdminAccessTicket) []string {
	publicIDs := make([]string, 0, len(tickets))
	for _, ticket := range tickets {
		publicIDs = append(publicIDs, ticket.PublicId)
	}
	return publicIDs
}

func TestListAccessTicketsSuccess(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addTicketRow(
			sqlmock.NewRows(ticketDetailColumns()),
			ticketID, "TICKET000001", "reviewer grant", now,
		))

	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), newListAccessTicketsRequest(tenantID))
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 1 {
		t.Fatalf("tickets count = %d, want 1", len(resp.Tickets))
	}
	if resp.Tickets[0].Note != "reviewer grant" {
		t.Fatalf("note = %q, want reviewer grant", resp.Tickets[0].Note)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty", resp.PreviousToken, resp.NextToken)
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsFallsBackForOversizedLimit(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	// An out-of-range limit falls back to the default (20), plus the one
	// over-fetched row that reports whether another page follows.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()))

	req := newListAccessTicketsRequest(tenantID)
	req.Limit = 500
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 0 {
		t.Fatalf("tickets count = %d, want 0", len(resp.Tickets))
	}

	assertExpectations(t, mock)
}

// The filters name the user and the episode by primary key, which the list
// query takes as it is: it is scoped to the tenant, so a key naming another
// tenant's record finds no ticket either.
func TestListAccessTicketsFiltersByPrimaryKey(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{UUID: userID, Valid: true}, uuid.NullUUID{UUID: episodeID, Valid: true}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addTicketRow(
			sqlmock.NewRows(ticketDetailColumns()),
			ticketID, "TICKET000001", "", now,
		))

	req := newListAccessTicketsRequest(tenantID)
	req.UserId = userID.String()
	req.EpisodeId = episodeID.String()
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 1 {
		t.Fatalf("tickets count = %d, want 1", len(resp.Tickets))
	}

	assertExpectations(t, mock)
}

// A primary key wins over the public ID twin the console of the previous
// release sends, which is not looked up at all.
func TestListAccessTicketsPrefersThePrimaryKeyToItsTwin(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{UUID: userID, Valid: true}, uuid.NullUUID{}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(sqlmock.NewRows(ticketDetailColumns()))

	req := newListAccessTicketsRequest(tenantID)
	req.UserId = userID.String()
	req.UserPublicId = "ANOTHER001" //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	if _, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}

	assertExpectations(t, mock)
}

// A key that does not parse, or the nil UUID, names no record: the list is
// refused rather than answered unfiltered or by the twin beside it.
func TestListAccessTicketsRefusesAFilterThatIsNotAnIdentifier(t *testing.T) {
	nilID := uuid.Nil.String()
	for name, set := range map[string]func(*publiraadminv1.ListAccessTicketsRequest){
		"user_id":          func(req *publiraadminv1.ListAccessTicketsRequest) { req.UserId = "USER000001" },
		"episode_id":       func(req *publiraadminv1.ListAccessTicketsRequest) { req.EpisodeId = "EPISODE001" },
		"a nil user_id":    func(req *publiraadminv1.ListAccessTicketsRequest) { req.UserId = nilID },
		"a nil episode_id": func(req *publiraadminv1.ListAccessTicketsRequest) { req.EpisodeId = nilID },
		"a nil key and twins": func(req *publiraadminv1.ListAccessTicketsRequest) {
			req.UserId = nilID
			req.UserPublicId = "USER000001" //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		},
	} {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAccessTicketClient(t, tenantID, uuid.Must(uuid.NewV7()), time.Now().UTC())

			req := newListAccessTicketsRequest(tenantID)
			set(req)
			_, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("ListAccessTickets code = %v, want invalid_argument", connect.CodeOf(err))
			}
			assertExpectations(t, mock)
		})
	}
}

// The previous release's console names the user by public ID, which is looked
// up, and one naming nobody is an empty list.
func TestListAccessTicketsUserFilterMissingUser(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicIDForTenant)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, "MISSING").
		WillReturnError(sql.ErrNoRows)

	req := newListAccessTicketsRequest(tenantID)
	req.UserPublicId = "MISSING" //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 0 {
		t.Fatalf("tickets count = %d, want 0", len(resp.Tickets))
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsEpisodeFilterMissingEpisode(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeByPublicIDForTenant)).
		WithArgs(tenantID, "MISSING_EP").
		WillReturnError(sql.ErrNoRows)

	req := newListAccessTicketsRequest(tenantID)
	req.EpisodePublicId = "MISSING_EP" //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 0 {
		t.Fatalf("tickets count = %d, want 0", len(resp.Tickets))
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsActiveOnly(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	ticketID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, true, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addTicketRow(
			sqlmock.NewRows(ticketDetailColumns()),
			ticketID, "TICKETACTIVE1", "", now,
		))

	req := newListAccessTicketsRequest(tenantID)
	req.ActiveOnly = true
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 1 {
		t.Fatalf("tickets count = %d, want 1", len(resp.Tickets))
	}
	if resp.Tickets[0].Status != "active" {
		t.Fatalf("status = %q, want active", resp.Tickets[0].Status)
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsFirstPageReportsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addTicketRow(
			addTicketRow(
				addTicketRow(sqlmock.NewRows(ticketDetailColumns()), ids[0], "TICKET000001", "", now),
				ids[1], "TICKET000002", "", now.Add(-time.Minute),
			),
			ids[2], "TICKET000003", "", now.Add(-2*time.Minute),
		))

	req := newListAccessTicketsRequest(tenantID)
	req.Limit = 2
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if len(resp.Tickets) != 2 {
		t.Fatalf("tickets count = %d, want the over-fetched row dropped", len(resp.Tickets))
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	cursor, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	wantKeys := []string{now.Add(-time.Minute).Format(time.RFC3339Nano), ids[1].String()}
	if cursor.Direction != pagination.Forward || !slices.Equal(cursor.Keys, wantKeys) {
		t.Fatalf("next_token = %+v, want forward keys %v", cursor, wantKeys)
	}

	assertExpectations(t, mock)
}

// The last page is reachable by following next_token, without an offset.
func TestListAccessTicketsFollowsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addTicketRow(
			sqlmock.NewRows(ticketDetailColumns()),
			uuid.Must(uuid.NewV7()), "TICKET000003", "", now.Add(-2*time.Minute),
		))

	req := newListAccessTicketsRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Forward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if !slices.Equal(ticketPublicIDs(resp.Tickets), []string{"TICKET000003"}) {
		t.Fatalf("public_ids = %v, want the page after the boundary row", ticketPublicIDs(resp.Tickets))
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsFollowsPreviousTokenBackwards(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantAsc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addTicketRow(
			addTicketRow(
				sqlmock.NewRows(ticketDetailColumns()),
				uuid.Must(uuid.NewV7()), "TICKET000002", "", now.Add(-2*time.Minute),
			),
			uuid.Must(uuid.NewV7()), "TICKET000001", "", now.Add(-time.Minute),
		))

	req := newListAccessTicketsRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Backward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAccessTickets: %v", err)
	}
	if !slices.Equal(ticketPublicIDs(resp.Tickets), []string{"TICKET000001", "TICKET000002"}) {
		t.Fatalf("public_ids = %v, want backward page restored to descending order", ticketPublicIDs(resp.Tickets))
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsEmptyPageKeepsAWayBack(t *testing.T) {
	tests := []struct {
		name                 string
		direction            pagination.Direction
		wantQuery            string
		wantRecoveryQuery    string
		wantRecoveredTickets []string
	}{
		{
			name:                 "forward",
			direction:            pagination.Forward,
			wantQuery:            dbmodels.ListAccessTicketsForTenantDesc,
			wantRecoveryQuery:    dbmodels.ListAccessTicketsForTenantAsc,
			wantRecoveredTickets: []string{"TICKET000001", "TICKET000002"},
		},
		{
			name:                 "backward",
			direction:            pagination.Backward,
			wantQuery:            dbmodels.ListAccessTicketsForTenantAsc,
			wantRecoveryQuery:    dbmodels.ListAccessTicketsForTenantDesc,
			wantRecoveredTickets: []string{"TICKET000002", "TICKET000003"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			actorID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, boundaryID, false, now, int32(21)).
				WillReturnRows(sqlmock.NewRows(ticketDetailColumns()))

			req := newListAccessTicketsRequest(tenantID)
			req.Token = pagination.Encode(test.direction, now.Format(time.RFC3339Nano), boundaryID.String())
			resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListAccessTickets: %v", err)
			}
			recoveryToken := resp.PreviousToken
			recoveryDirection := pagination.Backward
			if test.direction == pagination.Backward {
				recoveryToken = resp.NextToken
				recoveryDirection = pagination.Forward
			}
			wantRecoveryToken := pagination.EncodeTimeUUIDRecovery(recoveryDirection, now, boundaryID)
			if recoveryToken != wantRecoveryToken {
				t.Fatalf("recovery token = %q, want %q", recoveryToken, wantRecoveryToken)
			}

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			expectActiveSessionLookup(mock, tenantID, actorID, sessionToken, now)
			recoveryRows := addTicketRow(sqlmock.NewRows(ticketDetailColumns()), boundaryID, "TICKET000002", "", now)
			if test.direction == pagination.Forward {
				recoveryRows = addTicketRow(recoveryRows, uuid.Must(uuid.NewV7()), "TICKET000001", "", now.Add(time.Minute))
			} else {
				recoveryRows = addTicketRow(recoveryRows, uuid.Must(uuid.NewV7()), "TICKET000003", "", now.Add(-time.Minute))
			}
			mock.ExpectQuery(regexp.QuoteMeta(test.wantRecoveryQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, boundaryID, true, now, int32(21)).
				WillReturnRows(recoveryRows)

			recoveryReq := newListAccessTicketsRequest(tenantID)
			recoveryReq.Token = recoveryToken
			recovered, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), recoveryReq)
			if err != nil {
				t.Fatalf("ListAccessTickets recovery: %v", err)
			}
			if !slices.Equal(ticketPublicIDs(recovered.Tickets), test.wantRecoveredTickets) {
				t.Fatalf(
					"recovered public_ids = %v, want %v",
					ticketPublicIDs(recovered.Tickets), test.wantRecoveredTickets,
				)
			}

			assertExpectations(t, mock)
		})
	}
}

// Recovery happens once. When the boundary row itself is gone the recovery
// query is empty too, and both tokens stay empty so the client falls back to
// the first page instead of bouncing between empty pages.
func TestListAccessTicketsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		wantQuery string
	}{
		{
			name:      "recovering backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListAccessTicketsForTenantAsc,
		},
		{
			name:      "recovering forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListAccessTicketsForTenantDesc,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			actorID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, boundaryID, true, now, int32(21)).
				WillReturnRows(sqlmock.NewRows(ticketDetailColumns()))

			req := newListAccessTicketsRequest(tenantID)
			req.Token = pagination.EncodeTimeUUIDRecovery(test.direction, now, boundaryID)
			resp, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListAccessTickets: %v", err)
			}
			if len(resp.Tickets) != 0 {
				t.Fatalf("tickets = %d rows, want an empty page", len(resp.Tickets))
			}
			if resp.PreviousToken != "" || resp.NextToken != "" {
				t.Fatalf(
					"previous_token = %q / next_token = %q, want both empty once recovery also came back empty",
					resp.PreviousToken, resp.NextToken,
				)
			}

			assertExpectations(t, mock)
		})
	}
}

func TestListAccessTicketsInvalidToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	req := newListAccessTicketsRequest(tenantID)
	req.Token = "not-a-valid-token"
	_, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListAccessTickets code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	if err.Error() != "invalid_argument: token is invalid" {
		t.Fatalf("ListAccessTickets error = %v, want invalid_argument token is invalid", err)
	}

	assertExpectations(t, mock)
}

func TestListAccessTicketsRejectsAnotherFiltersToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	user := uuid.Must(uuid.NewV7()).String()
	activeForUser := pagination.NewListKey("created_at_desc").Flag("active_only", true).Value("user_id", user)
	boundary := activeForUser.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID)

	tests := map[string]struct {
		token      string
		user       string
		userPublic string
		episode    string
		activeOnly bool
	}{
		"another user":           {token: boundary, user: uuid.Must(uuid.NewV7()).String(), activeOnly: true},
		"an episode added":       {token: boundary, user: user, episode: uuid.Must(uuid.NewV7()).String(), activeOnly: true},
		"active_only turned off": {token: boundary, user: user},
		"no filter":              {token: boundary},
		"the user by public ID":  {token: boundary, userPublic: "USER000001", activeOnly: true},
		"a recovery token":       {token: activeForUser.EncodeTimeUUIDRecovery(pagination.Backward, boundaryAt, boundaryID), user: uuid.Must(uuid.NewV7()).String(), activeOnly: true},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAccessTicketClient(t, tenantID, uuid.Must(uuid.NewV7()), boundaryAt)

			req := newListAccessTicketsRequest(tenantID)
			req.UserId = tt.user
			req.UserPublicId = tt.userPublic //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
			req.EpisodeId = tt.episode
			req.ActiveOnly = tt.activeOnly
			req.Token = tt.token
			_, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), req)
			if err == nil || err.Error() != "invalid_argument: token was issued for another filter" {
				t.Fatalf("ListAccessTickets error = %v, want invalid_argument for another filter", err)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListAccessTicketsDatabaseErrorIsHidden(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAccessTicketClient(t, tenantID, actorID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAccessTicketsForTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, uuid.NullUUID{}, false, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnError(errors.New(`pq: relation "access_tickets" does not exist`))

	_, err := client.ListAccessTickets(testutil.WithBearer(context.Background(), sessionToken), newListAccessTicketsRequest(tenantID))
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListAccessTickets code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertExpectations(t, mock)
}
