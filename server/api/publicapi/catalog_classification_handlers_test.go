package publicapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"math"
	"regexp"
	"strconv"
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
)

// What the filters and the latest-update order do to the rows is settled
// against a real database; these cases settle the handler's own half — which
// query a request reaches, what its token names, and which requests never
// reach a query at all.

func expectGenreLookup(mock sqlmock.Sqlmock, tenantID uuid.UUID, publicID string, found bool) {
	query := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetGenreIDByPublicIDForTenant)).WithArgs(tenantID, publicID)
	if !found {
		query.WillReturnError(sql.ErrNoRows)
		return
	}
	query.WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(uuid.Must(uuid.NewV7())))
}

func expectTagLookup(mock sqlmock.Sqlmock, tenantID uuid.UUID, slug string, found bool) {
	query := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTagBySlugForTenant)).WithArgs(tenantID, slug)
	if !found {
		query.WillReturnError(sql.ErrNoRows)
		return
	}
	query.WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(uuid.Must(uuid.NewV7())))
}

func TestCatalogListPublishedSeriesPassesEveryFilterToTheQuery(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	expectGenreLookup(mock, tenantID, "GENRE0000001", true)
	expectTagLookup(mock, tenantID, "swordplay", true)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByPublishedAtDesc)).
		WithArgs(tenantID, "web", true, "GENRE0000001", "swordplay", "completed", int16(4), nil, "ja", nil, false, nil, int32(21)).
		WillReturnRows(seriesScanRows())

	weekday := int32(4)
	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant:          &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		HasFreeEpisodes: true,
		GenrePublicId:   "GENRE0000001",
		TagSlug:         "swordplay",
		Status:          publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED,
		Weekday:         &weekday,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}

	assertPublicExpectations(t, mock)
}

// The token names the list it points into, so every filter that is on has to
// show up in it next to the order.
func TestCatalogListPublishedSeriesTokenNamesTheFilteredList(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectGenreLookup(mock, tenantID, "GENRE0000001", true)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByPublishedAtDesc)).
		WithArgs(tenantID, "web", false, "GENRE0000001", nil, nil, int16(1), nil, "ja", nil, false, nil, int32(2)).
		WillReturnRows(seriesScanRows(seriesID, uuid.Must(uuid.NewV7())))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailRows(now, []uuid.UUID{seriesID}))

	weekday := int32(1)
	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		GenrePublicId: "GENRE0000001",
		Weekday:       &weekday,
		Limit:         1,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}

	cursor, err := decodeSurfaceToken(resp.NextToken, "web")
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	if want := "published_at_desc+genre:GENRE0000001+weekday:1"; cursor.Keys[0] != want {
		t.Fatalf("token list key = %q, want %q", cursor.Keys[0], want)
	}

	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedSeriesRefusesATokenFromAnotherFilterSet(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := webToken(
		pagination.Forward,
		"published_at_desc+genre:GENRE0000001",
		now.Format(time.RFC3339Nano),
		boundaryID.String(),
	)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectGenreLookup(mock, tenantID, "GENRE0000002", true)

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		GenrePublicId: "GENRE0000002",
		Token:         token,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedSeriesRefusesAFilterNamingNothing(t *testing.T) {
	tests := []struct {
		name    string
		expect  func(sqlmock.Sqlmock, uuid.UUID)
		request func(uuid.UUID) *publirav1.ListPublishedSeriesRequest
	}{
		{
			name: "a genre the tenant does not have",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				expectGenreLookup(mock, tenantID, "GENRE0000001", false)
			},
			request: func(tenantID uuid.UUID) *publirav1.ListPublishedSeriesRequest {
				return &publirav1.ListPublishedSeriesRequest{
					Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
					GenrePublicId: "GENRE0000001",
				}
			},
		},
		{
			name: "a tag the tenant does not have",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				expectTagLookup(mock, tenantID, "swordplay", false)
			},
			request: func(tenantID uuid.UUID) *publirav1.ListPublishedSeriesRequest {
				return &publirav1.ListPublishedSeriesRequest{
					Tenant:  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
					TagSlug: "swordplay",
				}
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			expectTenantScope(mock, tenantID, time.Now())
			expectTenantLookup(mock, tenantID, "TENANT", time.Now())
			test.expect(mock, tenantID)

			client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			_, err := client.ListPublishedSeries(context.Background(), test.request(tenantID))
			if connect.CodeOf(err) != connect.CodeNotFound {
				t.Fatalf("code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
			}

			assertPublicExpectations(t, mock)
		})
	}
}

