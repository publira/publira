package publicapi

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

type readingPositionFixture struct {
	client   publirav1connect.EpisodeReadServiceClient
	mock     sqlmock.Sqlmock
	tenantID uuid.UUID
	userID   uuid.UUID
	now      time.Time
	// call is the CallInfo of the fixture's latest RPC, which carries the
	// response headers.
	call *connect.CallInfo
}

func newReadingPositionFixture(t *testing.T) *readingPositionFixture {
	t.Helper()

	testServer, mock := newTestPublicServer(t)
	fixture := &readingPositionFixture{
		client:   publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))),
		mock:     mock,
		tenantID: uuid.Must(uuid.NewV7()),
		userID:   uuid.Must(uuid.NewV7()),
		now:      time.Now().UTC().Truncate(time.Microsecond),
	}
	expectTenantScope(mock, fixture.tenantID, fixture.now)
	expectAuthSession(mock, fixture.tenantID, fixture.userID, fixture.now)
	return fixture
}

// The records the requests below name, by the IDs a response gives a client.
var (
	episode001ID         = uuid.MustParse("01920000-0000-7000-8000-000000000001")
	unavailableEpisodeID = uuid.MustParse("01920000-0000-7000-8000-0000000000ff")
	series001ID          = uuid.MustParse("01920000-0000-7000-8000-000000000101")
)

func (f *readingPositionFixture) save(episodeID string, pageIndex int32) (*publirav1.SaveReadingPositionResponse, error) {
	ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueTestPublicToken(f.tenantID.String())))
	f.call = call
	return f.client.SaveReadingPosition(ctx, &publirav1.SaveReadingPositionRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: f.tenantID.String()},
		EpisodeId: episodeID,
		PageIndex: pageIndex,
	})
}

func (f *readingPositionFixture) get(episodeID string) (*publirav1.GetMyReadingPositionResponse, error) {
	ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueTestPublicToken(f.tenantID.String())))
	f.call = call
	return f.client.GetMyReadingPosition(ctx, &publirav1.GetMyReadingPositionRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: f.tenantID.String()},
		EpisodeId: episodeID,
	})
}

func (f *readingPositionFixture) progress(seriesID string) (*publirav1.GetMySeriesProgressResponse, error) {
	ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueTestPublicToken(f.tenantID.String())))
	f.call = call
	return f.client.GetMySeriesProgress(ctx, &publirav1.GetMySeriesProgressRequest{
		Tenant:   &publiratypesv1.TenantContext{TenantId: f.tenantID.String()},
		SeriesId: seriesID,
	})
}

// expectFinishedEpisodes stands in for the finished-episode read every
// GetMySeriesProgress call makes before it looks for a progress row.
func (f *readingPositionFixture) expectFinishedEpisodes(seriesID uuid.UUID, publicIDs ...string) {
	rows := sqlmock.NewRows([]string{"public_id"})
	for _, publicID := range publicIDs {
		rows.AddRow(publicID)
	}
	f.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyFinishedEpisodePublicIDsInSeries)).
		WithArgs(f.tenantID, f.userID, seriesID).
		WillReturnRows(rows)
}

// expectSave stands in for the single statement that gates the episode and
// writes the position. A rejected page is the same row with the saved columns
// empty, which is what savedPageIndex nil produces.
func (f *readingPositionFixture) expectSave(episodeID uuid.UUID, pageIndex, episodePageCount int32, savedPageIndex any) {
	rows := sqlmock.NewRows([]string{"episode_id", "episode_page_count", "page_index", "page_count", "updated_at"})
	if savedPageIndex == nil {
		rows.AddRow(episodeID, episodePageCount, nil, nil, nil)
	} else {
		rows.AddRow(episodeID, episodePageCount, savedPageIndex, episodePageCount, f.now)
	}
	f.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.SaveEpisodeReadingPosition)).
		WithArgs(f.tenantID, episodeID, "web", f.userID, pageIndex).
		WillReturnRows(rows)
}

