package publicapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storeclients"
	"github.com/publira/publira/server/internal/tenantconn"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

func newTestPublicServer(t *testing.T) (*httptest.Server, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() {
		_ = db.Close()
	})
	server := httptest.NewServer(mustMockPublicHandler(t, db, dbmodels.New(db), nil))
	t.Cleanup(server.Close)
	return server, mock
}

// mustPublicHandler builds the handler the way the server does, so a test that
// is about the routes or the wiring exercises the real constructor. It fails
// the test when the environment holds flood control settings the server would
// refuse to start on.
func mustPublicHandler(t *testing.T, db *sql.DB, queries Querier, encryptor secretcrypto.SecretManager) http.Handler {
	t.Helper()
	return handlerFromServer(mustPublicServer(t, db, queries, encryptor))
}

// mustMockPublicHandler is mustPublicHandler over a sqlmock database, whose
// request connections come from [acquireMockTenantConn].
func mustMockPublicHandler(t *testing.T, db *sql.DB, queries Querier, encryptor secretcrypto.SecretManager) http.Handler {
	t.Helper()
	server := mustPublicServer(t, db, queries, encryptor)
	server.acquireTenantConn = acquireMockTenantConn(db)
	return handlerFromServer(server)
}

func mustPublicServer(t *testing.T, db *sql.DB, queries Querier, encryptor secretcrypto.SecretManager) *apiServer {
	t.Helper()

	// The read limit is the built-in one, as the server's would be with no
	// policy saved, so a test's queries are only the ones its call makes.
	api, err := New(db, nil, queries, nil, nil, slog.Default(), encryptor, testutil.TokenManager(), nil, nil, signin.VerifierConfig{}, nil, storeclients.Config{}, nil, nil, readguard.NewDefault(), nil, "", tenantorigin.HTTPS)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return api.server
}

// acquireMockTenantConn stands in for the connection the interceptor binds to
// the request's tenant, on a sqlmock database: it borrows a connection of the
// mock without the set_config calls that bind it, which the mock would have to
// be told to expect around every request. What the request does on the
// connection is still the mock's to answer, in the order the handler sends it.
func acquireMockTenantConn(db *sql.DB) func(context.Context, uuid.UUID, bool) (*sql.Conn, func(), error) {
	return func(ctx context.Context, _ uuid.UUID, _ bool) (*sql.Conn, func(), error) {
		conn, err := db.Conn(ctx)
		if err != nil {
			return nil, func() {}, err
		}
		return conn, func() { _ = conn.Close() }, nil
	}
}

type testStorageProvider struct{}

func (p *testStorageProvider) Upload(_ context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	return storage.UploadResult{
		Provider:  "s3",
		ObjectKey: req.ObjectKey,
		URL:       "s3://" + req.ObjectKey,
		SizeBytes: int64(len(req.Data)),
	}, nil
}

// testSupportedLocalesRow is a tenants.supported_locales value as the driver
// returns it: every locale, the set a tenant that predates the choice offers.
const testSupportedLocalesRow = "{ja,en,ko,zh-Hans,zh-Hant}"

func publicTenantColumns() []string {
	return []string{"id", "public_id", "domain", "name", "created_at", "status", "admin_domain", "timezone", "default_locale", "supported_locales", "image_domain", "deletion_requested_at"}
}

// episodeNeighbor is one row of the neighbour read GetEpisodeDetail performs
// once it has the episode: direction -1 is the episode before it in the series,
// 1 the one after.
type episodeNeighbor struct {
	direction int32
	// id is what the credit read that follows asks about, so a neighbour that
	// is credited has to be identified here as well as named.
	id         uuid.UUID
	publicID   string
	title      string
	orderIndex int32
	price      int32
	// isFree is the query's own answer, price 0 or an open free window, rather
	// than something a test derives from the price beside it.
	isFree bool
}

// expectEpisodeNeighborsLookup registers that read. Passing no neighbour is an
// episode with none, which is what the query returns at both ends of a series.
func expectEpisodeNeighborsLookup(
	mock sqlmock.Sqlmock,
	tenantID uuid.UUID,
	seriesID uuid.UUID,
	orderIndex int32,
	episodeID uuid.UUID,
	neighbors ...episodeNeighbor,
) {
	rows := sqlmock.NewRows([]string{"direction", "id", "public_id", "title", "title_locale", "order_index", "price", "is_free", "purchase_availability", "campaign_price", "campaign_ends_at"})
	for _, neighbor := range neighbors {
		rows.AddRow(neighbor.direction, neighbor.id, neighbor.publicID, neighbor.title, "ja", neighbor.orderIndex, neighbor.price, neighbor.isFree, "all", nil, nil)
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedEpisodeNeighborsForTenant)).
		WithArgs("ja", tenantID, seriesID, orderIndex, episodeID, "web").
		WillReturnRows(rows)
}