// A weekday outside 0 to 6 is not a weekday, so the request is refused before
// it reaches a query.
func TestCatalogListPublishedSeriesRefusesAWeekdayOutsideTheWeek(t *testing.T) {
	for _, weekday := range []int32{-1, 7} {
		testServer, mock := newTestPublicServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		expectTenantScope(mock, tenantID, time.Now())
		expectTenantLookup(mock, tenantID, "TENANT", time.Now())

		client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		_, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
			Tenant:  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			Weekday: &weekday,
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("weekday %d code = %v, want invalid_argument (err=%v)", weekday, connect.CodeOf(err), err)
		}

		assertPublicExpectations(t, mock)
	}
}

// The latest-update order is scanned by its own pair of queries, and its token
// carries the instant that pair sorted by rather than the series' own
// published_at.
func TestCatalogListPublishedSeriesLatestUpdateOrderCarriesTheEpisodeInstant(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	latestEpisodeAt := now.Add(-time.Hour)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByLatestEpisodeAtDesc)).
		WithArgs(nil, false, nil, int32(2), "web", tenantID, false, nil, nil, nil, nil, nil, "ja").
		WillReturnRows(sqlmock.NewRows([]string{"id", "latest_episode_at"}).
			AddRow(seriesID, latestEpisodeAt).
			AddRow(uuid.Must(uuid.NewV7()), latestEpisodeAt.Add(-time.Hour)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailRows(now, []uuid.UUID{seriesID}))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Order:  publirav1.SeriesOrder_SERIES_ORDER_LATEST_EPISODE_AT_DESC,
		Limit:  1,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}

	cursor, err := decodeSurfaceToken(resp.NextToken, "web")
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	if cursor.Keys[0] != "latest_episode_at_desc" {
		t.Fatalf("token list key = %q, want latest_episode_at_desc", cursor.Keys[0])
	}
	if want := latestEpisodeAt.Format(time.RFC3339Nano); cursor.Keys[1] != want {
		t.Fatalf("token sort key = %q, want the episode instant %q", cursor.Keys[1], want)
	}

	assertPublicExpectations(t, mock)
}

// Walking back through the latest-update order scans it the other way, so the
// backward page comes from the ascending query.
func TestCatalogListPublishedSeriesLatestUpdateOrderReadsBackwardsAscending(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := webToken(
		pagination.Backward,
		"latest_episode_at_desc",
		now.Format(time.RFC3339Nano),
		boundaryID.String(),
	)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByLatestEpisodeAtAsc)).
		WithArgs(boundaryID, false, now, int32(21), "web", tenantID, false, nil, nil, nil, nil, nil, "ja").
		WillReturnRows(sqlmock.NewRows([]string{"id", "latest_episode_at"}))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Order:  publirav1.SeriesOrder_SERIES_ORDER_LATEST_EPISODE_AT_DESC,
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}

	assertPublicExpectations(t, mock)
}

func publishedGenreRows(rows ...[]driver.Value) *sqlmock.Rows {
	built := sqlmock.NewRows([]string{"id", "public_id", "name", "name_locale", "slug", "display_order", "eye_catch_image_id", "published_series_count"})
	for _, row := range rows {
		built.AddRow(row...)
	}
	return built
}

func genreFeaturedSeriesRows(rows ...[]driver.Value) *sqlmock.Rows {
	built := sqlmock.NewRows([]string{"genre_id", "id", "public_id", "title", "title_locale", "eye_catch_image_id", "age_rating"})
	for _, row := range rows {
		if len(row) == 6 {
			row = append(row, "all")
		}
		built.AddRow(row...)
	}
	return built
}

func expectGenreFeaturedSeries(mock sqlmock.Sqlmock, tenantID uuid.UUID, surface string, rows *sqlmock.Rows) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListGenreFeaturedSeries)).
		WithArgs(sqlmock.AnyArg(), "ja", tenantID, false, surface, int32(4), "weekly").
		WillReturnRows(rows)
}

