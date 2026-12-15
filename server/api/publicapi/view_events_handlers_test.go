package publicapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// capturedArg matches any bound parameter and remembers it, so a test can
// assert on a value the handler generated rather than one it was handed.
type capturedArg struct {
	value driver.Value
}

func (c *capturedArg) Match(v driver.Value) bool {
	c.value = v
	return true
}

func (c *capturedArg) uuid(t *testing.T) uuid.UUID {
	t.Helper()
	switch v := c.value.(type) {
	case uuid.UUID:
		return v
	case string:
		parsed, err := uuid.Parse(v)
		if err != nil {
			t.Fatalf("bound value %q is not a UUID: %v", v, err)
		}
		return parsed
	case nil:
		return uuid.Nil
	default:
		t.Fatalf("bound value %#v is not a UUID", v)
		return uuid.Nil
	}
}

// contentViewFixture is one reader reporting the episode detail page they
// opened: a published free episode, so nothing here needs a session and the
// only actor left is the anonymous one.
type contentViewFixture struct {
	client    publirav1connect.ContentViewServiceClient
	mock      sqlmock.Sqlmock
	tenantID  uuid.UUID
	seriesID  uuid.UUID
	episodeID uuid.UUID
}

func newContentViewFixture(t *testing.T) *contentViewFixture {
	t.Helper()

	testServer, mock := newTestPublicServer(t)
	fixture := &contentViewFixture{
		client:    publirav1connect.NewContentViewServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))),
		mock:      mock,
		tenantID:  uuid.Must(uuid.NewV7()),
		seriesID:  uuid.Must(uuid.NewV7()),
		episodeID: viewedEpisodeID,
	}

	now := time.Now()
	expectTenantScope(mock, fixture.tenantID, now)
	expectTenantLookup(mock, fixture.tenantID, "TENANT", now)
	// The client's allowance is charged against the platform policy, which the
	// test server reads once and keeps.
	expectNoSavedPlatformPolicy(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedEpisodeForTenant)).
		WithArgs("", fixture.tenantID, viewedEpisodeID, nil, "web").
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "public_id", "title", "title_locale", "order_index", "series_id", "price",
			"reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at",
			"series_public_id", "series_title", "series_title_locale", "series_eye_catch_image_id", "series_eye_catch_image_updated_at", "series_age_rating", "series_comment_mode", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "is_free", "free_until", "campaign_price", "campaign_ends_at", "rating_count",
			"purchase_availability", "published_locales",
		}).AddRow(
			fixture.episodeID, "EPISODE001", "Episode Title", "ja", int32(1), fixture.seriesID,
			int32(0), int32(24), nil, nil, int32(0), "published", nil, now.UTC(), "SERIES001", "Series Title", "ja", nil, nil, "all", nil, nil, nil, nil, nil, true, nil, nil, nil, int64(0), "all", []byte("{ja}")))
	return fixture
}

func episodeViewTarget(id string) *publirav1.ContentViewTarget {
	return &publirav1.ContentViewTarget{
		Type: publirav1.ContentViewTargetType_CONTENT_VIEW_TARGET_TYPE_EPISODE,
		Id:   id,
	}
}

func seriesViewTarget(id string) *publirav1.ContentViewTarget {
	return &publirav1.ContentViewTarget{
		Type: publirav1.ContentViewTargetType_CONTENT_VIEW_TARGET_TYPE_SERIES,
		Id:   id,
	}
}

// request records a view carrying the anonymous cookie, when there is one, and
// answers the response headers.
func (f *contentViewFixture) request(t *testing.T, cookie string) *connect.Header {
	t.Helper()

	ctx := context.Background()
	if cookie != "" {
		ctx = testutil.WithRequestHeader(ctx, "Cookie", anonymousIDCookieName+"="+cookie)
	}
	ctx, call := testutil.NewClientContext(ctx)
	if _, err := f.client.RecordContentView(ctx, newContentViewRequest(f.tenantID)); err != nil {
		t.Fatalf("RecordContentView: %v", err)
	}
	return call.ResponseHeader()
}

// viewedEpisodeID is the episode every view below is recorded for.
var viewedEpisodeID = uuid.MustParse("01920000-0000-7000-8000-00000000e001")

func newContentViewRequest(tenantID uuid.UUID) *publirav1.RecordContentViewRequest {
	return &publirav1.RecordContentViewRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Target: episodeViewTarget(viewedEpisodeID.String()),
	}
}