// expectNextFreeEpisodeLookup registers the read of the first episode after
// the one being read whose body is public right now. Passing no episode is a
// series with none left, which is what the query returns as no row.
func expectNextFreeEpisodeLookup(
	mock sqlmock.Sqlmock,
	tenantID uuid.UUID,
	seriesID uuid.UUID,
	orderIndex int32,
	episodeID uuid.UUID,
	next ...episodeNeighbor,
) {
	rows := sqlmock.NewRows([]string{"id", "public_id", "title", "title_locale", "order_index", "price", "purchase_availability"})
	for _, episode := range next {
		rows.AddRow(episode.id, episode.publicID, episode.title, "ja", episode.orderIndex, episode.price, "all")
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNextPublishedFreeEpisodeForTenant)).
		WithArgs("ja", tenantID, seriesID, orderIndex, episodeID, "web").
		WillReturnRows(rows)
}

// episodeEyeCatchVariantColumns are the columns of
// ListEpisodeEyeCatchVariantsByEpisodeIDs, the read that fills the eye-catch
// of the episodes an answer carries.
var episodeEyeCatchVariantColumns = []string{"episode_id", "episode_eye_catch_image_id", "image_updated_at", "id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height"}

// expectNoEpisodeEyeCatches answers that read for episodes none of which has
// an eye-catch of its own.
func expectNoEpisodeEyeCatches(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeEyeCatchVariantsByEpisodeIDs)).
		WithArgs(tenantID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows(episodeEyeCatchVariantColumns))
}

// readerEpisodeAccessColumns are the columns of ListReaderEpisodeAccessByIDs,
// the read that decides what a reader may do with each row of a list of theirs.
var readerEpisodeAccessColumns = []string{"id", "age_rating", "free_to_everyone", "has_grant", "finished", "price", "reading_period_hours", "free_until", "campaign_price", "campaign_ends_at"}

// expectReaderEpisodeAccess answers that read with no row, for a test about
// something other than the access.
func expectReaderEpisodeAccess(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListReaderEpisodeAccessByIDs)).
		WithArgs(userID, tenantID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows(readerEpisodeAccessColumns))
}

// publishedVolumeColumns are the columns of ListPublishedVolumesForSeries,
// the read that lists a series' volumes on sale beside its episodes.
var publishedVolumeColumns = []string{"id", "public_id", "title", "order_index", "price", "cover_image_id", "cover_image_updated_at", "published_at"}

// expectNoSeriesVolumes answers that read for a series with no volume on
// sale.
func expectNoSeriesVolumes(mock sqlmock.Sqlmock, tenantID, seriesID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedVolumesForSeries)).
		WithArgs(tenantID, seriesID, "web").
		WillReturnRows(sqlmock.NewRows(publishedVolumeColumns))
}

// expectEpisodePreviewImagesLookup registers the read of a withheld body's
// opening pages, answered with one page per given image id at 1200x1800.
func expectEpisodePreviewImagesLookup(mock sqlmock.Sqlmock, episodeID uuid.UUID, imageIDs ...uuid.UUID) {
	rows := sqlmock.NewRows([]string{"id", "display_order", "width", "height"})
	for index, imageID := range imageIDs {
		rows.AddRow(imageID, int32(index+1), int32(1200), int32(1800))
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodePreviewImagesByEpisodeID)).
		WithArgs(sqlmock.AnyArg(), episodeID, int32(2)).
		WillReturnRows(rows)
}

// episodeCredit is one row of the credit read GetEpisodeDetail performs for
// the episode it was asked about and its neighbours together.
type episodeCredit struct {
	episodeID    uuid.UUID
	publicID     string
	name         string
	rolePublicID string
	roleName     string
}

// expectEpisodeCreditsLookup registers that read. Passing no credit is an
// episode nobody is credited on, which is what an episode of a series with no
// credits bakes.
func expectEpisodeCreditsLookup(mock sqlmock.Sqlmock, credits ...episodeCredit) {
	rows := sqlmock.NewRows([]string{"episode_id", "public_id", "name", "profile_text", "icon_image_id", "icon_image_updated_at", "role_public_id", "role_name", "display_order", "source", "share_bps"})
	for index, credit := range credits {
		rows.AddRow(credit.episodeID, credit.publicID, credit.name, nil, nil, nil, credit.rolePublicID, credit.roleName, int32(index), "series", int32(0))
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEpisodeCreatorsByEpisodeIDs)).
		WillReturnRows(rows)
}