func TestSaveReadingPositionStoresThePageAndReturnsPrivateResponse(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectNoSavedPlatformPolicy(fixture.mock)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectSave(episode001ID, 11, 40, int32(11))

	response, err := fixture.save(episode001ID.String(), 11)
	if err != nil {
		t.Fatalf("SaveReadingPosition: %v", err)
	}
	position := response.Position
	if position == nil {
		t.Fatal("SaveReadingPosition returned no position")
	}
	if position.EpisodeId != episode001ID.String() || position.PageIndex != 11 || position.PageCount != 40 {
		t.Fatalf("position = %+v, want episode %s at 11 of 40", position, episode001ID)
	}
	if got, want := position.UpdatedAt, fixture.now.Format(time.RFC3339Nano); got != want {
		t.Fatalf("updated_at = %q, want %q", got, want)
	}
	if got := fixture.call.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestSaveReadingPositionRejectsAPageOutsideTheEpisode(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectNoSavedPlatformPolicy(fixture.mock)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectSave(episode001ID, 40, 40, nil)

	_, err := fixture.save(episode001ID.String(), 40)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SaveReadingPosition past the last page error = %v, want invalid_argument", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestSaveReadingPositionRejectsAnEpisodeWithNoPages(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectNoSavedPlatformPolicy(fixture.mock)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectSave(episode001ID, 0, 0, nil)

	_, err := fixture.save(episode001ID.String(), 0)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SaveReadingPosition on a pageless episode error = %v, want failed_precondition", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestSaveReadingPositionHidesUnavailableEpisodes(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectNoSavedPlatformPolicy(fixture.mock)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.SaveEpisodeReadingPosition)).
		WithArgs(fixture.tenantID, unavailableEpisodeID, "web", fixture.userID, int32(3)).
		WillReturnError(sql.ErrNoRows)

	_, err := fixture.save(unavailableEpisodeID.String(), 3)
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("SaveReadingPosition error = %v, want not_found", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestSaveReadingPositionRejectsABlankEpisodeID(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectNoSavedPlatformPolicy(fixture.mock)

	_, err := fixture.save("   ", 1)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SaveReadingPosition blank ID error = %v, want invalid_argument", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestSaveReadingPositionRequiresASession(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, time.Now())
	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))

	_, err := client.SaveReadingPosition(context.Background(), &publirav1.SaveReadingPositionRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		EpisodeId: episode001ID.String(),
		PageIndex: 1,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("SaveReadingPosition without a bearer error = %v, want unauthenticated", err)
	}
	assertPublicExpectations(t, mock)
}

func TestGetMyReadingPositionReturnsTheStoredPage(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMyEpisodeReadingPosition)).
		WithArgs(fixture.tenantID, fixture.userID, episode001ID, "web").
		WillReturnRows(sqlmock.NewRows([]string{"episode_id", "page_index", "page_count", "updated_at"}).
			AddRow(episode001ID, int32(11), int32(40), fixture.now))

	response, err := fixture.get(episode001ID.String())
	if err != nil {
		t.Fatalf("GetMyReadingPosition: %v", err)
	}
	position := response.Position
	if position == nil {
		t.Fatal("GetMyReadingPosition returned no position")
	}
	if position.EpisodeId != episode001ID.String() || position.PageIndex != 11 || position.PageCount != 40 {
		t.Fatalf("position = %+v, want episode %s at 11 of 40", position, episode001ID)
	}
	if got := fixture.call.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestGetMyReadingPositionIsEmptyWithoutOne(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMyEpisodeReadingPosition)).
		WithArgs(fixture.tenantID, fixture.userID, episode001ID, "web").
		WillReturnError(sql.ErrNoRows)

	response, err := fixture.get(episode001ID.String())
	if err != nil {
		t.Fatalf("GetMyReadingPosition: %v", err)
	}
	if response.Position != nil {
		t.Fatalf("position = %+v, want none", response.Position)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestGetMySeriesProgressReturnsTheLastOpenedEpisode(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectFinishedEpisodes(series001ID, "EPISODE001", "EPISODE002")
	episode003ID := uuid.Must(uuid.NewV7())
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMySeriesReadingProgress)).
		WithArgs("ja", fixture.tenantID, fixture.userID, series001ID, "web").
		WillReturnRows(sqlmock.NewRows([]string{
			"episode_id", "episode_public_id", "episode_title", "episode_title_locale", "order_index", "price", "reading_period_hours",
			"status", "scheduled_at", "published_at", "free_until", "page_index", "page_count", "updated_at", "is_finished",
		}).AddRow(episode003ID, "EPISODE003", "Episode 3", "ja", int32(3), int32(0), nil, "published", nil, fixture.now, nil, int32(11), int32(40), fixture.now, false))

	response, err := fixture.progress(series001ID.String())
	if err != nil {
		t.Fatalf("GetMySeriesProgress: %v", err)
	}
	progress := response.Progress
	if progress == nil {
		t.Fatal("GetMySeriesProgress returned no progress")
	}
	if progress.Episode.GetPublicId() != "EPISODE003" || progress.Episode.GetTitle() != "Episode 3" {
		t.Fatalf("episode = %+v, want EPISODE003", progress.Episode)
	}
	if progress.Position.GetEpisodeId() != episode003ID.String() || progress.Position.GetPageIndex() != 11 {
		t.Fatalf("position = %+v, want episode %s at 11", progress.Position, episode003ID)
	}
	if progress.IsFinished {
		t.Fatal("is_finished = true, want false")
	}
	if !slices.Equal(response.FinishedEpisodePublicIds, []string{"EPISODE001", "EPISODE002"}) {
		t.Fatalf("finished_episode_public_ids = %v, want the two finished episodes", response.FinishedEpisodePublicIds)
	}
	if got := fixture.call.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestGetMySeriesProgressIsEmptyForAnUnopenedSeries(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectFinishedEpisodes(series001ID)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMySeriesReadingProgress)).
		WithArgs("ja", fixture.tenantID, fixture.userID, series001ID, "web").
		WillReturnError(sql.ErrNoRows)

	response, err := fixture.progress(series001ID.String())
	if err != nil {
		t.Fatalf("GetMySeriesProgress: %v", err)
	}
	if response.Progress != nil {
		t.Fatalf("progress = %+v, want none", response.Progress)
	}
	if len(response.FinishedEpisodePublicIds) != 0 {
		t.Fatalf("finished_episode_public_ids = %v, want none", response.FinishedEpisodePublicIds)
	}
	assertPublicExpectations(t, fixture.mock)
}