// mintedAnonymousID reads the identifier the response handed back, and fails
// when the response set no cookie at all.
func mintedAnonymousID(t *testing.T, header *connect.Header) uuid.UUID {
	t.Helper()

	setCookie := header.Values("Set-Cookie")
	response := http.Response{Header: http.Header{"Set-Cookie": setCookie}}
	for _, cookie := range response.Cookies() {
		if cookie.Name != anonymousIDCookieName {
			continue
		}
		id, ok := testutil.TokenManager().VerifyAnonymousID(cookie.Value)
		if !ok {
			t.Fatalf("Set-Cookie %s = %q, want an identifier this server signed", anonymousIDCookieName, cookie.Value)
		}
		return id
	}
	t.Fatalf("Set-Cookie = %v, want a %s cookie", setCookie, anonymousIDCookieName)
	return uuid.Nil
}

func TestRecordContentViewMintsAnonymousActorOnFirstView(t *testing.T) {
	fixture := newContentViewFixture(t)
	anonymousID := &capturedArg{}
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), fixture.tenantID, nil, anonymousID,
			fixture.seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	header := fixture.request(t, "")

	// The minted identifier has to be the one that was just recorded, or the
	// reader's next request would open a second actor for the same person.
	if got, want := anonymousID.uuid(t), mintedAnonymousID(t, header); got != want {
		t.Fatalf("recorded anonymous_id = %v, want the minted %v", got, want)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestRecordContentViewReusesTheAnonymousCookieItWasGiven(t *testing.T) {
	fixture := newContentViewFixture(t)
	existing := uuid.Must(uuid.NewV7())
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), fixture.tenantID, nil, existing,
			fixture.seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	header := fixture.request(t, signedAnonymousID(existing))

	// Re-issuing the cookie on every view would be harmless but pointless
	// traffic; more importantly it must not replace a working identifier.
	if got := header.Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie = %v, want none when the request already carried one", got)
	}
	assertPublicExpectations(t, fixture.mock)
}

// The series a view is filed under comes from the episode row the server read,
// not from anything the caller sent.
func TestRecordContentViewResolvesTheSeriesFromTheEpisodeRow(t *testing.T) {
	fixture := newContentViewFixture(t)
	seriesID := &capturedArg{}
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), fixture.tenantID, nil, sqlmock.AnyArg(),
			seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	fixture.request(t, "")

	if got := seriesID.uuid(t); got != fixture.seriesID {
		t.Fatalf("recorded series_id = %v, want the episode's series %v", got, fixture.seriesID)
	}
	assertPublicExpectations(t, fixture.mock)
}

// A cookie the server did not sign is a value the caller chose, and a caller
// choosing a fresh one per request would be a new viewer every time, so it is
// treated as absent: the view is filed under an identifier minted here, which
// the response hands back.
func TestRecordContentViewMintsAnActorForACookieItDidNotSign(t *testing.T) {
	forged := uuid.Must(uuid.NewV7())
	for name, cookie := range map[string]string{
		"a bare UUID":                forged.String(),
		"a MAC under another secret": auth.NewTokenManager([]byte("another-secret-of-at-least-32-bytes")).SignAnonymousID(forged),
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newContentViewFixture(t)
			anonymousID := &capturedArg{}
			fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
				WithArgs(
					sqlmock.AnyArg(), fixture.tenantID, nil, anonymousID,
					fixture.seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
				).
				WillReturnRows(sqlmock.NewRows(contentEventColumns()))

			header := fixture.request(t, cookie)

			recorded := anonymousID.uuid(t)
			if recorded == forged {
				t.Fatalf("recorded anonymous_id = %v, want the forged identifier refused", recorded)
			}
			if minted := mintedAnonymousID(t, header); recorded != minted {
				t.Fatalf("recorded anonymous_id = %v, want the minted %v", recorded, minted)
			}
			assertPublicExpectations(t, fixture.mock)
		})
	}
}