func TestCatalogListPublishedGenresSuccess(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	genreID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantAsc)).
		WithArgs(tenantID, "web", "ja", nil, false, nil, int32(21)).
		WillReturnRows(publishedGenreRows([]driver.Value{genreID, "GENRE0000001", "Fantasy", "ja", "fantasy", int32(1), nil, int32(3)}))
	expectGenreFeaturedSeries(mock, tenantID, "web", genreFeaturedSeriesRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListPublishedGenres: %v", err)
	}
	if len(resp.Genres) != 1 {
		t.Fatalf("genres = %v, want one", resp.Genres)
	}
	genre := resp.Genres[0]
	if genre.PublicId != "GENRE0000001" || genre.Name != "Fantasy" || genre.Slug != "fantasy" {
		t.Fatalf("genre = %v, want the seeded fantasy genre", genre)
	}
	if genre.PublishedSeriesCount != 3 {
		t.Fatalf("published_series_count = %d, want 3", genre.PublishedSeriesCount)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = %q / %q, want both empty when every genre fits in one page", resp.PreviousToken, resp.NextToken)
	}

	assertPublicExpectations(t, mock)
}

// The reader's locale reaches the query that picks each genre's name, and the
// answer names the locale of the name it was given: a genre with no name in en
// falls back to its ja one, and says so.
func TestCatalogListPublishedGenresNamesEachGenreInTheReadersLocale(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	named := uuid.Must(uuid.NewV7())
	unnamed := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantAsc)).
		WithArgs(tenantID, "web", "en", nil, false, nil, int32(21)).
		WillReturnRows(publishedGenreRows(
			[]driver.Value{named, "GENRE0000001", "Horror", "en", "kaiki", int32(1), nil, int32(1)},
			[]driver.Value{unnamed, "GENRE0000002", "Suiri", "ja", "suiri", int32(2), nil, int32(1)},
		))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListGenreFeaturedSeries)).
		WithArgs(sqlmock.AnyArg(), "en", tenantID, false, "web", int32(4), "weekly").
		WillReturnRows(genreFeaturedSeriesRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Locale: "en",
	})
	if err != nil {
		t.Fatalf("ListPublishedGenres: %v", err)
	}
	if len(resp.Genres) != 2 {
		t.Fatalf("genres = %v, want two", resp.Genres)
	}
	if got := resp.Genres[0]; got.Name != "Horror" || got.Locale != "en" || got.Slug != "kaiki" {
		t.Fatalf("named genre = (%q, %q, %q), want its en name beside its slug", got.Name, got.Locale, got.Slug)
	}
	if got := resp.Genres[1]; got.Name != "Suiri" || got.Locale != "ja" {
		t.Fatalf("unnamed genre = (%q, %q), want the ja name it falls back to", got.Name, got.Locale)
	}

	assertPublicExpectations(t, mock)
}

// A backward page is scanned by the descending query and flipped back into the
// tenant's own order before it is returned.
func TestCatalogListPublishedGenresReadsBackwardsDescending(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	first := uuid.Must(uuid.NewV7())
	second := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Backward, "5", boundaryID.String())

	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantDesc)).
		WithArgs(tenantID, "web", "ja", boundaryID, false, int32(5), int32(21)).
		WillReturnRows(publishedGenreRows(
			[]driver.Value{second, "GENRE0000002", "Mystery", "ja", "mystery", int32(4), nil, int32(1)},
			[]driver.Value{first, "GENRE0000001", "Fantasy", "ja", "fantasy", int32(3), nil, int32(2)},
		))
	expectGenreFeaturedSeries(mock, tenantID, "web", genreFeaturedSeriesRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedGenres: %v", err)
	}
	if len(resp.Genres) != 2 || resp.Genres[0].Name != "Fantasy" || resp.Genres[1].Name != "Mystery" {
		t.Fatalf("genres = %v, want the backward page flipped back into display order", resp.Genres)
	}

	assertPublicExpectations(t, mock)
}