// A reader can finish episodes without ever saving a position in one, so the
// finished list is reported even when there is no progress row behind it.
func TestGetMySeriesProgressReportsFinishedEpisodesWithoutAPosition(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	fixture.expectFinishedEpisodes(series001ID, "EPISODE001")
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetMySeriesReadingProgress)).
		WithArgs("ja", fixture.tenantID, fixture.userID, series001ID, "web").
		WillReturnError(sql.ErrNoRows)

	response, err := fixture.progress(series001ID.String())
	if err != nil {
		t.Fatalf("GetMySeriesProgress: %v", err)
	}
	if response.Progress != nil {
		t.Fatalf("progress = %+v, want none", response.Progress)
	}
	if !slices.Equal(response.FinishedEpisodePublicIds, []string{"EPISODE001"}) {
		t.Fatalf("finished_episode_public_ids = %v, want EPISODE001", response.FinishedEpisodePublicIds)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestGetMySeriesProgressRejectsABlankSeriesID(t *testing.T) {
	fixture := newReadingPositionFixture(t)

	_, err := fixture.progress("  ")
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("GetMySeriesProgress blank ID error = %v, want invalid_argument", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

// recentSeriesColumns is the keyset half of a recent series page: the series
// id and sort key, the episode to continue from, and the position when the
// reader may still open that episode's body.
func recentSeriesColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"series_id", "episode_id", "last_activity_at", "episode_public_id", "episode_title", "episode_title_locale", "order_index",
		"price", "reading_period_hours", "status", "scheduled_at", "published_at", "free_until",
		"page_index", "page_count", "position_updated_at",
	})
}

func (f *readingPositionFixture) recent(limit int32, token string) (*publirav1.ListMyRecentSeriesResponse, error) {
	ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueTestPublicToken(f.tenantID.String())))
	f.call = call
	return f.client.ListMyRecentSeries(ctx, &publirav1.ListMyRecentSeriesRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: f.tenantID.String()},
		Limit:  limit,
		Token:  token,
	})
}