// A client past its allowance records nothing, signed in or not, and is told
// to come back later rather than handed an identifier it would spend on the
// next refused call.
func TestRecordContentViewRefusesAClientPastItsAllowance(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	policy := platformpolicy.Defaults()
	policy.ContentViewPerClient = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	server := newAPIServer(db, dbmodels.New(db), nil, testutil.TokenManager(), nil, slog.Default(), readerGuards{
		limiter: testutil.Limiter(),
		policy:  platformpolicy.Fixed(policy),
	}, nil, nil)
	server.acquireTenantConn = acquireMockTenantConn(db)
	testServer := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(testServer.Close)
	client := publirav1connect.NewContentViewServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))

	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedSeriesID)).
		WithArgs(tenantID, seriesID, "web").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(seriesID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedSeriesViewEvent)).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	recorded := forbidSeriesViewEventInsert(mock)

	request := &publirav1.RecordContentViewRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Target: seriesViewTarget(seriesID.String()),
	}
	if _, err := client.RecordContentView(context.Background(), request); err != nil {
		t.Fatalf("the first RecordContentView: %v", err)
	}
	respCtx, respCall := testutil.NewClientContext(context.Background())
	_, err = client.RecordContentView(respCtx, request)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second RecordContentView = %v, want resource_exhausted", err)
	}
	if recorded.value != nil {
		t.Fatalf("recorded event id = %v, want a refused view to record nothing", recorded.value)
	}
	if got := respCall.ResponseHeader().Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie = %v, want no identifier minted for a refused view", got)
	}
}

func TestRecordContentViewRecordsASeriesViewForASeriesTarget(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	expectNoSavedPlatformPolicy(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedSeriesID)).
		WithArgs(tenantID, seriesID, "web").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(seriesID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedSeriesViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), tenantID, nil, sqlmock.AnyArg(),
			seriesID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	client := publirav1connect.NewContentViewServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	if _, err := client.RecordContentView(context.Background(), &publirav1.RecordContentViewRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Target: seriesViewTarget(seriesID.String()),
	}); err != nil {
		t.Fatalf("RecordContentView: %v", err)
	}
	assertPublicExpectations(t, mock)
}

// A bearer this server cannot verify leaves the view anonymous, and an
// anonymous view with nothing to identify it is not recorded. web-storefront
// sends the cookie or the bearer and never both, and it keeps a minted
// identifier only from a call it made without a bearer, so minting here would
// open a fresh actor on every beacon a stale session sends — the unbounded
// actor growth this RPC exists to stop.
func TestRecordContentViewMintsNoActorForARejectedBearer(t *testing.T) {
	fixture := newContentViewFixture(t)
	// authenticateAccessToken re-reads the tenant before it verifies the token.
	expectTenantLookup(fixture.mock, fixture.tenantID, "TENANT", time.Now())
	recorded := forbidEpisodeViewEventInsert(fixture.mock)

	respCtx, respCall := testutil.NewClientContext(testutil.WithRequestHeader(context.Background(), "Authorization", "Bearer not-a-token"))
	_, err := fixture.client.RecordContentView(respCtx, newContentViewRequest(fixture.tenantID))
	if err != nil {
		t.Fatalf("RecordContentView: %v", err)
	}

	if recorded.value != nil {
		t.Fatalf("recorded event id = %v, want a rejected bearer to record nothing", recorded.value)
	}
	if got := respCall.ResponseHeader().Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie = %v, want no identifier minted for a rejected bearer", got)
	}
	// The registered insert stays deliberately unfulfilled, so the shared
	// expectation assertion does not apply here.
}

// The cookie is still the fallback: a caller that kept one is attributable even
// when the session it also sent is no longer good.
func TestRecordContentViewFallsBackToTheCookieForARejectedBearer(t *testing.T) {
	fixture := newContentViewFixture(t)
	expectTenantLookup(fixture.mock, fixture.tenantID, "TENANT", time.Now())
	existing := uuid.Must(uuid.NewV7())
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), fixture.tenantID, nil, existing,
			fixture.seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	ctx := testutil.WithRequestHeader(context.Background(), "Cookie", anonymousIDCookieName+"="+signedAnonymousID(existing))
	if _, err := fixture.client.RecordContentView(testutil.WithRequestHeader(ctx, "Authorization", "Bearer not-a-token"), newContentViewRequest(fixture.tenantID)); err != nil {
		t.Fatalf("RecordContentView: %v", err)
	}
	assertPublicExpectations(t, fixture.mock)
}

func TestRecordContentViewSkipsTheViewEventForAPrefetch(t *testing.T) {
	fixture := newContentViewFixture(t)
	// The insert is registered so the matcher can observe whether it ran:
	// leaving it out would let a recorded prefetch pass as a swallowed error.
	recorded := &capturedArg{}
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			sqlmock.AnyArg(), fixture.tenantID, sqlmock.AnyArg(), recorded,
			fixture.seriesID, fixture.episodeID, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))

	respCtx, respCall := testutil.NewClientContext(testutil.WithRequestHeader(context.Background(), "Sec-Purpose", "prefetch;prerender"))
	_, err := fixture.client.RecordContentView(respCtx, newContentViewRequest(fixture.tenantID))
	if err != nil {
		t.Fatalf("RecordContentView: %v", err)
	}

	if recorded.value != nil {
		t.Fatalf("recorded anonymous_id = %v, want a prefetch to record nothing", recorded.value)
	}
	// The identifier is still handed over: the navigation that follows the
	// prefetch is the one that counts, and it should already be attributable.
	mintedAnonymousID(t, respCall.ResponseHeader())
	// The registered insert stays deliberately unfulfilled, so the shared
	// expectation assertion does not apply here.
}

