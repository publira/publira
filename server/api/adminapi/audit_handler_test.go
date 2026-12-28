package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func auditLogColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id",
		"tenant_id",
		"actor_user_id",
		"actor_role",
		"action",
		"target_type",
		"target_id",
		"outcome",
		"reason",
		"client_ip",
		"created_at",
		"actor_public_id",
		"actor_name",
		"actor_api_key_id",
		"actor_api_key_prefix",
	})
}

func addAuditLogRow(
	rows *sqlmock.Rows,
	id, tenantID, userID uuid.UUID,
	action, outcome string,
	createdAt time.Time,
) *sqlmock.Rows {
	return rows.AddRow(
		id,
		tenantID,
		userID,
		auth.RoleTenantEditor,
		action,
		"series",
		"SERIES001",
		outcome,
		nil,
		"127.0.0.1",
		createdAt,
		"USER001",
		"User One",
		nil,
		"",
	)
}

func newAuditLogClient(
	t *testing.T,
	tenantID, userID uuid.UUID,
	now time.Time,
) (publiraadminv1connect.AdminAuditLogServiceClient, sqlmock.Sqlmock, string) {
	t.Helper()
	testServer, mock := newTestAdminServer(t)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	return publiraadminv1connect.NewAdminAuditLogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock, sessionToken
}

func newAuditLogRequest(tenantID uuid.UUID) *publiraadminv1.ListAuditLogsRequest {
	req := &publiraadminv1.ListAuditLogsRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	}
	return req
}

func TestListAuditLogsSuccess(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)

	firstLogID := uuid.Must(uuid.NewV7())
	secondLogID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAuditLogsByTenantDesc)).
		WithArgs(
			tenantID,
			uuid.NullUUID{},
			sql.NullString{},
			sql.NullTime{},
			sql.NullTime{},
			uuid.NullUUID{},
			false,
			sql.NullTime{},
			int32(21),
		).
		WillReturnRows(addAuditLogRow(
			addAuditLogRow(auditLogColumns(), firstLogID, tenantID, userID, "series_created", "success", now),
			secondLogID,
			tenantID,
			userID,
			"series_updated",
			"failure",
			now.Add(-time.Minute),
		))

	resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), newAuditLogRequest(tenantID))
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(resp.AuditLogs) != 2 {
		t.Fatalf("audit_logs count = %d, want 2", len(resp.AuditLogs))
	}
	if resp.AuditLogs[0].ActorUserPublicId != "USER001" {
		t.Fatalf("audit_logs[0].actor_user_public_id = %q, want USER001", resp.AuditLogs[0].ActorUserPublicId)
	}
	if resp.AuditLogs[1].Outcome != "failure" {
		t.Fatalf("audit_logs[1].outcome = %q, want failure", resp.AuditLogs[1].Outcome)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty", resp.PreviousToken, resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListAuditLogsFirstPageReportsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAuditLogsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addAuditLogRow(
			addAuditLogRow(
				addAuditLogRow(auditLogColumns(), ids[0], tenantID, userID, "first", "success", now),
				ids[1], tenantID, userID, "second", "success", now.Add(-time.Minute),
			),
			ids[2], tenantID, userID, "third", "success", now.Add(-2*time.Minute),
		))

	req := newAuditLogRequest(tenantID)
	req.Limit = 2
	resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(resp.AuditLogs) != 2 {
		t.Fatalf("audit_logs count = %d, want the over-fetched row dropped", len(resp.AuditLogs))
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

func TestListAuditLogsFollowsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAuditLogsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addAuditLogRow(auditLogColumns(), uuid.Must(uuid.NewV7()), tenantID, userID, "last", "success", now.Add(-2*time.Minute)))

	req := newAuditLogRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Forward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListAuditLogsFollowsPreviousTokenBackwards(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)
	olderID := uuid.Must(uuid.NewV7())
	newerID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAuditLogsByTenantAsc)).
		WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addAuditLogRow(
			addAuditLogRow(auditLogColumns(), olderID, tenantID, userID, "older", "success", now.Add(-2*time.Minute)),
			newerID, tenantID, userID, "newer", "success", now.Add(-time.Minute),
		))

	req := newAuditLogRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Backward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	actions := make([]string, 0, len(resp.AuditLogs))
	for _, log := range resp.AuditLogs {
		actions = append(actions, log.Action)
	}
	if !slices.Equal(actions, []string{"newer", "older"}) {
		t.Fatalf("actions = %v, want backward page restored to descending order", actions)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertExpectations(t, mock)
}