func TestListMyRecentSeriesReturnsTheEpisodeToContinueFrom(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	resumed := uuid.Must(uuid.NewV7())
	started := uuid.Must(uuid.NewV7())
	activity := fixture.now.Add(-time.Hour)

	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesDesc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(recentSeriesColumns().
			AddRow(resumed, uuid.Must(uuid.NewV7()), fixture.now, "EPISODE003", "Episode 3", "ja", int32(3), int32(0), nil, "published", nil, fixture.now, nil, int32(11), int32(40), fixture.now).
			AddRow(started, uuid.Must(uuid.NewV7()), activity, "EPISODE004", "Episode 4", "ja", int32(4), int32(500), nil, "published", nil, activity, nil, nil, nil, nil))
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", fixture.tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(started, "SERIES002", "Started", "", "ja", "ongoing", []byte("{}"), "all", fixture.now, nil, nil, int32(0), []byte("[]"), []byte("[]"), []byte("[]"), []byte("{}")).
			AddRow(resumed, "SERIES001", "Resumed", "", "ja", "ongoing", []byte("{}"), "all", fixture.now, nil, nil, int32(0), []byte("[]"), []byte("[]"), []byte("[]"), []byte("{}")))

	expectNoEpisodeEyeCatches(fixture.mock, fixture.tenantID)
	expectReaderEpisodeAccess(fixture.mock, fixture.tenantID, fixture.userID)

	response, err := fixture.recent(2, "")
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	// The display query is unordered; the keyset scan is what decides the page
	// order, and the handler puts the rows back into it.
	items := make([]*publiratypesv1.Series, 0, len(response.Series))
	for _, item := range response.Series {
		items = append(items, item.GetSeries())
	}
	assertSeriesPublicIDs(t, items, "SERIES001", "SERIES002")

	first := response.Series[0]
	if got := first.GetEpisode().GetPublicId(); got != "EPISODE003" {
		t.Fatalf("episode = %q, want the unfinished EPISODE003", got)
	}
	if got := first.GetPosition().GetPageIndex(); got != 11 {
		t.Fatalf("position = %+v, want page 11", first.GetPosition())
	}
	if got, want := first.GetLastActivityAt(), fixture.now.Format(time.RFC3339Nano); got != want {
		t.Fatalf("last_activity_at = %q, want %q", got, want)
	}

	// A next episode the reader has never opened has no position to resume, and
	// a paid one they have not bought is offered all the same.
	second := response.Series[1]
	if got := second.GetEpisode().GetPublicId(); got != "EPISODE004" {
		t.Fatalf("episode = %q, want the next EPISODE004", got)
	}
	if second.GetPosition() != nil {
		t.Fatalf("position = %+v, want none for an episode never opened", second.GetPosition())
	}

	if response.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", response.PreviousToken)
	}
	if response.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", response.NextToken)
	}
	if got := fixture.call.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	assertPublicExpectations(t, fixture.mock)
}