func TestRecordContentViewSucceedsWhenTheViewEventCannotBeWritten(t *testing.T) {
	fixture := newContentViewFixture(t)
	fixture.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WillReturnError(errors.New("content_events is unavailable"))

	fixture.request(t, "")

	assertPublicExpectations(t, fixture.mock)
}

// missingViewTargetID names no series and no episode.
var missingViewTargetID = uuid.MustParse("01920000-0000-7000-8000-00000000dead")

// A view is not a way to find out what exists: an unresolvable target fails
// before anything is written, the same way FollowService and RatingService
// answer one.
func TestRecordContentViewRejectsUnknownTarget(t *testing.T) {
	testCases := map[string]struct {
		target *publirav1.ContentViewTarget
		want   connect.Code
	}{
		"missing target":     {target: nil, want: connect.CodeInvalidArgument},
		"blank id":           {target: seriesViewTarget("   "), want: connect.CodeInvalidArgument},
		"a public id":        {target: seriesViewTarget("SERIES001"), want: connect.CodeInvalidArgument},
		"unspecified type":   {target: &publirav1.ContentViewTarget{Id: missingViewTargetID.String()}, want: connect.CodeInvalidArgument},
		"unpublished series": {target: seriesViewTarget(missingViewTargetID.String()), want: connect.CodeNotFound},
		"unpublished episode": {
			target: episodeViewTarget(missingViewTargetID.String()),
			want:   connect.CodeNotFound,
		},
	}
	for name, testCase := range testCases {
		t.Run(name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			expectTenantScope(mock, tenantID, time.Now())
			expectTenantLookup(mock, tenantID, "TENANT", time.Now())
			expectNoSavedPlatformPolicy(mock)
			switch testCase.target.GetType() {
			case publirav1.ContentViewTargetType_CONTENT_VIEW_TARGET_TYPE_SERIES:
				if testCase.want == connect.CodeNotFound {
					mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedSeriesID)).
						WithArgs(tenantID, missingViewTargetID, "web").
						WillReturnError(sql.ErrNoRows)
				}
			case publirav1.ContentViewTargetType_CONTENT_VIEW_TARGET_TYPE_EPISODE:
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedEpisodeForTenant)).
					WithArgs("", tenantID, missingViewTargetID, nil, "web").
					WillReturnError(sql.ErrNoRows)
			case publirav1.ContentViewTargetType_CONTENT_VIEW_TARGET_TYPE_UNSPECIFIED:
			}

			client := publirav1connect.NewContentViewServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			_, err := client.RecordContentView(context.Background(), &publirav1.RecordContentViewRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Target: testCase.target,
			})
			if connect.CodeOf(err) != testCase.want {
				t.Fatalf("RecordContentView code = %v, want %v (err=%v)", connect.CodeOf(err), testCase.want, err)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

// forbidEpisodeViewEventInsert registers the episode view-event insert as an
// observer of a write that must not happen, rather than as an expectation to
// fulfil.
//
// assertPublicExpectations cannot stand in for this. It reports only
// expectations that went unmet, and a query nobody registered fails inside
// sqlmock — where recordViewEvent logs the error and swallows it, because
// instrumentation must never fail the request it instruments. So an
// unregistered insert would run, be rejected, be swallowed, and leave the test
// green. Registering it means the write has somewhere to land where the test
// can see it.
func forbidEpisodeViewEventInsert(mock sqlmock.Sqlmock) *capturedArg {
	recorded := &capturedArg{}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedEpisodeViewEvent)).
		WithArgs(
			recorded, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
			sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))
	return recorded
}

// forbidSeriesViewEventInsert is the series counterpart.
func forbidSeriesViewEventInsert(mock sqlmock.Sqlmock) *capturedArg {
	recorded := &capturedArg{}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertDebouncedSeriesViewEvent)).
		WithArgs(
			recorded, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
			sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg(),
		).
		WillReturnRows(sqlmock.NewRows(contentEventColumns()))
	return recorded
}