// Every genre of the page gets the series the one query answered for it, in
// the order it answered them, and a series without artwork keeps its title.
func TestCatalogListPublishedGenresCarriesEachGenresFeaturedSeries(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	fantasyID := uuid.Must(uuid.NewV7())
	mysteryID := uuid.Must(uuid.NewV7())
	imageID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantAsc)).
		WithArgs(tenantID, "app", "ja", nil, false, nil, int32(21)).
		WillReturnRows(publishedGenreRows(
			[]driver.Value{fantasyID, "GENRE0000001", "Fantasy", "ja", "fantasy", int32(1), nil, int32(2)},
			[]driver.Value{mysteryID, "GENRE0000002", "Mystery", "ja", "mystery", int32(2), nil, int32(0)},
		))
	expectGenreFeaturedSeries(mock, tenantID, "app", genreFeaturedSeriesRows(
		[]driver.Value{fantasyID, uuid.Must(uuid.NewV7()), "SERIES000001", "Dragon Road", "ja", imageID, "r18"},
		[]driver.Value{fantasyID, uuid.Must(uuid.NewV7()), "SERIES000002", "Untitled Sky", "ja", nil, "all"},
	))
	variantID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListSeriesImageVariantsByImageIDs)).
		WithArgs(tenantID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "series_image_id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height"}).
			AddRow(variantID, imageID, "portrait", "portrait_600w", "image/webp", int64(2048), int32(600), int32(800)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant:  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Surface: publirattypesv1.ClientSurface_CLIENT_SURFACE_APP,
	})
	if err != nil {
		t.Fatalf("ListPublishedGenres: %v", err)
	}
	if len(resp.Genres) != 2 {
		t.Fatalf("genres = %v, want two", resp.Genres)
	}
	fantasy := resp.Genres[0].FeaturedSeries
	if len(fantasy) != 2 || fantasy[0].PublicId != "SERIES000001" || fantasy[1].PublicId != "SERIES000002" {
		t.Fatalf("fantasy featured_series = %v, want the two series in query order", fantasy)
	}
	if len(fantasy[0].EyeCatchImageVariants) != 1 || fantasy[0].EyeCatchImageVariants[0].Url != "/images/series/"+imageID.String()+"/portrait/600?v="+variantID.String() {
		t.Fatalf("first cover variants = %v, want the portrait variant", fantasy[0].EyeCatchImageVariants)
	}
	if fantasy[0].AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R18 {
		t.Fatalf("first featured series age_rating = %v, want R18", fantasy[0].AgeRating)
	}
	if fantasy[1].Title != "Untitled Sky" || len(fantasy[1].EyeCatchImageVariants) != 0 {
		t.Fatalf("second featured series = %v, want its title and no variants", fantasy[1])
	}
	if mystery := resp.Genres[1].FeaturedSeries; len(mystery) != 0 {
		t.Fatalf("mystery featured_series = %v, want none", mystery)
	}

	assertPublicExpectations(t, mock)
}

// A genre the console gave an eye-catch carries its variants, under the genre
// image route, beside the featured series that stand in for it elsewhere.
func TestCatalogListPublishedGenresCarriesTheGenresOwnEyeCatch(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	fantasyID := uuid.Must(uuid.NewV7())
	mysteryID := uuid.Must(uuid.NewV7())
	imageID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantAsc)).
		WithArgs(tenantID, "web", "ja", nil, false, nil, int32(21)).
		WillReturnRows(publishedGenreRows(
			[]driver.Value{fantasyID, "GENRE0000001", "Fantasy", "ja", "fantasy", int32(1), imageID, int32(2)},
			[]driver.Value{mysteryID, "GENRE0000002", "Mystery", "ja", "mystery", int32(2), nil, int32(0)},
		))
	expectGenreFeaturedSeries(mock, tenantID, "web", genreFeaturedSeriesRows())
	variantID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListGenreImageVariantsByImageIDs)).
		WithArgs(tenantID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "genre_image_id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height"}).
			AddRow(variantID, imageID, "square", "square_600w", "image/webp", int64(2048), int32(600), int32(600)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListPublishedGenres: %v", err)
	}
	fantasy := resp.Genres[0].EyeCatchImageVariants
	if len(fantasy) != 1 || fantasy[0].Url != "/images/genres/"+imageID.String()+"/square/600?v="+variantID.String() {
		t.Fatalf("fantasy eye_catch_image_variants = %v, want the square variant", fantasy)
	}
	if mystery := resp.Genres[1].EyeCatchImageVariants; len(mystery) != 0 {
		t.Fatalf("mystery eye_catch_image_variants = %v, want none", mystery)
	}

	assertPublicExpectations(t, mock)
}

func publishedTagRows(rows ...[]driver.Value) *sqlmock.Rows {
	built := sqlmock.NewRows([]string{"name", "slug", "published_series_count"})
	for _, row := range rows {
		built.AddRow(row...)
	}
	return built
}