// A page of rated series resolves the tenant's age rule once per rating rather
// than once per row.
func TestListMyRecentSeriesResolvesTheAgeRuleOncePerRating(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)

	const size = 3
	page, display := recentSeriesColumns(), seriesDetailColumns()
	access := sqlmock.NewRows(readerEpisodeAccessColumns)
	for i := range size {
		series, episode := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
		activity := fixture.now.Add(-time.Duration(i) * time.Hour)
		page.AddRow(series, episode, activity, fmt.Sprintf("EPISODE00%d", i), "Episode", "ja", int32(1), int32(500), nil, "published", nil, fixture.now, nil, nil, nil, nil)
		display.AddRow(series, fmt.Sprintf("SERIES00%d", i), "Rated", "", "ja", "ongoing", []byte("{}"), ageverification.RatingR18, fixture.now, nil, nil, int32(0), []byte("[]"), []byte("[]"), []byte("[]"), []byte("{}"))
		access.AddRow(episode, ageverification.RatingR18, false, true, false, int32(500), nil, nil, nil, nil)
	}
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesDesc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(page)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", fixture.tenantID, sqlmock.AnyArg()).
		WillReturnRows(display)
	expectNoEpisodeEyeCatches(fixture.mock, fixture.tenantID)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListReaderEpisodeAccessByIDs)).
		WithArgs(fixture.userID, fixture.tenantID, sqlmock.AnyArg()).
		WillReturnRows(access)
	expectTenantAgeVerification(fixture.mock, fixture.tenantID, fixture.now, ageverification.R18)

	response, err := fixture.recent(0, "")
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	if len(response.Series) != size {
		t.Fatalf("series = %d, want %d", len(response.Series), size)
	}
	for _, row := range response.Series {
		if row.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
			t.Fatalf("%s: access = %v, want age restricted", row.GetEpisode().GetPublicId(), row.Access)
		}
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesPagesForwardOnTheActivityCursor(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	series := uuid.Must(uuid.NewV7())
	boundary := uuid.Must(uuid.NewV7())
	activity := fixture.now.Add(-2 * time.Hour)

	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesDesc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{}, false, sql.NullTime{}, int32(2)).
		WillReturnRows(recentSeriesColumns().
			AddRow(series, uuid.Must(uuid.NewV7()), fixture.now, "EPISODE001", "Episode 1", "ja", int32(1), int32(0), nil, "published", nil, fixture.now, nil, int32(2), int32(20), fixture.now).
			AddRow(boundary, uuid.Must(uuid.NewV7()), activity, "EPISODE009", "Episode 9", "ja", int32(9), int32(0), nil, "published", nil, activity, nil, nil, nil, nil))
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", fixture.tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(series, "SERIES001", "Resumed", "", "ja", "ongoing", []byte("{}"), "all", fixture.now, nil, nil, int32(0), []byte("[]"), []byte("[]"), []byte("[]"), []byte("{}")))

	expectNoEpisodeEyeCatches(fixture.mock, fixture.tenantID)
	expectReaderEpisodeAccess(fixture.mock, fixture.tenantID, fixture.userID)

	response, err := fixture.recent(1, "")
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	// The over-fetched row is dropped from the page and is what says another
	// page exists; the token names the last row that stayed.
	if len(response.Series) != 1 {
		t.Fatalf("series = %d, want the single row of the page", len(response.Series))
	}
	want := onWeb(pagination.EncodeTimeUUID(pagination.Forward, fixture.now, series))
	if response.NextToken != want {
		t.Fatalf("next_token = %q, want the token of the last row on the page", response.NextToken)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesReadsTheBackwardDirectionAscending(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	series := uuid.Must(uuid.NewV7())
	boundary := uuid.Must(uuid.NewV7())
	token := onWeb(pagination.EncodeTimeUUID(pagination.Backward, fixture.now, boundary))

	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesAsc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{UUID: boundary, Valid: true}, false, sql.NullTime{Time: fixture.now, Valid: true}, int32(21)).
		WillReturnRows(recentSeriesColumns().
			AddRow(series, uuid.Must(uuid.NewV7()), fixture.now, "EPISODE001", "Episode 1", "ja", int32(1), int32(0), nil, "published", nil, fixture.now, nil, int32(2), int32(20), fixture.now))
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", fixture.tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(series, "SERIES001", "Resumed", "", "ja", "ongoing", []byte("{}"), "all", fixture.now, nil, nil, int32(0), []byte("[]"), []byte("[]"), []byte("[]"), []byte("{}")))

	expectNoEpisodeEyeCatches(fixture.mock, fixture.tenantID)
	expectReaderEpisodeAccess(fixture.mock, fixture.tenantID, fixture.userID)

	response, err := fixture.recent(0, token)
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	if len(response.Series) != 1 {
		t.Fatalf("series = %d, want the single row of the page", len(response.Series))
	}
	// The side the client came from is known to hold rows without asking.
	if response.NextToken == "" {
		t.Fatal("next_token is empty, want the way back to the page the client came from")
	}
	if response.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan ran out", response.PreviousToken)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesRecoversOnceFromAnEmptyPage(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	boundary := uuid.Must(uuid.NewV7())
	token := onWeb(pagination.EncodeTimeUUID(pagination.Forward, fixture.now, boundary))

	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesDesc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{UUID: boundary, Valid: true}, false, sql.NullTime{Time: fixture.now, Valid: true}, int32(21)).
		WillReturnRows(recentSeriesColumns())

	response, err := fixture.recent(0, token)
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	if len(response.Series) != 0 {
		t.Fatalf("series = %d, want none", len(response.Series))
	}
	want := onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Backward, fixture.now, boundary))
	if response.PreviousToken != want {
		t.Fatalf("previous_token = %q, want the recovery token back to the boundary row", response.PreviousToken)
	}
	if response.NextToken != "" {
		t.Fatalf("next_token = %q, want empty", response.NextToken)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesRecoversOnceFromAnEmptyBackwardPage(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)
	boundary := uuid.Must(uuid.NewV7())
	token := onWeb(pagination.EncodeTimeUUID(pagination.Backward, fixture.now, boundary))

	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyRecentSeriesAsc)).
		WithArgs(fixture.tenantID, fixture.userID, "web", "ja", uuid.NullUUID{UUID: boundary, Valid: true}, false, sql.NullTime{Time: fixture.now, Valid: true}, int32(21)).
		WillReturnRows(recentSeriesColumns())

	response, err := fixture.recent(0, token)
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	if len(response.Series) != 0 {
		t.Fatalf("series = %d, want none", len(response.Series))
	}
	want := onWeb(pagination.EncodeTimeUUIDRecovery(pagination.Forward, fixture.now, boundary))
	if response.NextToken != want {
		t.Fatalf("next_token = %q, want the recovery token back to the boundary row", response.NextToken)
	}
	if response.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty", response.PreviousToken)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesRejectsAMalformedToken(t *testing.T) {
	fixture := newReadingPositionFixture(t)
	expectMemberScope(fixture.mock, fixture.userID)

	_, err := fixture.recent(10, "not-a-token")
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListMyRecentSeries error = %v, want invalid_argument", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestListMyRecentSeriesRequiresASession(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, time.Now())
	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))

	_, err := client.ListMyRecentSeries(context.Background(), &publirav1.ListMyRecentSeriesRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListMyRecentSeries without a bearer error = %v, want unauthenticated", err)
	}
	assertPublicExpectations(t, mock)
}