// The detail reads are cached by their callers, so a fill of that cache carries
// no reader at all. Instrumenting them would mint a fresh actor per fill and
// leave a row behind for a page nobody opened. The unmet-expectation
// check is what proves no insert ran.
func TestGetEpisodeDetailRecordsNoViewEvent(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	now := time.Now()

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedEpisodeForTenant)).
		WithArgs("ja", tenantID, nil, "EPISODE001", "web").
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "public_id", "title", "title_locale", "order_index", "series_id", "price",
			"reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at",
			"series_public_id", "series_title", "series_title_locale", "series_eye_catch_image_id", "series_eye_catch_image_updated_at", "series_age_rating", "series_comment_mode", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "is_free", "free_until", "campaign_price", "campaign_ends_at", "rating_count",
			"purchase_availability", "published_locales",
		}).AddRow(
			episodeID, "EPISODE001", "Episode Title", "ja", int32(1), seriesID,
			int32(0), int32(24), nil, nil, int32(0), "published", nil, now.UTC(), "SERIES001", "Series Title", "ja", nil, nil, "all", nil, nil, nil, nil, nil, true, nil, nil, nil, int64(0), "all", []byte("{ja}")))
	expectEpisodeNeighborsLookup(mock, tenantID, seriesID, int32(1), episodeID)
	expectNextFreeEpisodeLookup(mock, tenantID, seriesID, int32(1), episodeID)
	expectEpisodeCreditsLookup(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeImagesByEpisodeID)).
		WithArgs(tenantID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "tenant_id", "episode_id", "display_order", "created_at",
			"content_type", "file_size_bytes", "width", "height",
		}))
	expectNoEpisodeEyeCatches(mock, tenantID)
	expectNoSavedPlatformPolicy(mock)
	expectNoTenantTipAmounts(mock, tenantID)
	recorded := forbidEpisodeViewEventInsert(mock)

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	respCtx, respCall := testutil.NewClientContext(context.Background())
	resp, err := client.GetEpisodeDetail(respCtx, &publirav1.GetEpisodeDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "EPISODE001",
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}

	if recorded.value != nil {
		t.Fatalf("recorded event id = %v, want a detail read to record nothing", recorded.value)
	}
	// No actor is minted either: a fill that was handed one would hand it on to
	// whichever reader the cached response is later served to.
	if got := respCall.ResponseHeader().Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie = %v, want a cached read to mint no actor", got)
	}
	// The registered insert stays deliberately unfulfilled, so the shared
	// expectation assertion does not apply; the body proves the reads ran.
	if got := resp.Episode.GetTitle(); got != "Episode Title" {
		t.Fatalf("episode title = %q, want the row the read returned", got)
	}
	if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE {
		t.Fatalf("access = %v, want the free body to be served", resp.Access)
	}
}

func TestGetSeriesDetailRecordsNoViewEvent(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	now := time.Now()

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetSeriesDetail)).
		WithArgs("web", "ja", "SERIES001", tenantID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "public_id", "title", "label_public_id", "label_name",
			"eye_catch_image_id", "eye_catch_image_updated_at", "synopsis", "title_locale",
			"status", "schedule_weekdays", "age_rating", "comment_mode",
			"free_episode_count", "creators",
			"genres", "tags", "episodes", "published_locales",
		}).AddRow(
			seriesID, "SERIES001", "Series Title", nil, nil, nil, nil,
			"Synopsis", "ja", "ongoing", []byte("{}"), "all", nil, int32(0), []byte(`[]`),
			[]byte(`[]`), []byte(`[]`), []byte(`[]`), []byte("{ja}"),
		))
	// The series states no comment mode, so the tenant's own is what the
	// detail read resolves it against.
	expectTenantCommentMode(mock, tenantID, now, "disabled")
	expectSeriesRating(mock, tenantID, seriesID, 0, 0)
	expectNoSeriesWaitFreeRule(mock, tenantID, seriesID)
	expectNoSeriesVolumes(mock, tenantID, seriesID)
	expectNoSavedPlatformPolicy(mock)
	recorded := forbidSeriesViewEventInsert(mock)

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	respCtx, respCall := testutil.NewClientContext(context.Background())
	resp, err := client.GetSeriesDetail(respCtx, &publirav1.GetSeriesDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "SERIES001",
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}

	if recorded.value != nil {
		t.Fatalf("recorded event id = %v, want a detail read to record nothing", recorded.value)
	}
	if got := respCall.ResponseHeader().Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie = %v, want a cached read to mint no actor", got)
	}
	if got := resp.Series.GetTitle(); got != "Series Title" {
		t.Fatalf("series title = %q, want the row the read returned", got)
	}
}