func TestCatalogListPublishedTagsCarriesTheCountInItsToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedTagsByTenantDesc)).
		WithArgs(nil, nil, false, int32(2), tenantID, "web").
		WillReturnRows(publishedTagRows(
			[]driver.Value{"Swordplay", "swordplay", int32(4)},
			[]driver.Value{"Rivals", "rivals", int32(2)},
		))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedTags(context.Background(), &publirav1.ListPublishedTagsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  1,
	})
	if err != nil {
		t.Fatalf("ListPublishedTags: %v", err)
	}
	if len(resp.Tags) != 1 || resp.Tags[0].Slug != "swordplay" {
		t.Fatalf("tags = %v, want the most-carried tag alone", resp.Tags)
	}
	cursor, err := decodeSurfaceToken(resp.NextToken, "web")
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	// The count comes first because it is the first sort key; the slug breaks
	// its ties.
	if len(cursor.Keys) != 2 || cursor.Keys[0] != "4" || cursor.Keys[1] != "swordplay" {
		t.Fatalf("token keys = %v, want the boundary count and slug", cursor.Keys)
	}

	assertPublicExpectations(t, mock)
}

// A backward page is scanned by the ascending query and flipped back, so the
// most-carried tag leads the page either way.
func TestCatalogListPublishedTagsReadsBackwardsAscending(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Backward, "2", "rivals")

	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedTagsByTenantAsc)).
		WithArgs("rivals", int32(2), false, int32(21), tenantID, "web").
		WillReturnRows(publishedTagRows(
			[]driver.Value{"Duels", "duels", int32(3)},
			[]driver.Value{"Swordplay", "swordplay", int32(4)},
		))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedTags(context.Background(), &publirav1.ListPublishedTagsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedTags: %v", err)
	}
	if len(resp.Tags) != 2 || resp.Tags[0].Slug != "swordplay" || resp.Tags[1].Slug != "duels" {
		t.Fatalf("tags = %v, want the backward page flipped back to most-carried first", resp.Tags)
	}

	assertPublicExpectations(t, mock)
}

func TestCatalogPublishedClassificationRejectsAMalformedToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	if _, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  "not-a-token",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("genre token code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.ListPublishedTags(context.Background(), &publirav1.ListPublishedTagsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  "not-a-token",
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("tag token code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	assertPublicExpectations(t, mock)
}

// The genre cursor's first key is a display_order, which the column stores as
// an int4. A token carrying more than that would wrap on the way into the query
// and name a position no genre holds, so it is refused before any query runs.
func TestCatalogListPublishedGenresRejectsACursorOutsideTheColumnRange(t *testing.T) {
	for _, count := range []int64{math.MaxInt32 + 1, math.MinInt32 - 1} {
		testServer, mock := newTestPublicServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		expectTenantScope(mock, tenantID, time.Now())
		expectTenantLookup(mock, tenantID, "TENANT", time.Now())

		client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		_, err := client.ListPublishedGenres(context.Background(), &publirav1.ListPublishedGenresRequest{
			Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			Token:  webToken(pagination.Forward, strconv.FormatInt(int64(count), 10), uuid.Must(uuid.NewV7()).String()),
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("cursor count %d code = %v, want invalid_argument (err=%v)", count, connect.CodeOf(err), err)
		}

		assertPublicExpectations(t, mock)
	}
}

// An empty page under the latest-update order hands back a recovery token
// carrying the episode instant the scan sorted by, so the way out of it is the
// one every other order has.
func TestCatalogListPublishedSeriesLatestUpdateEmptyPageKeepsAWayBack(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := webToken(
		pagination.Forward,
		"latest_episode_at_desc",
		now.Format(time.RFC3339Nano),
		boundaryID.String(),
	)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByLatestEpisodeAtDesc)).
		WithArgs(boundaryID, false, now, int32(21), "web", tenantID, false, nil, nil, nil, nil, nil, "ja").
		WillReturnRows(sqlmock.NewRows([]string{"id", "latest_episode_at"}))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Order:  publirav1.SeriesOrder_SERIES_ORDER_LATEST_EPISODE_AT_DESC,
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}
	if len(resp.Series) != 0 {
		t.Fatalf("series = %+v, want an empty page", resp.Series)
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty past the end of the list", resp.NextToken)
	}

	cursor, err := decodeSurfaceToken(resp.PreviousToken, "web")
	if err != nil {
		t.Fatalf("decode previous_token: %v", err)
	}
	if len(cursor.Keys) != 4 || cursor.Keys[3] != seriesInclusiveKey {
		t.Fatalf("recovery token keys = %v, want the boundary marked inclusive", cursor.Keys)
	}
	if want := now.Format(time.RFC3339Nano); cursor.Keys[1] != want {
		t.Fatalf("recovery token sort key = %q, want the episode instant %q", cursor.Keys[1], want)
	}

	assertPublicExpectations(t, mock)
}
