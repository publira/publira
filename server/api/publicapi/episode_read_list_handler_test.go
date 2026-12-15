package publicapi

import (
	"context"
	"database/sql"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func episodeReadRows() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id", "read_at", "episode_id", "episode_public_id", "episode_title", "episode_title_locale", "episode_order_index", "series_id", "series_public_id", "series_title", "series_title_locale", "series_eye_catch_image_id", "series_age_rating",
	})
}

func addEpisodeReadRow(rows *sqlmock.Rows, id uuid.UUID, readAt time.Time) *sqlmock.Rows {
	return rows.AddRow(id, readAt, uuid.Must(uuid.NewV7()), "EPISODE"+id.String(), "Episode title", "ja", int32(3), uuid.Must(uuid.NewV7()), "SERIES001", "Series title", "ja", uuid.NullUUID{}, sql.NullString{String: "all", Valid: true})
}

func assertEpisodeReadEpisodeIDs(t *testing.T, reads []*publirav1.MyEpisodeRead, want []uuid.UUID) {
	t.Helper()
	got := make([]string, 0, len(reads))
	for _, read := range reads {
		got = append(got, read.Episode.GetPublicId())
	}
	wantStrings := make([]string, 0, len(want))
	for _, id := range want {
		wantStrings = append(wantStrings, "EPISODE"+id.String())
	}
	if !slices.Equal(got, wantStrings) {
		t.Fatalf("episode public IDs = %v, want %v", got, wantStrings)
	}
}

func assertEpisodeReadToken(t *testing.T, raw string, wantDirection pagination.Direction, wantTime time.Time, wantID uuid.UUID) {
	t.Helper()
	cursor, err := decodeSurfaceToken(raw, "web")
	if err != nil {
		t.Fatalf("decodeSurfaceToken(%q): %v", raw, err)
	}
	keys, err := pagination.DecodeTimeUUID(cursor)
	if err != nil {
		t.Fatalf("DecodeTimeUUID(%q): %v", raw, err)
	}
	if cursor.Direction != wantDirection || !keys.Time.Equal(wantTime) || keys.ID != wantID || keys.Inclusive {
		t.Fatalf("token = %+v %+v, want direction=%q time=%s id=%s inclusive=false", cursor, keys, wantDirection, wantTime, wantID)
	}
}

func TestEpisodeReadListReturnsTheReadersOwnHistory(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	readID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	expectMemberScope(mock, userID)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyEpisodeReadsDesc)).
		WithArgs("ja", tenantID, userID, "web", sql.NullTime{}, false, uuid.NullUUID{}, int32(21)).
		WillReturnRows(addEpisodeReadRow(episodeReadRows(), readID, now))
	expectNoEpisodeEyeCatches(mock, tenantID)

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	responseCtx, responseCall := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())))
	response, err := client.ListMyEpisodeReads(responseCtx, &publirav1.ListMyEpisodeReadsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListMyEpisodeReads: %v", err)
	}
	if len(response.Reads) != 1 {
		t.Fatalf("read count = %d, want 1", len(response.Reads))
	}
	read := response.Reads[0]
	if read.Episode.GetPublicId() != "EPISODE"+readID.String() || read.Episode.GetOrderIndex() != 3 {
		t.Fatalf("episode = %+v, want the finished episode and its number", read.Episode)
	}
	if read.Series.GetPublicId() != "SERIES001" || read.Series.GetTitle() != "Series title" {
		t.Fatalf("series = %+v, want the episode's own series", read.Series)
	}
	if got, want := read.ReadAt, now.Format(time.RFC3339Nano); got != want {
		t.Fatalf("read_at = %q, want %q", got, want)
	}
	if got := responseCall.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	assertPublicExpectations(t, mock)
}

func TestEpisodeReadListForwardPageReturnsNeighborTokens(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	cursorID := uuid.Must(uuid.NewV7())
	firstID := uuid.Must(uuid.NewV7())
	secondID := uuid.Must(uuid.NewV7())
	extraID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	cursorAt := now.Add(-time.Minute)
	firstAt := cursorAt.Add(-time.Minute)
	secondAt := firstAt.Add(-time.Minute)

	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	expectMemberScope(mock, userID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyEpisodeReadsDesc)).
		WithArgs(
			"ja",
			tenantID,
			userID,
			"web",
			sql.NullTime{Time: cursorAt, Valid: true},
			false,
			uuid.NullUUID{UUID: cursorID, Valid: true},
			int32(3),
		).
		WillReturnRows(addEpisodeReadRow(addEpisodeReadRow(addEpisodeReadRow(episodeReadRows(), firstID, firstAt), secondID, secondAt), extraID, secondAt.Add(-time.Minute)))
	expectNoEpisodeEyeCatches(mock, tenantID)

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyEpisodeReads(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyEpisodeReadsRequest{
		Limit:  2,
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  onWeb(pagination.EncodeTimeUUID(pagination.Forward, cursorAt, cursorID)),
	})
	if err != nil {
		t.Fatalf("ListMyEpisodeReads: %v", err)
	}
	assertEpisodeReadEpisodeIDs(t, response.Reads, []uuid.UUID{firstID, secondID})
	assertEpisodeReadToken(t, response.PreviousToken, pagination.Backward, firstAt, firstID)
	assertEpisodeReadToken(t, response.NextToken, pagination.Forward, secondAt, secondID)
	assertPublicExpectations(t, mock)
}