// expectTenantScope expects the tenant lookup tenantScopedQuerierInterceptor
// makes on the request's connection before anything else a request to a
// tenant-scoped RPC reads, answering an active tenant: the lookup that refuses
// a suspended tenant, and whose row the handler goes on with. A test that turns
// on the tenant's own settings expects one of the expectTenantLookup variants
// in its place.
func expectTenantScope(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
	expectTenantLookup(mock, tenantID, "TENANT", now)
}

// expectMemberScope expects the statement that binds the request's connection
// to userID as well as to its tenant, which the policies on what a reader keeps
// for themselves read.
func expectMemberScope(mock sqlmock.Sqlmock, userID uuid.UUID) {
	mock.ExpectExec(regexp.QuoteMeta(tenantconn.SetUserSQL)).
		WithArgs(userID.String()).
		WillReturnResult(sqlmock.NewResult(0, 0))
}

func expectTenantLookup(mock sqlmock.Sqlmock, tenantID uuid.UUID, publicID string, now time.Time) {
	expectTenantLookupWithSettings(mock, tenantID, publicID, now, "UTC", "ja")
}

func expectTenantLookupWithTimezone(mock sqlmock.Sqlmock, tenantID uuid.UUID, publicID string, now time.Time, timezone string) {
	expectTenantLookupWithSettings(mock, tenantID, publicID, now, timezone, "ja")
}

func expectTenantLookupWithDefaultLocale(mock sqlmock.Sqlmock, tenantID uuid.UUID, publicID string, now time.Time, defaultLocale string) {
	expectTenantLookupWithSettings(mock, tenantID, publicID, now, "UTC", defaultLocale)
}

func expectTenantLookupWithSettings(mock sqlmock.Sqlmock, tenantID uuid.UUID, publicID string, now time.Time, timezone, defaultLocale string) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(publicTenantColumns()).
			AddRow(tenantID, publicID, "tenant.example", "Tenant", now, "active", nil, timezone, defaultLocale, testSupportedLocalesRow, nil, nil))
}

// assertSeriesPublicIDs compares a series list against the public ids it should
// hold, in order. Order is the assertion in most of these cases, so a mismatch
// prints both lists rather than the first index that differs.
func assertSeriesPublicIDs(t *testing.T, items []*publiratypesv1.Series, want ...string) {
	t.Helper()

	got := seriesPublicIDs(items)
	if !slices.Equal(got, want) {
		t.Fatalf("series = %v, want %v", got, want)
	}
}

func contentRankingSnapshotColumns() []string {
	return []string{"id", "tenant_id", "ranking_key", "period_start", "period_end", "entity_type", "items", "algorithm_version", "computed_at", "genre_id", "surface", "age_rating"}
}

func contentEventColumns() []string {
	return []string{
		"id", "tenant_id", "event_type", "user_id", "anonymous_id", "actor_key",
		"series_id", "episode_id", "debounce_bucket", "rating_score",
		"source_table", "source_id", "payload", "occurred_at", "created_at",
	}
}

func assertPublicExpectations(t *testing.T, mock sqlmock.Sqlmock) {
	t.Helper()
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet SQL expectations: %v", err)
	}
}

// savedColumns holds the values of the columns a test is about, by column name.
type savedColumns map[string]driver.Value

// tenantConfigRow is the tenant_config row a `SELECT *` reads back for a tenant
// that has saved the columns given and left the others at their defaults.
func tenantConfigRow(tenantID uuid.UUID, now time.Time, saved savedColumns) *sqlmock.Rows {
	defaults := []struct {
		column string
		value  driver.Value
	}{
		{"tenant_id", tenantID},
		{"created_at", now},
		{"updated_at", now},
		{"comment_mode", "disabled"},
		{"comment_auto_hide_report_threshold", int32(3)},
		{"episode_rating_mode", "single"},
		{"age_verification", ageverification.None},
		{"purchase_availability", "all"},
		{"app_store_url", nil},
		{"google_play_url", nil},
		{"terms_page_id", nil},
		{"privacy_page_id", nil},
		{"android_application_id", nil},
		{"android_sha256_cert_fingerprints", "{}"},
		{"ios_team_id", nil},
		{"ios_bundle_identifier", nil},
		{"app_purchase_route", "external_checkout"},
		{"reader_icon_policy", "upload"},
		{"creator_pages_enabled", false},
		{"creator_pages_show_sales", false},
		{"episode_review_required", false},
		{"invoice_legal_name", nil},
		{"invoice_registration_number", nil},
		{"withholding_rate_bps", nil},
		{"tips_enabled", false},
		{"tip_amounts", "{}"},
	}

	columns := make([]string, 0, len(defaults))
	values := make([]driver.Value, 0, len(defaults))
	named := 0
	for _, field := range defaults {
		value := field.value
		if savedValue, ok := saved[field.column]; ok {
			value = savedValue
			named++
		}
		columns = append(columns, field.column)
		values = append(values, value)
	}
	if named != len(saved) {
		panic(fmt.Sprintf("tenant_config has no column for one of %v", saved))
	}
	return sqlmock.NewRows(columns).AddRow(values...)
}

