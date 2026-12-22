package publicapi

import (
	"context"
	"database/sql/driver"
	"errors"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// web-storefront caches what the catalog answers, so an answer that dropped
// the images a failed read could not name would outlast the failure.
func TestFailedImageVariantReadFailsTheRPC(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Microsecond)
	failVariants := func(mock sqlmock.Sqlmock, query string) {
		mock.ExpectQuery(regexp.QuoteMeta(query)).WillReturnError(errors.New("connection reset"))
	}
	episodeColumns := []string{"id", "public_id", "title", "title_locale", "order_index", "series_id", "price", "reading_period_hours", "rental_price", "rental_period_hours", "preview_page_count", "status", "scheduled_at", "published_at", "series_public_id", "series_title", "series_title_locale", "series_eye_catch_image_id", "series_eye_catch_image_updated_at", "series_age_rating", "series_comment_mode", "reading_direction", "spread_start_index", "series_reading_direction", "series_spread_start_index", "is_free", "free_until", "campaign_price", "campaign_ends_at", "rating_count", "purchase_availability", "published_locales"}
	expectEpisode := func(mock sqlmock.Sqlmock, tenantID, episodeID, seriesID uuid.UUID, seriesImageID driver.Value) {
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedEpisodeForTenant)).
			WithArgs("ja", tenantID, nil, "EPISODE001", "web").
			WillReturnRows(sqlmock.NewRows(episodeColumns).
				AddRow(episodeID, "EPISODE001", "Episode Title", "ja", int32(1), seriesID, int32(500), int32(24), nil, nil, int32(0), "published", nil, now, "SERIES001", "Series Title", "ja", seriesImageID, nil, "r18", nil, nil, nil, nil, nil, false, nil, nil, nil, int64(0), "all", []byte("{ja}")))
		expectTenantAgeVerification(mock, tenantID, now, ageverification.None)
	}
	getEpisodeDetail := func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
		_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).GetEpisodeDetail(ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenant, PublicId: "EPISODE001"})
		return err
	}
	listPublishedGenres := func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
		_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).ListPublishedGenres(ctx, &publirav1.ListPublishedGenresRequest{Tenant: tenant})
		return err
	}
	expectGenres := func(mock sqlmock.Sqlmock, tenantID, genreID uuid.UUID, imageID driver.Value) {
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedGenresByTenantAsc)).
			WithArgs(tenantID, "web", "ja", nil, false, nil, int32(21)).
			WillReturnRows(publishedGenreRows([]driver.Value{genreID, "GENRE0000001", "Fantasy", "ja", "fantasy", int32(1), imageID, int32(1)}))
	}

	tests := []struct {
		name   string
		expect func(mock sqlmock.Sqlmock, tenantID uuid.UUID)
		call   func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error
	}{
		{
			name: "ListPublishedSeries",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				seriesID := uuid.Must(uuid.NewV7())
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesIDsByPublishedAtDesc)).
					WithArgs(tenantID, "web", false, nil, nil, nil, nil, nil, "ja", nil, false, nil, int32(21)).
					WillReturnRows(seriesScanRows(seriesID))
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
					WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
					WillReturnRows(seriesDetailColumns().
						AddRow(seriesID, "SERIESPUB", "Public Series", "", "ja", "ongoing", []byte("{}"), "all", now, uuid.Must(uuid.NewV7()), now, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)))
				failVariants(mock, dbmodels.ListSeriesImageVariantsByImageIDs)
			},
			call: func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
				_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).ListPublishedSeries(ctx, &publirav1.ListPublishedSeriesRequest{Tenant: tenant})
				return err
			},
		},
		{
			name: "GetSeriesDetail",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				seriesID := uuid.Must(uuid.NewV7())
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetSeriesDetail)).
					WithArgs("web", "ja", "SERIESPUB", tenantID).
					WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "label_public_id", "label_name", "eye_catch_image_id", "eye_catch_image_updated_at", "synopsis", "title_locale", "status", "schedule_weekdays", "age_rating", "comment_mode", "free_episode_count", "creators", "genres", "tags", "episodes", "published_locales"}).
						AddRow(seriesID, "SERIESPUB", "Public Series", nil, nil, uuid.Must(uuid.NewV7()), now, "", "ja", "ongoing", []byte("{}"), "r15", "immediate", int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte("{ja}")))
				expectTenantAgeVerification(mock, tenantID, now, ageverification.None)
				expectSeriesRating(mock, tenantID, seriesID, 0, 0)
				failVariants(mock, dbmodels.ListSeriesImageVariantsByImageIDs)
			},
			call: func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
				_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).GetSeriesDetail(ctx, &publirav1.GetSeriesDetailRequest{Tenant: tenant, PublicId: "SERIESPUB"})
				return err
			},
		},
		{
			name: "GetEpisodeDetail, the series' image",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				expectEpisode(mock, tenantID, uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()))
				failVariants(mock, dbmodels.ListSeriesImageVariantsByImageIDs)
			},
			call: getEpisodeDetail,
		},
		{
			name: "GetEpisodeDetail, the episode's own image",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				episodeID := uuid.Must(uuid.NewV7())
				seriesID := uuid.Must(uuid.NewV7())
				expectEpisode(mock, tenantID, episodeID, seriesID, nil)
				expectEpisodeNeighborsLookup(mock, tenantID, seriesID, int32(1), episodeID)
				expectNextFreeEpisodeLookup(mock, tenantID, seriesID, int32(1), episodeID)
				expectEpisodeCreditsLookup(mock)
				expectEpisodePreviewImagesLookup(mock, episodeID)
				failVariants(mock, dbmodels.ListEpisodeEyeCatchVariantsByEpisodeIDs)
			},
			call: getEpisodeDetail,
		},
		{
			name: "ListPublishedLabels",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedLabelsDesc)).
					WithArgs("web", tenantID, false, uuid.NullUUID{}, false, sqlmock.AnyArg(), defaultLabelPageSize+1).
					WillReturnRows(labelColumns().AddRow(uuid.Must(uuid.NewV7()), "LABEL001", "Label", now, uuid.Must(uuid.NewV7()), now, int32(0)))
				failVariants(mock, dbmodels.ListLabelImageVariantsByImageIDs)
			},
			call: func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
				_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).ListPublishedLabels(ctx, &publirav1.ListPublishedLabelsRequest{Tenant: tenant})
				return err
			},
		},
		{
			name: "GetPublishedLabelDetail",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedLabelByPublicID)).
					WithArgs("web", tenantID, "LABEL000001").
					WillReturnRows(labelDetailColumns().AddRow(uuid.Must(uuid.NewV7()), "LABEL000001", "Label", uuid.Must(uuid.NewV7()), now, int32(1)))
				failVariants(mock, dbmodels.ListLabelImageVariantsByImageIDs)
			},
			call: func(ctx context.Context, transport connect.Transport, tenant *publirattypesv1.TenantContext) error {
				_, err := publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)).GetPublishedLabelDetail(ctx, &publirav1.GetPublishedLabelDetailRequest{Tenant: tenant, PublicId: "LABEL000001"})
				return err
			},
		},
		{
			name: "ListPublishedGenres, a featured series' image",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				genreID := uuid.Must(uuid.NewV7())
				expectGenres(mock, tenantID, genreID, nil)
				expectGenreFeaturedSeries(mock, tenantID, "web", genreFeaturedSeriesRows(
					[]driver.Value{genreID, uuid.Must(uuid.NewV7()), "SERIES000001", "Dragon Road", "ja", uuid.Must(uuid.NewV7())},
				))
				failVariants(mock, dbmodels.ListSeriesImageVariantsByImageIDs)
			},
			call: listPublishedGenres,
		},
		{
			name: "ListPublishedGenres, the genre's own image",
			expect: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
				expectGenres(mock, tenantID, uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()))
				expectGenreFeaturedSeries(mock, tenantID, "web", genreFeaturedSeriesRows())
				failVariants(mock, dbmodels.ListGenreImageVariantsByImageIDs)
			},
			call: listPublishedGenres,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			tc.expect(mock, tenantID)

			err := tc.call(context.Background(), connecthttp.NewTransport(testServer.Client(), testServer.URL), &publirattypesv1.TenantContext{TenantId: tenantID.String()})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("code = %v (%v), want %v", connect.CodeOf(err), err, connect.CodeInternal)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestEpisodeReadListFailsWhenTheSeriesImageReadFails(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectAuthSession(mock, tenantID, userID, now)
	expectMemberScope(mock, userID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListMyEpisodeReadsDesc)).
		WillReturnRows(episodeReadRows().AddRow(uuid.Must(uuid.NewV7()), now, uuid.Must(uuid.NewV7()), "EPISODE001", "Episode title", "ja", int32(3), uuid.Must(uuid.NewV7()), "SERIES001", "Series title", "ja", uuid.Must(uuid.NewV7()), "all"))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListSeriesImageVariantsByImageIDs)).
		WillReturnError(errors.New("connection reset"))

	client := publirav1connect.NewEpisodeReadServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	ctx := testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String()))
	_, err := client.ListMyEpisodeReads(ctx, &publirav1.ListMyEpisodeReadsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v (%v), want %v", connect.CodeOf(err), err, connect.CodeInternal)
	}
	assertPublicExpectations(t, mock)
}
