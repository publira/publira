package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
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

func creatorListColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id",
		"public_id",
		"name",
		"profile_text",
		"icon_image_id",
		"icon_image_updated_at",
		"icon_image_file_size_bytes",
		"published_series_count",
	})
}

func creatorListRows(ids []uuid.UUID, names []string) *sqlmock.Rows {
	rows := creatorListColumns()
	for i, id := range ids {
		rows.AddRow(id, fmt.Sprintf("CREATOR%05d", i), names[i], "Writes things", nil, nil, int64(0), int32(1))
	}
	return rows
}

func TestCatalogListPublishedCreatorsSuccess(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	iconID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", nil, false, nil, int32(21)).
		WillReturnRows(seriesIDRows(creatorID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorsByIDs)).
		WithArgs("web", tenantID, sqlmock.AnyArg()).
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", "Draws things", iconID, now, int64(2048), int32(2)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	if len(resp.Creators) != 1 {
		t.Fatalf("creators count = %d, want 1", len(resp.Creators))
	}
	creator := resp.Creators[0]
	if creator.PublicId != "CREATOR00001" {
		t.Fatalf("public_id = %q, want CREATOR00001", creator.PublicId)
	}
	if creator.Name != "Aoi Sakura" {
		t.Fatalf("name = %q, want Aoi Sakura", creator.Name)
	}
	if creator.ProfileText != "Draws things" {
		t.Fatalf("profile_text = %q, want Draws things", creator.ProfileText)
	}
	if creator.PublishedSeriesCount != 2 {
		t.Fatalf("published_series_count = %d, want 2", creator.PublishedSeriesCount)
	}
	if creator.IconImageUrl != fmt.Sprintf("/images/creators/%s", iconID) {
		t.Fatalf("icon_image_url = %q, want /images/creators/%s", creator.IconImageUrl, iconID)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty when every row fits in one page", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsFirstPageReportsNextToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	ids := newSeriesIDs(3)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", nil, false, nil, int32(3)).
		WillReturnRows(seriesIDRows(ids...))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorsByIDs)).
		WithArgs("web", tenantID, sqlmock.AnyArg()).
		WillReturnRows(creatorListRows(ids[:2], []string{"Akira", "Mika"}))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	if got := len(resp.Creators); got != 2 {
		t.Fatalf("creators count = %d, want the over-fetched row dropped", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token for the next page")
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsDropsCreatorsWhoseSeriesWentUnpublished(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	keptID := uuid.Must(uuid.NewV7())
	droppedID := uuid.Must(uuid.NewV7())
	extraID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", nil, false, nil, int32(3)).
		WillReturnRows(seriesIDRows(keptID, droppedID, extraID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorsByIDs)).
		WithArgs("web", tenantID, sqlmock.AnyArg()).
		WillReturnRows(creatorListColumns().
			AddRow(keptID, "CREATORK0001", "Akira", nil, nil, nil, int64(0), int32(1)).
			AddRow(droppedID, "CREATORD0001", "Dropped", nil, nil, nil, int64(0), int32(0)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	if got := len(resp.Creators); got != 1 || resp.Creators[0].PublicId != "CREATORK0001" {
		t.Fatalf("creators = %+v, want only Akira after the unpublished row dropped", resp.Creators)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token built from the remaining row")
	}
	wantToken := webToken(pagination.Forward, "Akira", keptID.String())
	if resp.NextToken != wantToken {
		t.Fatalf("next_token = %q, want the remaining creator's cursor, not the dropped row", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsFollowsNextToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Forward, "Mika", boundaryID.String())

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	ids := newSeriesIDs(1)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", boundaryID, false, "Mika", int32(3)).
		WillReturnRows(seriesIDRows(ids...))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorsByIDs)).
		WithArgs("web", tenantID, sqlmock.AnyArg()).
		WillReturnRows(creatorListRows(ids, []string{"Yuki"}))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  2,
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	if got := len(resp.Creators); got != 1 {
		t.Fatalf("creators count = %d, want 1", got)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsFollowsPreviousTokenBackwards(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Backward, "Yuki", boundaryID.String())

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	akiraID := uuid.Must(uuid.NewV7())
	mikaID := uuid.Must(uuid.NewV7())
	// A backward page scans descending names, so Yuki's predecessor Mika comes
	// first, then Akira. pagination.Page flips that back to name ascending.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameDesc)).
		WithArgs(tenantID, "web", boundaryID, false, "Yuki", int32(3)).
		WillReturnRows(seriesIDRows(mikaID, akiraID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorsByIDs)).
		WithArgs("web", tenantID, sqlmock.AnyArg()).
		WillReturnRows(creatorListColumns().
			AddRow(akiraID, "CREATORAKIRA", "Akira", nil, nil, nil, int64(0), int32(1)).
			AddRow(mikaID, "CREATORMIKA0", "Mika", nil, nil, nil, int64(0), int32(1)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  2,
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}

	got := make([]string, 0, len(resp.Creators))
	for _, creator := range resp.Creators {
		got = append(got, creator.Name)
	}
	if !slices.Equal(got, []string{"Akira", "Mika"}) {
		t.Fatalf("creators = %v, want the backward page flipped back to name ascending", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsEmptyPageKeepsAWayBack(t *testing.T) {
	for _, test := range []struct {
		name      string
		direction pagination.Direction
		wantQuery string
		wantPrev  bool
	}{
		{
			name:      "forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListPublishedCreatorIDsByNameAsc,
			wantPrev:  true,
		},
		{
			name:      "backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListPublishedCreatorIDsByNameDesc,
			wantPrev:  false,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC()
			boundaryID := uuid.Must(uuid.NewV7())
			token := webToken(test.direction, "Mika", boundaryID.String())

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, "web", boundaryID, false, "Mika", int32(21)).
				WillReturnRows(seriesIDRows())

			client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Token:  token,
			})
			if err != nil {
				t.Fatalf("ListPublishedCreators: %v", err)
			}
			if len(resp.Creators) != 0 {
				t.Fatalf("creators = %+v, want empty", resp.Creators)
			}
			if test.wantPrev {
				if resp.PreviousToken == "" {
					t.Fatal("previous_token is empty, want a recovery token back")
				}
				if resp.NextToken != "" {
					t.Fatalf("next_token = %q, want empty on a forward empty page", resp.NextToken)
				}
			} else {
				if resp.NextToken == "" {
					t.Fatal("next_token is empty, want a recovery token forward")
				}
				if resp.PreviousToken != "" {
					t.Fatalf("previous_token = %q, want empty on a backward empty page", resp.PreviousToken)
				}
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestCatalogListPublishedCreatorsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Forward, "Mika", boundaryID.String(), creatorInclusiveKey)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", boundaryID, true, "Mika", int32(21)).
		WillReturnRows(seriesIDRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  token,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty after a failed recovery", resp.PreviousToken, resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsRejectsBrokenToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  "not-a-token",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("error = %v, want invalid_argument", err)
	}
	if err.Error() != "invalid_argument: token is invalid" {
		t.Fatalf("error = %q, want token internals hidden", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsRejectsUnknownFourthKey(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	token := webToken(pagination.Forward, "Mika", uuid.Must(uuid.NewV7()).String(), "nope")

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Token:  token,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("error = %v, want invalid_argument", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogListPublishedCreatorsLimitOutOfRangeUsesDefault(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedCreatorIDsByNameAsc)).
		WithArgs(tenantID, "web", nil, false, nil, int32(21)).
		WillReturnRows(seriesIDRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.ListPublishedCreators(context.Background(), &publirav1.ListPublishedCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Limit:  101,
	})
	if err != nil {
		t.Fatalf("ListPublishedCreators: %v", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailSuccess(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	seriesID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", "Draws things", nil, nil, int64(0), int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc)).
		WithArgs("ja", creatorID, tenantID, "web", nil, false, nil, int32(21)).
		WillReturnRows(seriesIDRows(seriesID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(seriesID, "SERIESPUB", "Public Series", "Public Synopsis", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}
	if resp.Creator == nil || resp.Creator.PublicId != "CREATOR00001" {
		t.Fatalf("creator = %+v, want CREATOR00001", resp.Creator)
	}
	if resp.Creator.PublishedSeriesCount != 1 {
		t.Fatalf("published_series_count = %d, want 1", resp.Creator.PublishedSeriesCount)
	}
	if len(resp.Series) != 1 || resp.Series[0].PublicId != "SERIESPUB" {
		t.Fatalf("series = %+v, want SERIESPUB", resp.Series)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty when every series fits in one page", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailFirstPageReportsNextToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	ids := newSeriesIDs(3)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(3)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc)).
		WithArgs("ja", creatorID, tenantID, "web", nil, false, nil, int32(3)).
		WillReturnRows(seriesIDRows(ids...))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(ids[0], "SERIESALPHA", "Alpha", "", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)).
			AddRow(ids[1], "SERIESBETA0", "Beta", "", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Limit:    2,
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}
	if got := len(resp.Series); got != 2 {
		t.Fatalf("series count = %d, want the over-fetched row dropped", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token for the next page")
	}
	wantToken := webToken(pagination.Forward, "title_asc+locale:ja", "Beta", ids[1].String())
	if resp.NextToken != wantToken {
		t.Fatalf("next_token = %q, want the last returned title cursor", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailFollowsNextToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Forward, "title_asc+locale:ja", "Beta", boundaryID.String())

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	ids := newSeriesIDs(1)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(3)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc)).
		WithArgs("ja", creatorID, tenantID, "web", boundaryID, false, "Beta", int32(3)).
		WillReturnRows(seriesIDRows(ids...))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(ids[0], "SERIESZETA0", "Zeta", "", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Limit:    2,
		Token:    token,
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}
	if got := len(resp.Series); got != 1 {
		t.Fatalf("series count = %d, want 1", got)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailFollowsPreviousTokenBackwards(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Backward, "title_asc+locale:ja", "Zeta", boundaryID.String())

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	alphaID := uuid.Must(uuid.NewV7())
	betaID := uuid.Must(uuid.NewV7())
	// A backward page scans descending titles, so Zeta's predecessor Beta
	// comes first, then Alpha. pagination.Page flips that back to title asc.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(3)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleDesc)).
		WithArgs("ja", creatorID, tenantID, "web", boundaryID, false, "Zeta", int32(3)).
		WillReturnRows(seriesIDRows(betaID, alphaID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListActiveSeriesByIDs)).
		WithArgs("web", "ja", tenantID, sqlmock.AnyArg()).
		WillReturnRows(seriesDetailColumns().
			AddRow(alphaID, "SERIESALPHA", "Alpha", "", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)).
			AddRow(betaID, "SERIESBETA0", "Beta", "", "ja", "ongoing", []byte("{}"), "all", now, nil, nil, int32(0), []byte(`[]`), []byte(`[]`), []byte(`[]`), []byte(`{}`)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Limit:    2,
		Token:    token,
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}

	got := make([]string, 0, len(resp.Series))
	for _, series := range resp.Series {
		got = append(got, series.Title)
	}
	if !slices.Equal(got, []string{"Alpha", "Beta"}) {
		t.Fatalf("series = %v, want the backward page flipped back to title ascending", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailEmptyPageKeepsAWayBack(t *testing.T) {
	for _, test := range []struct {
		name      string
		direction pagination.Direction
		wantQuery string
		wantPrev  bool
	}{
		{
			name:      "forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc,
			wantPrev:  true,
		},
		{
			name:      "backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListPublishedSeriesIDsByCreatorTitleDesc,
			wantPrev:  false,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			creatorID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC()
			boundaryID := uuid.Must(uuid.NewV7())
			token := webToken(test.direction, "title_asc+locale:ja", "Beta", boundaryID.String())

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
				WithArgs("web", tenantID, nil, "CREATOR00001").
				WillReturnRows(creatorListColumns().
					AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(1)))
			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs("ja", creatorID, tenantID, "web", boundaryID, false, "Beta", int32(21)).
				WillReturnRows(seriesIDRows())

			client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
				Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				PublicId: "CREATOR00001",
				Token:    token,
			})
			if err != nil {
				t.Fatalf("GetPublishedCreatorDetail: %v", err)
			}
			if len(resp.Series) != 0 {
				t.Fatalf("series = %+v, want empty", resp.Series)
			}
			if test.wantPrev {
				if resp.PreviousToken == "" {
					t.Fatal("previous_token is empty, want a recovery token back")
				}
				if resp.NextToken != "" {
					t.Fatalf("next_token = %q, want empty on a forward empty page", resp.NextToken)
				}
			} else {
				if resp.NextToken == "" {
					t.Fatal("next_token is empty, want a recovery token forward")
				}
				if resp.PreviousToken != "" {
					t.Fatalf("previous_token = %q, want empty on a backward empty page", resp.PreviousToken)
				}
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestCatalogGetPublishedCreatorDetailEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	boundaryID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Forward, "title_asc+locale:ja", "Beta", boundaryID.String(), seriesInclusiveKey)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc)).
		WithArgs("ja", creatorID, tenantID, "web", boundaryID, true, "Beta", int32(21)).
		WillReturnRows(seriesIDRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Token:    token,
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty after a failed recovery", resp.PreviousToken, resp.NextToken)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailRejectsBrokenToken(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(1)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Token:    "not-a-token",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("error = %v, want invalid_argument", err)
	}
	if err.Error() != "invalid_argument: token is invalid" {
		t.Fatalf("error = %q, want token internals hidden", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailRejectsTokenFromAnotherOrder(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	token := webToken(pagination.Forward, "published_at_desc", time.Now().UTC().Format(time.RFC3339Nano), uuid.Must(uuid.NewV7()).String())
	expectTenantScope(mock, tenantID, time.Now())
	expectTenantLookup(mock, tenantID, "TENANT", time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(1)))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Token:    token,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("error = %v, want invalid_argument when the token was built for another order", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailLimitOutOfRangeUsesDefault(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnRows(creatorListColumns().
			AddRow(creatorID, "CREATOR00001", "Aoi Sakura", nil, nil, nil, int64(0), int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc)).
		WithArgs("ja", creatorID, tenantID, "web", nil, false, nil, int32(21)).
		WillReturnRows(seriesIDRows())

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
		Limit:    101,
	})
	if err != nil {
		t.Fatalf("GetPublishedCreatorDetail: %v", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailNotFound(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "MISSING00001").
		WillReturnError(sql.ErrNoRows)

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "MISSING00001",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("error = %v, want not_found", err)
	}
	if err.Error() != "not_found: creator not found" {
		t.Fatalf("error = %q, want creator not found", err)
	}
	assertPublicExpectations(t, mock)
}

func TestCatalogGetPublishedCreatorDetailDatabaseErrorIsHidden(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedCreatorForTenant)).
		WithArgs("web", tenantID, nil, "CREATOR00001").
		WillReturnError(errors.New(`pq: relation "creators" does not exist`))

	client := publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetPublishedCreatorDetail(context.Background(), &publirav1.GetPublishedCreatorDetailRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR00001",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetPublishedCreatorDetail code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertPublicExpectations(t, mock)
}

func TestListPublishedCreatorQueriesHavePublicationGuards(t *testing.T) {
	queries := map[string]string{
		"listPublishedCreatorIDsByNameAsc":         dbmodels.ListPublishedCreatorIDsByNameAsc,
		"listPublishedCreatorIDsByNameDesc":        dbmodels.ListPublishedCreatorIDsByNameDesc,
		"listPublishedCreatorsBySearchNameAsc":     dbmodels.ListPublishedCreatorsBySearchNameAsc,
		"listPublishedCreatorsBySearchNameDesc":    dbmodels.ListPublishedCreatorsBySearchNameDesc,
		"listPublishedCreatorsByIDs":               dbmodels.ListPublishedCreatorsByIDs,
		"getPublishedCreatorByPublicID":            dbmodels.GetPublishedCreatorForTenant,
		"listPublishedSeriesIDsByCreatorTitleAsc":  dbmodels.ListPublishedSeriesIDsByCreatorTitleAsc,
		"listPublishedSeriesIDsByCreatorTitleDesc": dbmodels.ListPublishedSeriesIDsByCreatorTitleDesc,
	}
	// Compacted so a drifted copy of the published predicate cannot hide
	// behind different wrapping. This is the same three-way check as
	// ListActiveSeriesIDsByPublishedAtDesc.
	publishedPredicate := compactSQL(`
		s.is_published = true
		AND s.published_at IS NOT NULL
		AND s.published_at <= NOW()
	`)
	creatorPublishedJoin := compactSQL(`
		FROM series_creators sc
		JOIN series s ON s.id = sc.series_id
		WHERE sc.creator_id = c.id
		AND s.tenant_id = c.tenant_id
		AND s.is_published = true
		AND s.published_at IS NOT NULL
		AND s.published_at <= NOW()
	`)
	for name, query := range queries {
		got := compactSQL(query)
		if !strings.Contains(got, publishedPredicate) {
			t.Fatalf("%s is missing the published-series predicate", name)
		}
	}
	for _, name := range []string{
		"listPublishedCreatorIDsByNameAsc",
		"listPublishedCreatorIDsByNameDesc",
		"listPublishedCreatorsBySearchNameAsc",
		"listPublishedCreatorsBySearchNameDesc",
		"listPublishedCreatorsByIDs",
		"getPublishedCreatorByPublicID",
	} {
		if !strings.Contains(compactSQL(queries[name]), creatorPublishedJoin) {
			t.Fatalf("%s does not use the shared creator→published-series join", name)
		}
	}
}

func compactSQL(query string) string {
	return strings.Join(strings.Fields(query), " ")
}
