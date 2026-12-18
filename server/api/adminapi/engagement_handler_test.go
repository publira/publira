package adminapi

import (
	"context"
	"database/sql"
	"regexp"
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
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/readthrough"
	"github.com/publira/publira/server/internal/testutil"
)

func episodeReadThroughColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"episode_id",
		"complete_count",
		"member_view_count",
		"episode_public_id",
		"episode_title",
		"series_id",
		"series_public_id",
		"series_title",
	})
}

func newEngagementClient(
	t *testing.T,
	tenantID, userID uuid.UUID,
	now time.Time,
) (publiraadminv1connect.AdminEngagementServiceClient, sqlmock.Sqlmock, string) {
	t.Helper()
	testServer, mock := newTestAdminServer(t)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	return publiraadminv1connect.NewAdminEngagementServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock, sessionToken
}

func newEpisodeReadThroughRequest(
	tenantID uuid.UUID,
	token string,
) *publiraadminv1.ListEpisodeReadThroughRequest {
	req := &publiraadminv1.ListEpisodeReadThroughRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  token,
	}
	return req
}

// responseListKey is the list key of the period a response reports, so that
// decoding its tokens does not depend on the clock still reading the same day.
func responseListKey(t *testing.T, resp *publiraadminv1.ListEpisodeReadThroughResponse) pagination.ListKey {
	t.Helper()
	start, err := time.Parse(time.DateOnly, resp.PeriodStart)
	if err != nil {
		t.Fatalf("period_start %q: %v", resp.PeriodStart, err)
	}
	end, err := time.Parse(time.DateOnly, resp.PeriodEnd)
	if err != nil {
		t.Fatalf("period_end %q: %v", resp.PeriodEnd, err)
	}
	return episodeReadThroughListKey(readthrough.Period{Start: start, End: end})
}

func TestListEpisodeReadThroughReturnsCountsAndTotals(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	firstEpisodeID := uuid.Must(uuid.NewV7())
	secondEpisodeID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeReadThroughTotals)).
		WithArgs(tenantID, sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"complete_count", "member_view_count"}).
			AddRow(int64(9), int64(30)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeReadThroughDesc)).
		WithArgs(
			tenantID,
			uuid.NullUUID{},
			false,
			sql.NullInt64{},
			int32(21),
			sqlmock.AnyArg(),
			sqlmock.AnyArg(),
		).
		WillReturnRows(episodeReadThroughColumns().
			AddRow(firstEpisodeID, int64(7), int64(20), "EPISODE1", "First", seriesID, "SERIES1", "Series One").
			AddRow(secondEpisodeID, int64(2), int64(10), "EPISODE2", "Second", seriesID, "SERIES1", "Series One"))

	resp, err := client.ListEpisodeReadThrough(testutil.WithBearer(context.Background(), sessionToken), newEpisodeReadThroughRequest(tenantID, ""))
	if err != nil {
		t.Fatalf("ListEpisodeReadThrough: %v", err)
	}
	if len(resp.Episodes) != 2 {
		t.Fatalf("episodes count = %d, want 2", len(resp.Episodes))
	}
	if got := resp.Episodes[0]; got.EpisodeId != firstEpisodeID.String() || got.SeriesId != seriesID.String() {
		t.Fatalf("first episode = %s of %s, want %s of %s", got.EpisodeId, got.SeriesId, firstEpisodeID, seriesID)
	}
	if got := resp.Episodes[0].CompleteCount; got != 7 {
		t.Fatalf("first complete_count = %d, want 7", got)
	}
	if got := resp.Episodes[0].MemberViewCount; got != 20 {
		t.Fatalf("first member_view_count = %d, want 20", got)
	}
	if got := resp.TotalCompleteCount; got != 9 {
		t.Fatalf("total_complete_count = %d, want 9", got)
	}
	if got := resp.TotalMemberViewCount; got != 30 {
		t.Fatalf("total_member_view_count = %d, want 30", got)
	}
	if resp.PeriodStart == "" || resp.PeriodEnd == "" {
		t.Fatalf("period = %q..%q, want both dates named", resp.PeriodStart, resp.PeriodEnd)
	}
	// The zone the period was counted in comes back with it, so the screen
	// names the same one the server used rather than a zone of its own.
	if got := resp.TimeZone; got != "UTC" {
		t.Fatalf("time_zone = %q, want the tenant's UTC", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListEpisodeReadThroughPagesOnTheCompletionKeyset(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	boundaryID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeReadThroughTotals)).
		WithArgs(tenantID, sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"complete_count", "member_view_count"}).
			AddRow(int64(7), int64(20)))
	// Over-fetching by one is what tells the handler another page exists.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeReadThroughDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullInt64{}, int32(2), sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(episodeReadThroughColumns().
			AddRow(boundaryID, int64(5), int64(12), "EPISODE1", "First", uuid.Must(uuid.NewV7()), "SERIES1", "Series One").
			AddRow(uuid.Must(uuid.NewV7()), int64(2), int64(8), "EPISODE2", "Second", uuid.Must(uuid.NewV7()), "SERIES1", "Series One"))

	req := newEpisodeReadThroughRequest(tenantID, "")
	req.Limit = 1
	resp, err := client.ListEpisodeReadThrough(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListEpisodeReadThrough: %v", err)
	}
	if len(resp.Episodes) != 1 {
		t.Fatalf("episodes count = %d, want 1", len(resp.Episodes))
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token to the following page")
	}

	cursor, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("Decode(next_token): %v", err)
	}
	keys, err := responseListKey(t, resp).DecodeCountUUID(cursor)
	if err != nil {
		t.Fatalf("DecodeCountUUID: %v", err)
	}
	if keys.Count != 5 || keys.ID != boundaryID {
		t.Fatalf("next_token keys = (%d, %s), want (5, %s)", keys.Count, keys.ID, boundaryID)
	}
	assertExpectations(t, mock)
}