func TestListAuditLogsEmptyPageKeepsAWayBack(t *testing.T) {
	tests := []struct {
		name                 string
		direction            pagination.Direction
		wantQuery            string
		wantRecoveryQuery    string
		wantRecoveredActions []string
	}{
		{
			name:                 "forward",
			direction:            pagination.Forward,
			wantQuery:            dbmodels.ListAuditLogsByTenantDesc,
			wantRecoveryQuery:    dbmodels.ListAuditLogsByTenantAsc,
			wantRecoveredActions: []string{"newer", "boundary"},
		},
		{
			name:                 "backward",
			direction:            pagination.Backward,
			wantQuery:            dbmodels.ListAuditLogsByTenantAsc,
			wantRecoveryQuery:    dbmodels.ListAuditLogsByTenantDesc,
			wantRecoveredActions: []string{"boundary", "older"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)
			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, boundaryID, false, now, int32(21)).
				WillReturnRows(auditLogColumns())

			req := newAuditLogRequest(tenantID)
			req.Token = pagination.Encode(test.direction, now.Format(time.RFC3339Nano), boundaryID.String())
			resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListAuditLogs: %v", err)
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
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			recoveryRows := auditLogColumns()
			if test.direction == pagination.Forward {
				recoveryRows = addAuditLogRow(recoveryRows, boundaryID, tenantID, userID, "boundary", "success", now)
				recoveryRows = addAuditLogRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, userID, "newer", "success", now.Add(time.Minute))
			} else {
				recoveryRows = addAuditLogRow(recoveryRows, boundaryID, tenantID, userID, "boundary", "success", now)
				recoveryRows = addAuditLogRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, userID, "older", "success", now.Add(-time.Minute))
			}
			mock.ExpectQuery(regexp.QuoteMeta(test.wantRecoveryQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, boundaryID, true, now, int32(21)).
				WillReturnRows(recoveryRows)

			recoveryReq := newAuditLogRequest(tenantID)
			recoveryReq.Token = recoveryToken
			recovered, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), recoveryReq)
			if err != nil {
				t.Fatalf("ListAuditLogs recovery: %v", err)
			}
			actions := make([]string, 0, len(recovered.AuditLogs))
			for _, log := range recovered.AuditLogs {
				actions = append(actions, log.Action)
			}
			if !slices.Equal(actions, test.wantRecoveredActions) {
				t.Fatalf("recovered actions = %v, want %v", actions, test.wantRecoveredActions)
			}
			assertExpectations(t, mock)
		})
	}
}

// Recovery happens once. When the boundary row itself is gone the recovery
// query is empty too, and both tokens stay empty so the client falls back to
// the first page instead of bouncing between empty pages.
func TestListAuditLogsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		wantQuery string
	}{
		{
			name:      "recovering backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListAuditLogsByTenantAsc,
		},
		{
			name:      "recovering forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListAuditLogsByTenantDesc,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)
			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, uuid.NullUUID{}, sql.NullString{}, sql.NullTime{}, sql.NullTime{}, boundaryID, true, now, int32(21)).
				WillReturnRows(auditLogColumns())

			req := newAuditLogRequest(tenantID)
			req.Token = pagination.EncodeTimeUUIDRecovery(test.direction, now, boundaryID)
			resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListAuditLogs: %v", err)
			}
			if len(resp.AuditLogs) != 0 {
				t.Fatalf("audit_logs = %d rows, want an empty page", len(resp.AuditLogs))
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

func TestListAuditLogsInvalidToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)
	req := newAuditLogRequest(tenantID)
	req.Token = "not-a-valid-token"

	_, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListAuditLogs code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	if err.Error() != "invalid_argument: token is invalid" {
		t.Fatalf("error = %q, want token internals hidden", err)
	}
	assertExpectations(t, mock)
}