func TestEpisodeReadListBackwardPageReturnsDisplayOrderAndNeighborTokens(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	cursorID := uuid.Must(uuid.NewV7())
	oldestID := uuid.Must(uuid.NewV7())
	middleID := uuid.Must(uuid.NewV7())
	newestID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	cursorAt := now.Add(-4 * time.Minute)
	oldestAt := cursorAt.Add(time.Minute)
	middleAt := oldestAt.Add(time.Minute)

	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	expectMemberScope(mock, userID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyEpisodeReadsAsc)).
		WithArgs(
			"ja",
			tenantID,
			userID,
			"web",
			sql.NullTime{Time: cursorAt, Valid: true},
			false,
			uuid.NullUUID{UUID: cursorID, Valid: true},
			int32(3),
		).
		WillReturnRows(addEpisodeReadRow(addEpisodeReadRow(addEpisodeReadRow(episodeReadRows(), oldestID, oldestAt), middleID, middleAt), newestID, middleAt.Add(time.Minute)))
	expectNoEpisodeEyeCatches(mock, tenantID)

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	response, err := client.ListMyEpisodeReads(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyEpisodeReadsRequest{
		Limit:  2,
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  onWeb(pagination.EncodeTimeUUID(pagination.Backward, cursorAt, cursorID)),
	})
	if err != nil {
		t.Fatalf("ListMyEpisodeReads: %v", err)
	}
	assertEpisodeReadEpisodeIDs(t, response.Reads, []uuid.UUID{middleID, oldestID})
	assertEpisodeReadToken(t, response.PreviousToken, pagination.Backward, middleAt, middleID)
	assertEpisodeReadToken(t, response.NextToken, pagination.Forward, oldestAt, oldestID)
	assertPublicExpectations(t, mock)
}

func TestEpisodeReadListEmptyPagesReturnRecoveryTokens(t *testing.T) {
	tests := []struct {
		name              string
		direction         pagination.Direction
		inclusive         bool
		query             string
		wantPreviousToken string
		wantNextToken     string
	}{
		{
			name:              "forward page",
			direction:         pagination.Forward,
			query:             dbmodels.ListMyEpisodeReadsDesc,
			wantPreviousToken: "recovery backward",
		},
		{
			name:          "backward page",
			direction:     pagination.Backward,
			query:         dbmodels.ListMyEpisodeReadsAsc,
			wantNextToken: "recovery forward",
		},
		{
			name:      "inclusive recovery page",
			direction: pagination.Forward,
			inclusive: true,
			query:     dbmodels.ListMyEpisodeReadsDesc,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			cursorID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			cursorAt := now.Add(-time.Minute)

			testServer, mock := newTestPublicServer(t)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			expectAuthSession(mock, tenantID, userID, now)
			expectMemberScope(mock, userID)
			mock.ExpectQuery(regexp.QuoteMeta(tt.query)).
				WithArgs(
					"ja",
					tenantID,
					userID,
					"web",
					sql.NullTime{Time: cursorAt, Valid: true},
					tt.inclusive,
					uuid.NullUUID{UUID: cursorID, Valid: true},
					int32(3),
				).
				WillReturnRows(episodeReadRows())

			token := onWeb(pagination.EncodeTimeUUID(tt.direction, cursorAt, cursorID))
			if tt.inclusive {
				token = onWeb(pagination.EncodeTimeUUIDRecovery(tt.direction, cursorAt, cursorID))
			}
			client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			response, err := client.ListMyEpisodeReads(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyEpisodeReadsRequest{
				Limit:  2,
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Token:  token,
			})
			if err != nil {
				t.Fatalf("ListMyEpisodeReads: %v", err)
			}

			wantPreviousToken := tt.wantPreviousToken
			if wantPreviousToken == "recovery backward" {
				wantPreviousToken = onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Backward, cursorAt, cursorID))
			}
			wantNextToken := tt.wantNextToken
			if wantNextToken == "recovery forward" {
				wantNextToken = onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Forward, cursorAt, cursorID))
			}
			if response.PreviousToken != wantPreviousToken || response.NextToken != wantNextToken {
				t.Fatalf("tokens = (%q, %q), want (%q, %q)", response.PreviousToken, response.NextToken, wantPreviousToken, wantNextToken)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestEpisodeReadListRejectsInvalidToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	expectMemberScope(mock, userID)

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListMyEpisodeReads(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.ListMyEpisodeReadsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  "not-a-token",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListMyEpisodeReads code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertPublicExpectations(t, mock)
}

func TestEpisodeReadListRequiresSignIn(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListMyEpisodeReads(context.Background(), &publirav1.ListMyEpisodeReadsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListMyEpisodeReads code = %v, want %v", connect.CodeOf(err), connect.CodeUnauthenticated)
	}
	assertPublicExpectations(t, mock)
}