// expectTenantConfig stands in for one read of the tenant's settings row, by a
// tenant that has saved the columns given.
func expectTenantConfig(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time, saved savedColumns) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(tenantConfigRow(tenantID, now, saved))
}

// expectTenantAgeVerification stands in for the tenant config read a rated
// series makes. Only a series that carries a rating causes it, so a test that
// sets none up is asserting the read never happened.
func expectTenantAgeVerification(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time, rule string) {
	expectTenantConfig(mock, tenantID, now, savedColumns{"age_verification": rule})
}

// expectTenantCommentMode stands in for the tenant config read a series that
// states no comment mode of its own makes. A series carrying an override
// answers without it, so a test that sets none up is asserting the read never
// happened.
func expectTenantCommentMode(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time, mode string) {
	expectTenantConfig(mock, tenantID, now, savedColumns{"comment_mode": mode})
}

// expectSeriesRating stands in for the derived figure every series detail read
// carries. It is matched by the query's name rather than by a copy of its text:
// the query is one aggregate over the daily stats and the tally beside them,
// and no handler test turns on how it is written.
func expectSeriesRating(mock sqlmock.Sqlmock, tenantID, seriesID uuid.UUID, average float64, count int64) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetSeriesRating)).
		WithArgs(tenantID, seriesID).
		WillReturnRows(sqlmock.NewRows([]string{"rating_count", "rating_average"}).AddRow(count, average))
}

// expectNoNextEpisode stands in for the read of the next episode's publication
// time every series detail makes, for a series with no episode scheduled.
func expectNoNextEpisode(mock sqlmock.Sqlmock, tenantID, seriesID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetNextEpisodeScheduledAt)).
		WithArgs(tenantID, seriesID, "web").
		WillReturnError(sql.ErrNoRows)
}

// expectNoSeriesWaitFreeRule stands in for the wait-for-free read every series
// detail makes, for a series that never configured the rule.
func expectNoSeriesWaitFreeRule(mock sqlmock.Sqlmock, tenantID, seriesID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetSeriesWaitFreeSettings)).
		WithArgs(tenantID, seriesID).
		WillReturnError(sql.ErrNoRows)
}

// webToken builds a catalog token the way a read from the storefront hands one
// back: the surface it was built on, then the list's own keys.
func webToken(direction pagination.Direction, keys ...string) string {
	return pagination.Encode(direction, append([]string{"surface:web"}, keys...)...)
}

// onWeb binds an encoded token to the storefront, the way a read from it hands
// one back.
func onWeb(token string) string {
	bindSurfaceTokens("web", &token)
	return token
}

// withScanLocale is the arguments of a published-at scan with the reader's
// locale where the scan of query takes it: ahead of them in a title scan,
// which sorts by the title of the translation picked for it, and after the
// query pattern in a published-at scan, which matches the pattern against
// that translation.
func withScanLocale(query string, args ...driver.Value) []driver.Value {
	switch query {
	case dbmodels.ListActiveSeriesIDsByTitleAsc, dbmodels.ListActiveSeriesIDsByTitleDesc:
		return append([]driver.Value{"ja"}, args...)
	}
	return slices.Insert(slices.Clone(args), 8, driver.Value("ja"))
}

// expectNoTenantCommunityLimitOverrides answers the read of the tenant's own
// community limits, which every charge of the reader flood control makes, with
// no row, so the platform's limits stand.
func expectNoTenantCommunityLimitOverrides(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantCommunityLimitOverrides)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"tenant_id"}))
}

// expectNoTenantTipAmounts stands in for the read of the amounts a tenant that
// takes no tips offers, which an episode's detail makes.
func expectNoTenantTipAmounts(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantTipAmounts)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"tip_amounts"}).AddRow("{}"))
}

// expectNoSavedPlatformPolicy answers the platform policy read with no saved
// row, which is the built-in policy: tenant coins not allowed. The server's
// resolver keeps what it read, so a test server reads it once.
func expectNoSavedPlatformPolicy(mock sqlmock.Sqlmock) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformPolicyConfig)).
		WillReturnRows(sqlmock.NewRows([]string{"singleton"}))
}