func TestListAuditLogsRejectsAnotherFiltersToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	since := pagination.NewListKey("created_at_desc").
		Value("action", "series_created").
		Time("created_from", time.Date(2026, time.March, 1, 0, 0, 0, 0, time.UTC), true)
	boundary := since.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID)

	tests := map[string]struct {
		token                                   string
		actorID, action, createdFrom, createdTo string
	}{
		"another action":       {token: boundary, action: "series_deleted", createdFrom: "2026-03-01T00:00:00Z"},
		"another created_from": {token: boundary, action: "series_created", createdFrom: "2026-03-02T00:00:00Z"},
		"a created_to added":   {token: boundary, action: "series_created", createdFrom: "2026-03-01T00:00:00Z", createdTo: "2026-04-01T00:00:00Z"},
		"an actor key added":   {token: boundary, actorID: uuid.Must(uuid.NewV7()).String(), action: "series_created", createdFrom: "2026-03-01T00:00:00Z"},
		"no filter":            {token: boundary},
		"a recovery token":     {token: since.EncodeTimeUUIDRecovery(pagination.Backward, boundaryAt, boundaryID), action: "series_deleted", createdFrom: "2026-03-01T00:00:00Z"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAuditLogClient(t, tenantID, uuid.Must(uuid.NewV7()), boundaryAt)

			req := newAuditLogRequest(tenantID)
			req.ActorUserId = tt.actorID
			req.Action = tt.action
			req.CreatedFrom = tt.createdFrom
			req.CreatedTo = tt.createdTo
			req.Token = tt.token
			_, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
			if err == nil || err.Error() != "invalid_argument: token is invalid" {
				t.Fatalf("ListAuditLogs error = %v, want invalid_argument for another filter", err)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListAuditLogsPassesEachFilterToItsQuery(t *testing.T) {
	actorID := uuid.Must(uuid.NewV7())
	createdFrom := time.Date(2026, time.March, 1, 0, 0, 0, 0, time.UTC)
	createdTo := time.Date(2026, time.April, 1, 0, 0, 0, 0, time.UTC)
	boundaryAt := time.Date(2026, time.March, 15, 0, 0, 0, 0, time.UTC)
	boundaryID := uuid.Must(uuid.NewV7())
	previousPage := pagination.NewListKey("created_at_desc").
		Value("action", "series_created").
		Time("created_from", createdFrom, true).
		Time("created_to", createdTo, true).
		Value("actor_user_id", actorID.String()).
		EncodeTimeUUID(pagination.Backward, boundaryAt, boundaryID)

	tests := map[string]struct {
		token        string
		wantQuery    string
		wantCursorID uuid.NullUUID
		wantCursorAt sql.NullTime
	}{
		"first page": {
			wantQuery: dbmodels.ListAuditLogsByTenantDesc,
		},
		"previous page": {
			token:        previousPage,
			wantQuery:    dbmodels.ListAuditLogsByTenantAsc,
			wantCursorID: uuid.NullUUID{UUID: boundaryID, Valid: true},
			wantCursorAt: sql.NullTime{Time: boundaryAt, Valid: true},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAuditLogClient(t, tenantID, uuid.Must(uuid.NewV7()), boundaryAt)
			mock.ExpectQuery(regexp.QuoteMeta(tt.wantQuery)).
				WithArgs(
					tenantID,
					uuid.NullUUID{UUID: actorID, Valid: true},
					sql.NullString{String: "series_created", Valid: true},
					sql.NullTime{Time: createdFrom, Valid: true},
					sql.NullTime{Time: createdTo, Valid: true},
					tt.wantCursorID,
					false,
					tt.wantCursorAt,
					int32(21),
				).
				WillReturnRows(addAuditLogRow(auditLogColumns(), uuid.Must(uuid.NewV7()), tenantID, actorID, "series_created", "success", boundaryAt))

			req := newAuditLogRequest(tenantID)
			req.ActorUserId = " " + actorID.String() + " "
			req.Action = " series_created "
			req.CreatedFrom = " 2026-03-01T09:00:00+09:00 "
			req.CreatedTo = " 2026-04-01T09:00:00+09:00 "
			req.Token = tt.token
			resp, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListAuditLogs: %v", err)
			}
			if len(resp.AuditLogs) != 1 {
				t.Fatalf("audit_logs = %d rows, want the one the filtered query answered", len(resp.AuditLogs))
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListAuditLogsRefusesAnInvalidPeriod(t *testing.T) {
	tests := map[string]struct {
		createdFrom, createdTo, wantError string
	}{
		"created_from without a time": {
			createdFrom: "2026-03-01",
			createdTo:   "2026-04-01T00:00:00Z",
			wantError:   "invalid_argument: created_from must be RFC3339",
		},
		"created_to without a time": {
			createdFrom: "2026-03-01T00:00:00Z",
			createdTo:   "2026-04-01",
			wantError:   "invalid_argument: created_to must be RFC3339",
		},
		"created_from after created_to": {
			createdFrom: "2026-04-01T00:00:00Z",
			createdTo:   "2026-03-01T00:00:00Z",
			wantError:   "invalid_argument: created_from must be before created_to",
		},
		"created_from equal to created_to": {
			createdFrom: "2026-03-01T00:00:00Z",
			createdTo:   "2026-03-01T09:00:00+09:00",
			wantError:   "invalid_argument: created_from must be before created_to",
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newAuditLogClient(t, tenantID, uuid.Must(uuid.NewV7()), time.Now().UTC())

			req := newAuditLogRequest(tenantID)
			req.CreatedFrom = tt.createdFrom
			req.CreatedTo = tt.createdTo
			_, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), req)
			if err == nil || err.Error() != tt.wantError {
				t.Fatalf("ListAuditLogs error = %v, want %q", err, tt.wantError)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListAuditLogsDatabaseErrorIsHidden(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newAuditLogClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAuditLogsByTenantDesc)).
		WithArgs(
			tenantID,
			uuid.NullUUID{},
			sql.NullString{},
			sql.NullTime{},
			sql.NullTime{},
			uuid.NullUUID{},
			false,
			sql.NullTime{},
			int32(21),
		).
		WillReturnError(errors.New(`pq: relation "audit_logs" does not exist`))

	_, err := client.ListAuditLogs(testutil.WithBearer(context.Background(), sessionToken), newAuditLogRequest(tenantID))
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListAuditLogs code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertExpectations(t, mock)
}