func TestListEpisodeReadThroughRecoversFromAnEmptyPage(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	boundaryID := uuid.Must(uuid.NewV7())
	// The test tenant's zone is UTC.
	period := readthrough.Resolve(time.Now(), time.UTC)
	token := episodeReadThroughListKey(period).EncodeCountUUID(pagination.Forward, 5, boundaryID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeReadThroughTotals)).
		WithArgs(tenantID, sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"complete_count", "member_view_count"}).
			AddRow(int64(0), int64(0)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeReadThroughDesc)).
		WithArgs(
			tenantID,
			uuid.NullUUID{UUID: boundaryID, Valid: true},
			false,
			sql.NullInt64{Int64: 5, Valid: true},
			int32(21),
			sqlmock.AnyArg(),
			sqlmock.AnyArg(),
		).
		WillReturnRows(episodeReadThroughColumns())

	resp, err := client.ListEpisodeReadThrough(testutil.WithBearer(context.Background(), sessionToken), newEpisodeReadThroughRequest(tenantID, token))
	if err != nil {
		t.Fatalf("ListEpisodeReadThrough: %v", err)
	}
	if len(resp.Episodes) != 0 {
		t.Fatalf("episodes count = %d, want 0", len(resp.Episodes))
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a recovery token back to the page the client came from")
	}
	cursor, err := pagination.Decode(resp.PreviousToken)
	if err != nil {
		t.Fatalf("Decode(previous_token): %v", err)
	}
	keys, err := responseListKey(t, resp).DecodeCountUUID(cursor)
	if err != nil {
		t.Fatalf("DecodeCountUUID: %v", err)
	}
	if !keys.Inclusive {
		t.Fatal("recovery token is not inclusive, so it cannot return the boundary row")
	}
	assertExpectations(t, mock)
}

func TestListEpisodeReadThroughRejectsMalformedToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	_, err := client.ListEpisodeReadThrough(
		testutil.WithBearer(context.Background(), sessionToken),
		newEpisodeReadThroughRequest(tenantID, "not-a-token"),
	)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}

func TestListEpisodeReadThroughRefusesATokenFromAnotherPeriod(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	// A token issued the day before, whose window has slid on by one day since.
	// The test tenant's zone is UTC.
	yesterday := readthrough.Resolve(time.Now().AddDate(0, 0, -1), time.UTC)
	token := episodeReadThroughListKey(yesterday).EncodeCountUUID(pagination.Forward, 5, uuid.Must(uuid.NewV7()))

	_, err := client.ListEpisodeReadThrough(
		testutil.WithBearer(context.Background(), sessionToken),
		newEpisodeReadThroughRequest(tenantID, token),
	)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}

func TestListEpisodeReadThroughRefusesATokenWithoutAPeriod(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newEngagementClient(t, tenantID, userID, now)

	// The shape of a token the previous release issued, which named no period.
	token := pagination.EncodeCountUUID(pagination.Forward, 5, uuid.Must(uuid.NewV7()))

	_, err := client.ListEpisodeReadThrough(
		testutil.WithBearer(context.Background(), sessionToken),
		newEpisodeReadThroughRequest(tenantID, token),
	)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}
