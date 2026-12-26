package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"image/color"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func creatorColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id",
		"tenant_id",
		"public_id",
		"name",
		"profile_text",
		"created_at",
		"icon_image_id",
		"icon_image_updated_at",
		"icon_image_file_size_bytes",
		"icon_image_width",
		"icon_image_height",
	})
}

func addCreatorRow(
	rows *sqlmock.Rows,
	id, tenantID uuid.UUID,
	publicID, name string,
	createdAt time.Time,
) *sqlmock.Rows {
	return rows.AddRow(id, tenantID, publicID, name, "profile", createdAt, nil, nil, int64(0), int32(0), int32(0))
}

func newCreatorClient(
	t *testing.T,
	tenantID, userID uuid.UUID,
	now time.Time,
) (publiraadminv1connect.AdminCreatorServiceClient, sqlmock.Sqlmock, string) {
	t.Helper()
	testServer, mock := newTestAdminServer(t)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	return publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock, sessionToken
}

func newCreatorRequest(tenantID uuid.UUID) *publiraadminv1.ListCreatorsRequest {
	req := &publiraadminv1.ListCreatorsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	return req
}

func labelColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id",
		"tenant_id",
		"public_id",
		"name",
		"created_at",
		"eye_catch_image_id",
		"eye_catch_image_updated_at",
	})
}

func addLabelRow(
	rows *sqlmock.Rows,
	id, tenantID uuid.UUID,
	publicID, name string,
	createdAt time.Time,
) *sqlmock.Rows {
	return rows.AddRow(id, tenantID, publicID, name, createdAt, nil, nil)
}

func newLabelClient(
	t *testing.T,
	tenantID, userID uuid.UUID,
	now time.Time,
) (publiraadminv1connect.AdminLabelServiceClient, sqlmock.Sqlmock, string) {
	t.Helper()
	testServer, mock := newTestAdminServer(t)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	return publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock, sessionToken
}

func newLabelRequest(tenantID uuid.UUID) *publiraadminv1.ListLabelsRequest {
	req := &publiraadminv1.ListLabelsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	return req
}

func TestListCreatorsSuccess(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addCreatorRow(creatorColumns(), uuid.Must(uuid.NewV7()), tenantID, "CREATOR001", "Creator One", now))

	resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), newCreatorRequest(tenantID))
	if err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	if len(resp.Creators) != 1 {
		t.Fatalf("creators count = %d, want 1", len(resp.Creators))
	}
	if resp.Creators[0].PublicId != "CREATOR001" {
		t.Fatalf("creator public_id = %q, want CREATOR001", resp.Creators[0].PublicId)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty", resp.PreviousToken, resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListCreatorsFirstPageReportsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addCreatorRow(
			addCreatorRow(
				addCreatorRow(creatorColumns(), ids[0], tenantID, "CREATOR001", "First", now),
				ids[1], tenantID, "CREATOR002", "Second", now.Add(-time.Minute),
			),
			ids[2], tenantID, "CREATOR003", "Third", now.Add(-2*time.Minute),
		))

	req := newCreatorRequest(tenantID)
	req.Limit = 2
	resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	if len(resp.Creators) != 2 {
		t.Fatalf("creators count = %d, want the over-fetched row dropped", len(resp.Creators))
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

func TestListCreatorsFollowsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantDesc)).
		WithArgs(tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addCreatorRow(creatorColumns(), uuid.Must(uuid.NewV7()), tenantID, "CREATOR003", "Last", now.Add(-2*time.Minute)))

	req := newCreatorRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID)
	resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListCreatorsFollowsPreviousTokenBackwards(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)
	olderID := uuid.Must(uuid.NewV7())
	newerID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantAsc)).
		WithArgs(tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addCreatorRow(
			addCreatorRow(creatorColumns(), olderID, tenantID, "CREATOR002", "Older", now.Add(-2*time.Minute)),
			newerID, tenantID, "CREATOR001", "Newer", now.Add(-time.Minute),
		))

	req := newCreatorRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.EncodeTimeUUID(pagination.Backward, boundaryAt, boundaryID)
	resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	publicIDs := make([]string, 0, len(resp.Creators))
	for _, creator := range resp.Creators {
		publicIDs = append(publicIDs, creator.PublicId)
	}
	if !slices.Equal(publicIDs, []string{"CREATOR001", "CREATOR002"}) {
		t.Fatalf("public_ids = %v, want backward page restored to descending order", publicIDs)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertExpectations(t, mock)
}

func TestListCreatorsEmptyPageKeepsAWayBack(t *testing.T) {
	tests := []struct {
		name              string
		direction         pagination.Direction
		wantQuery         string
		recoveryDirection pagination.Direction
	}{
		{
			name:              "forward",
			direction:         pagination.Forward,
			wantQuery:         dbmodels.ListCreatorsByTenantDesc,
			recoveryDirection: pagination.Backward,
		},
		{
			name:              "backward",
			direction:         pagination.Backward,
			wantQuery:         dbmodels.ListCreatorsByTenantAsc,
			recoveryDirection: pagination.Forward,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, boundaryID, false, now, int32(21)).
				WillReturnRows(creatorColumns())

			req := newCreatorRequest(tenantID)
			req.Token = pagination.EncodeTimeUUID(test.direction, now, boundaryID)
			resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListCreators: %v", err)
			}
			recoveryToken := resp.PreviousToken
			if test.direction == pagination.Backward {
				recoveryToken = resp.NextToken
			}
			wantRecoveryToken := pagination.EncodeTimeUUIDRecovery(test.recoveryDirection, now, boundaryID)
			if recoveryToken != wantRecoveryToken {
				t.Fatalf("recovery token = %q, want %q", recoveryToken, wantRecoveryToken)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListCreatorsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantAsc)).
		WithArgs(tenantID, boundaryID, true, now, int32(21)).
		WillReturnRows(creatorColumns())

	req := newCreatorRequest(tenantID)
	req.Token = pagination.EncodeTimeUUIDRecovery(pagination.Backward, now, boundaryID)
	resp, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	if len(resp.Creators) != 0 {
		t.Fatalf("creators = %d rows, want an empty page", len(resp.Creators))
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty once recovery also came back empty", resp.PreviousToken, resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListCreatorsRejectsInvalidToken(t *testing.T) {
	tests := []struct {
		name  string
		token string
	}{
		{name: "invalid encoding", token: "not-a-valid-token"},
		{name: "invalid key", token: pagination.Encode(pagination.Forward, "not-a-time", uuid.Must(uuid.NewV7()).String())},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)
			req := newCreatorRequest(tenantID)
			req.Token = test.token

			_, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("ListCreators code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
			if err.Error() != "invalid_argument: token is invalid" {
				t.Fatalf("error = %q, want token internals hidden", err)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestListCreatorsDatabaseErrorIsHidden(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnError(errors.New(`pq: relation "creators" does not exist`))

	_, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), newCreatorRequest(tenantID))
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListCreators code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertExpectations(t, mock)
}

func TestListCreatorsLimitOutOfRangeUsesDefault(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newCreatorClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListCreatorsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(creatorColumns())

	req := newCreatorRequest(tenantID)
	req.Limit = 101
	if _, err := client.ListCreators(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("ListCreators: %v", err)
	}
	assertExpectations(t, mock)
}

func TestCreateCreatorValidationAndSuccess(t *testing.T) {
	tests := []struct {
		name     string
		request  *publiraadminv1.CreateCreatorRequest
		setup    func(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time)
		wantCode connect.Code
	}{
		{
			name: "invalid-name",
			request: &publiraadminv1.CreateCreatorRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: ""},
				Name:   "   ",
			},
			wantCode: connect.CodeInvalidArgument,
		},
		{
			name: "success",
			request: &publiraadminv1.CreateCreatorRequest{
				Tenant:      &publirattypesv1.TenantContext{TenantId: ""},
				Name:        "Creator One",
				ProfileText: "profile",
			},
			setup: func(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
				mock.ExpectBegin()
				expectPublicIDAttempt(mock)
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateCreator)).
					WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), "Creator One", sql.NullString{String: "profile", Valid: true}, uuid.NullUUID{}).
					WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id"}).
						AddRow(uuid.Must(uuid.NewV7()), tenantID, "CREATOR001", "Creator One", "profile", now, nil))
				expectPublicIDAttemptReleased(mock)
				expectAdminAuditLogInsert(mock)
				mock.ExpectCommit()
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByPublicIDForTenant)).
					WithArgs(tenantID, "CREATOR001").
					WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
						AddRow(uuid.Must(uuid.NewV7()), tenantID, "CREATOR001", "Creator One", "profile", now, nil, nil, int64(0), int32(0), int32(0)))
			},
		},
		{
			// The rectangle reaches the icon pipeline, which refuses one the
			// upload cannot hold. Nothing is stored, so no setup is needed.
			name: "crop-outside-image",
			request: &publiraadminv1.CreateCreatorRequest{
				Tenant:               &publirattypesv1.TenantContext{TenantId: ""},
				Name:                 "Creator One",
				IconImageData:        halvedImage(t, 600, 400, color.RGBA{R: 255, A: 255}, color.RGBA{B: 255, A: 255}),
				IconImageContentType: "image/png",
				IconImageCrop:        &publirattypesv1.ImageCropRect{X: 400, Y: 0, Width: 300, Height: 300},
			},
			wantCode: connect.CodeInvalidArgument,
		},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestAdminServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			if tc.request != nil && tc.request.Tenant != nil {
				tc.request.Tenant.TenantId = tenantID.String()
			}
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			if tc.setup != nil {
				tc.setup(mock, tenantID, now)
			}

			client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			req := tc.request

			resp, err := client.CreateCreator(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantCode == 0 {
				if err != nil {
					t.Fatalf("CreateCreator: %v", err)
				}
				if resp.Creator == nil {
					t.Fatalf("creator is nil")
				}
				if resp.Creator.PublicId != "CREATOR001" {
					t.Fatalf("creator public_id = %q, want CREATOR001", resp.Creator.PublicId)
				}
			} else if connect.CodeOf(err) != tc.wantCode {
				t.Fatalf("CreateCreator code = %v, want %v", connect.CodeOf(err), tc.wantCode)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateCreatorSuccess(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(creatorID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
			AddRow(creatorID, tenantID, "CREATOR001", "Before", "old", now, nil, nil, int64(0), int32(0), int32(0)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateCreator)).
		WithArgs("After", sql.NullString{String: "new", Valid: true}, uuid.NullUUID{}, tenantID, creatorID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectCatalogIndexSync(mock, tenantID, "creator", creatorID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
			AddRow(creatorID, tenantID, "CREATOR001", "After", "new", now, nil, nil, int64(0), int32(0), int32(0)))

	client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateCreatorRequest{
		Tenant:      &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		CreatorId:   creatorID.String(),
		Name:        "After",
		ProfileText: "new",
	}

	resp, err := client.UpdateCreator(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("UpdateCreator: %v", err)
	}
	if resp.Creator == nil {
		t.Fatalf("creator is nil")
	}
	if resp.Creator.Name != "After" {
		t.Fatalf("creator name = %q, want After", resp.Creator.Name)
	}
	assertExpectations(t, mock)
}

func TestUpdateCreatorRejectsACropTheUploadCannotHold(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateCreatorRequest{
		Tenant:               &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		CreatorId:            "0190f0b5-7c1a-7000-8000-000000000001",
		Name:                 "After",
		IconImageData:        halvedImage(t, 600, 400, color.RGBA{R: 255, A: 255}, color.RGBA{B: 255, A: 255}),
		IconImageContentType: "image/png",
		IconImageCrop:        &publirattypesv1.ImageCropRect{X: 400, Y: 0, Width: 300, Height: 300},
	}

	if _, err := client.UpdateCreator(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateCreator code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}

func TestCreatorIconRefusalNamesTheField(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	tenant := &publirattypesv1.TenantContext{TenantId: tenantID.String()}

	icons := []struct {
		name        string
		data        []byte
		contentType string
		wantField   string
	}{
		{"wrong content type", []byte("GIF89a"), "image/gif", "icon_image_content_type"},
		{"undeclared wrong content type", []byte("GIF89a"), "", "icon_image_content_type"},
		{"oversize image", make([]byte, imageproc.CreatorIconMaxBytes+1), "image/png", "icon_image_data"},
	}
	for _, icon := range icons {
		uploads := map[string]func(context.Context, publiraadminv1connect.AdminCreatorServiceClient) error{
			"CreateCreator": func(ctx context.Context, client publiraadminv1connect.AdminCreatorServiceClient) error {
				_, err := client.CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{
					Tenant: tenant, Name: "Author", IconImageData: icon.data, IconImageContentType: icon.contentType,
				})
				return err
			},
			"UpdateCreator": func(ctx context.Context, client publiraadminv1connect.AdminCreatorServiceClient) error {
				_, err := client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{
					Tenant: tenant, CreatorId: uuid.Must(uuid.NewV7()).String(), Name: "Author", IconImageData: icon.data, IconImageContentType: icon.contentType,
				})
				return err
			},
		}
		for rpc, upload := range uploads {
			t.Run(rpc+" "+icon.name, func(t *testing.T) {
				testServer, mock := newTestAdminServer(t)
				expectTenantScope(mock, tenantID, now)
				expectTenantLookup(mock, tenantID, "TENANT", now)
				expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

				client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
				err := upload(testutil.WithBearer(context.Background(), sessionToken), client)
				if connect.CodeOf(err) != connect.CodeInvalidArgument {
					t.Fatalf("error code = %v, want invalid_argument (err: %v)", connect.CodeOf(err), err)
				}
				if field, _ := fieldViolation(t, err); field != icon.wantField {
					t.Fatalf("field violation = %s, want %s", field, icon.wantField)
				}
				assertExpectations(t, mock)
			})
		}
	}
}

func TestGetCreatorSuccessAndNotFound(t *testing.T) {
	tests := []struct {
		name          string
		publicID      string
		rows          *sqlmock.Rows
		wantCode      connect.Code
		wantCreatorID string
	}{
		{
			name:     "normal",
			publicID: "CREATOR001",
			rows: sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
				AddRow(uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), "CREATOR001", "Aoi Sakura", "Draws things", time.Now(), nil, nil, int64(0), int32(0), int32(0)),
			wantCreatorID: "CREATOR001",
		},
		{
			// Another tenant's creator is filtered out by tenant_id, so it is
			// indistinguishable from a missing one.
			name:     "cross-tenant",
			publicID: "CREATOR_OTHER_TENANT",
			rows:     sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}),
			wantCode: connect.CodeNotFound,
		},
		{
			name:     "not-found",
			publicID: "CREATOR_MISSING",
			rows:     sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}),
			wantCode: connect.CodeNotFound,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestAdminServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now()
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByPublicIDForTenant)).
				WithArgs(tenantID, tc.publicID).
				WillReturnRows(tc.rows)

			client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			req := &publiraadminv1.GetCreatorRequest{
				Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				PublicId: tc.publicID,
			}

			resp, err := client.GetCreator(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantCode == 0 {
				if err != nil {
					t.Fatalf("GetCreator: %v", err)
				}
				if resp.Creator == nil {
					t.Fatalf("creator is nil")
				}
				if resp.Creator.PublicId != tc.wantCreatorID {
					t.Fatalf("creator public_id = %q, want %q", resp.Creator.PublicId, tc.wantCreatorID)
				}
			} else if connect.CodeOf(err) != tc.wantCode {
				t.Fatalf("GetCreator code = %v, want %v", connect.CodeOf(err), tc.wantCode)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestGetCreatorDatabaseErrorIsHidden(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByPublicIDForTenant)).
		WithArgs(tenantID, "CREATOR001").
		WillReturnError(errors.New(`pq: relation "creators" does not exist`))

	client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.GetCreatorRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "CREATOR001",
	}

	_, err := client.GetCreator(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetCreator code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertExpectations(t, mock)
}

func TestGetLabelSuccessAndNotFound(t *testing.T) {
	tests := []struct {
		name        string
		publicID    string
		rows        *sqlmock.Rows
		wantCode    connect.Code
		wantLabelID string
	}{
		{
			name:     "normal",
			publicID: "LABEL001",
			rows: sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
				AddRow(uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), "LABEL001", "Weekly", time.Now(), nil, nil),
			wantLabelID: "LABEL001",
		},
		{
			// Another tenant's label is filtered out by tenant_id, so it is
			// indistinguishable from a missing one.
			name:     "cross-tenant",
			publicID: "LABEL_OTHER_TENANT",
			rows:     sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}),
			wantCode: connect.CodeNotFound,
		},
		{
			name:     "not-found",
			publicID: "LABEL_MISSING",
			rows:     sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}),
			wantCode: connect.CodeNotFound,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestAdminServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now()
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByPublicIDForTenant)).
				WithArgs(tenantID, tc.publicID).
				WillReturnRows(tc.rows)

			client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			req := &publiraadminv1.GetLabelRequest{
				Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				PublicId: tc.publicID,
			}

			resp, err := client.GetLabel(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantCode == 0 {
				if err != nil {
					t.Fatalf("GetLabel: %v", err)
				}
				if resp.Label == nil {
					t.Fatalf("label is nil")
				}
				if resp.Label.PublicId != tc.wantLabelID {
					t.Fatalf("label public_id = %q, want %q", resp.Label.PublicId, tc.wantLabelID)
				}
			} else if connect.CodeOf(err) != tc.wantCode {
				t.Fatalf("GetLabel code = %v, want %v", connect.CodeOf(err), tc.wantCode)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestGetLabelReturnsEyeCatchVariants(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	labelID := uuid.Must(uuid.NewV7())
	imageID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByPublicIDForTenant)).
		WithArgs(tenantID, "LABEL001").
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(labelID, tenantID, "LABEL001", "Weekly", now, imageID, now))
	variantID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListLabelImageVariantsByImageIDs)).
		WithArgs(tenantID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "label_image_id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height"}).
			AddRow(variantID, imageID, "square", "md", "image/webp", int64(2048), int32(512), int32(512)))

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.GetLabelRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "LABEL001",
	}

	resp, err := client.GetLabel(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("GetLabel: %v", err)
	}
	if resp.Label == nil {
		t.Fatalf("label is nil")
	}
	if got := len(resp.Label.EyeCatchImageVariants); got != 1 {
		t.Fatalf("eye_catch_image_variants count = %d, want 1", got)
	}
	variant := resp.Label.EyeCatchImageVariants[0]
	if variant.Url != protomapper.EyeCatchVariantURL(protomapper.HostRelative, "labels", imageID, "square", 512, variantID) {
		t.Fatalf("eye_catch_image_variants url = %q, want the row's delivery url", variant.Url)
	}
	if variant.Label != "md" || variant.VariantType != "square" {
		t.Fatalf("variant = %+v, want square/md", variant)
	}
	assertExpectations(t, mock)
}

func TestGetLabelDatabaseErrorIsHidden(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByPublicIDForTenant)).
		WithArgs(tenantID, "LABEL001").
		WillReturnError(errors.New(`pq: relation "labels" does not exist`))

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.GetLabelRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		PublicId: "LABEL001",
	}

	_, err := client.GetLabel(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetLabel code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertExpectations(t, mock)
}

func TestListLabelsSuccess(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListLabelsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addLabelRow(labelColumns(), uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Weekly", now))

	resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), newLabelRequest(tenantID))
	if err != nil {
		t.Fatalf("ListLabels: %v", err)
	}
	if len(resp.Labels) != 1 {
		t.Fatalf("labels count = %d, want 1", len(resp.Labels))
	}
	if resp.Labels[0].PublicId != "LABEL001" {
		t.Fatalf("label public_id = %q, want LABEL001", resp.Labels[0].PublicId)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty", resp.PreviousToken, resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListLabelsFirstPageReportsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListLabelsByTenantDesc)).
		WithArgs(tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addLabelRow(
			addLabelRow(
				addLabelRow(labelColumns(), ids[0], tenantID, "LABEL001", "First", now),
				ids[1], tenantID, "LABEL002", "Second", now.Add(-time.Minute),
			),
			ids[2], tenantID, "LABEL003", "Third", now.Add(-2*time.Minute),
		))

	req := newLabelRequest(tenantID)
	req.Limit = 2
	resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListLabels: %v", err)
	}
	if len(resp.Labels) != 2 {
		t.Fatalf("labels count = %d, want the over-fetched row dropped", len(resp.Labels))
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

func TestListLabelsFollowsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListLabelsByTenantDesc)).
		WithArgs(tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addLabelRow(labelColumns(), uuid.Must(uuid.NewV7()), tenantID, "LABEL003", "Last", now.Add(-2*time.Minute)))

	req := newLabelRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Forward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListLabels: %v", err)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertExpectations(t, mock)
}

func TestListLabelsFollowsPreviousTokenBackwards(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)
	olderID := uuid.Must(uuid.NewV7())
	newerID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListLabelsByTenantAsc)).
		WithArgs(tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addLabelRow(
			addLabelRow(labelColumns(), olderID, tenantID, "LABEL002", "Older", now.Add(-2*time.Minute)),
			newerID, tenantID, "LABEL001", "Newer", now.Add(-time.Minute),
		))

	req := newLabelRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Backward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListLabels: %v", err)
	}
	publicIDs := make([]string, 0, len(resp.Labels))
	for _, label := range resp.Labels {
		publicIDs = append(publicIDs, label.PublicId)
	}
	if !slices.Equal(publicIDs, []string{"LABEL001", "LABEL002"}) {
		t.Fatalf("public_ids = %v, want backward page restored to descending order", publicIDs)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertExpectations(t, mock)
}

func TestListLabelsEmptyPageKeepsAWayBack(t *testing.T) {
	tests := []struct {
		name                string
		direction           pagination.Direction
		wantQuery           string
		wantRecoveryQuery   string
		wantRecoveredLabels []string
	}{
		{
			name:                "forward",
			direction:           pagination.Forward,
			wantQuery:           dbmodels.ListLabelsByTenantDesc,
			wantRecoveryQuery:   dbmodels.ListLabelsByTenantAsc,
			wantRecoveredLabels: []string{"LABEL001", "LABEL002"},
		},
		{
			name:                "backward",
			direction:           pagination.Backward,
			wantQuery:           dbmodels.ListLabelsByTenantAsc,
			wantRecoveryQuery:   dbmodels.ListLabelsByTenantDesc,
			wantRecoveredLabels: []string{"LABEL002", "LABEL003"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, boundaryID, false, now, int32(21)).
				WillReturnRows(labelColumns())

			req := newLabelRequest(tenantID)
			req.Token = pagination.Encode(test.direction, now.Format(time.RFC3339Nano), boundaryID.String())
			resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListLabels: %v", err)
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
			recoveryRows := labelColumns()
			if test.direction == pagination.Forward {
				recoveryRows = addLabelRow(recoveryRows, boundaryID, tenantID, "LABEL002", "Boundary", now)
				recoveryRows = addLabelRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Newer", now.Add(time.Minute))
			} else {
				recoveryRows = addLabelRow(recoveryRows, boundaryID, tenantID, "LABEL002", "Boundary", now)
				recoveryRows = addLabelRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, "LABEL003", "Older", now.Add(-time.Minute))
			}
			mock.ExpectQuery(regexp.QuoteMeta(test.wantRecoveryQuery)).
				WithArgs(tenantID, boundaryID, true, now, int32(21)).
				WillReturnRows(recoveryRows)

			recoveryReq := newLabelRequest(tenantID)
			recoveryReq.Token = recoveryToken
			recovered, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), recoveryReq)
			if err != nil {
				t.Fatalf("ListLabels recovery: %v", err)
			}
			publicIDs := make([]string, 0, len(recovered.Labels))
			for _, label := range recovered.Labels {
				publicIDs = append(publicIDs, label.PublicId)
			}
			if !slices.Equal(publicIDs, test.wantRecoveredLabels) {
				t.Fatalf("recovered public_ids = %v, want %v", publicIDs, test.wantRecoveredLabels)
			}
			assertExpectations(t, mock)
		})
	}
}

// Recovery happens once. When the boundary row itself is gone the recovery
// query is empty too, and both tokens stay empty so the client falls back to
// the first page instead of bouncing between empty pages.
func TestListLabelsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		wantQuery string
	}{
		{
			name:      "recovering backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListLabelsByTenantAsc,
		},
		{
			name:      "recovering forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListLabelsByTenantDesc,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs(tenantID, boundaryID, true, now, int32(21)).
				WillReturnRows(labelColumns())

			req := newLabelRequest(tenantID)
			req.Token = pagination.EncodeTimeUUIDRecovery(test.direction, now, boundaryID)
			resp, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
			if err != nil {
				t.Fatalf("ListLabels: %v", err)
			}
			if len(resp.Labels) != 0 {
				t.Fatalf("labels = %d rows, want an empty page", len(resp.Labels))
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

func TestListLabelsInvalidToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock, sessionToken := newLabelClient(t, tenantID, userID, now)
	req := newLabelRequest(tenantID)
	req.Token = "not-a-valid-token"

	_, err := client.ListLabels(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListLabels code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	if err.Error() != "invalid_argument: token is invalid" {
		t.Fatalf("error = %q, want token internals hidden", err)
	}
	assertExpectations(t, mock)
}

func TestCreateLabelValidationAndSuccess(t *testing.T) {
	tests := []struct {
		name     string
		request  *publiraadminv1.CreateLabelRequest
		setup    func(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time)
		wantCode connect.Code
	}{
		{
			name: "invalid-name",
			request: &publiraadminv1.CreateLabelRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: ""},
				Name:   "   ",
			},
			wantCode: connect.CodeInvalidArgument,
		},
		{
			name: "success",
			request: &publiraadminv1.CreateLabelRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: ""},
				Name:   "Weekly",
			},
			setup: func(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
				mock.ExpectBegin()
				expectPublicIDAttempt(mock)
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateLabel)).
					WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), "Weekly", uuid.NullUUID{}).
					WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id"}).
						AddRow(uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Weekly", now, nil))
				expectPublicIDAttemptReleased(mock)
				expectAdminAuditLogInsert(mock)
				mock.ExpectCommit()
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByPublicIDForTenant)).
					WithArgs(tenantID, "LABEL001").
					WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
						AddRow(uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Weekly", now, nil, nil))
			},
		},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestAdminServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT", now)
			if tc.request != nil && tc.request.Tenant != nil {
				tc.request.Tenant.TenantId = tenantID.String()
			}
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			if tc.setup != nil {
				tc.setup(mock, tenantID, now)
			}

			client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			req := tc.request

			resp, err := client.CreateLabel(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantCode == 0 {
				if err != nil {
					t.Fatalf("CreateLabel: %v", err)
				}
				if resp.Label == nil {
					t.Fatalf("label is nil")
				}
				if resp.Label.PublicId != "LABEL001" {
					t.Fatalf("label public_id = %q, want LABEL001", resp.Label.PublicId)
				}
			} else if connect.CodeOf(err) != tc.wantCode {
				t.Fatalf("CreateLabel code = %v, want %v", connect.CodeOf(err), tc.wantCode)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateLabelSuccess(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	labelID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(labelID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(labelID, tenantID, "LABEL001", "Before", now, nil, nil))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateLabel)).
		WithArgs("After", uuid.NullUUID{}, tenantID, labelID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectCatalogIndexSync(mock, tenantID, "label", labelID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(labelID, tenantID, "LABEL001", "After", now, nil, nil))

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateLabelRequest{
		Tenant:  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		LabelId: labelID.String(),
		Name:    "After",
	}

	resp, err := client.UpdateLabel(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("UpdateLabel: %v", err)
	}
	if resp.Label == nil {
		t.Fatalf("label is nil")
	}
	if resp.Label.Name != "After" {
		t.Fatalf("label name = %q, want After", resp.Label.Name)
	}
	assertExpectations(t, mock)
}

func TestUpdateLabelRejectsClearAndImageTogether(t *testing.T) {
	testServer, mock := newTestAdminServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateLabelRequest{
		Tenant:                   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		LabelId:                  "0190f0b5-7c1a-7000-8000-000000000001",
		Name:                     "After",
		ClearEyeCatchImage:       true,
		EyeCatchImageData:        oneByOnePNG,
		EyeCatchImageContentType: "image/png",
	}

	_, err := client.UpdateLabel(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateLabel code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}

func TestLabelRevalidateTags(t *testing.T) {
	tags := labelRevalidateTags(" tenant-id ")
	want := []string{
		"tenant:tenant-id:labels",
		"tenant:tenant-id:series:list",
		"tenant:tenant-id:series:detail",
	}
	if !slices.Equal(tags, want) {
		t.Fatalf("labelRevalidateTags() = %v, want %v", tags, want)
	}
}

func wantLabelRevalidateTags(tenantID uuid.UUID) []string {
	return []string{
		"tenant:" + tenantID.String() + ":labels",
		"tenant:" + tenantID.String() + ":series:detail",
		"tenant:" + tenantID.String() + ":series:list",
	}
}

func TestCreateLabelRevalidatesTheLabelAndSeriesCaches(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	testServer, mock := newTestAdminServer(t, revalidations.attach)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateLabel)).
		WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), "Weekly", uuid.NullUUID{}).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id"}).
			AddRow(uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Weekly", now, nil))
	expectPublicIDAttemptReleased(mock)
	expectRevalidationRecord(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByPublicIDForTenant)).
		WithArgs(tenantID, "LABEL001").
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(uuid.Must(uuid.NewV7()), tenantID, "LABEL001", "Weekly", now, nil, nil))

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.CreateLabelRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Name:   "Weekly",
	}

	if _, err := client.CreateLabel(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	revalidations.waitForTags(t, wantLabelRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

func TestUpdateLabelRevalidatesTheLabelAndSeriesCaches(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	testServer, mock := newTestAdminServer(t, revalidations.attach)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	labelID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(labelID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(labelID, tenantID, "LABEL001", "Before", now, nil, nil))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateLabel)).
		WithArgs("After", uuid.NullUUID{}, tenantID, labelID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectCatalogIndexSync(mock, tenantID, "label", labelID)
	expectRevalidationRecord(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLabelByIDForTenant)).
		WithArgs(tenantID, labelID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "created_at", "eye_catch_image_id", "eye_catch_image_updated_at"}).
			AddRow(labelID, tenantID, "LABEL001", "After", now, nil, nil))

	client := publiraadminv1connect.NewAdminLabelServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateLabelRequest{
		Tenant:  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		LabelId: labelID.String(),
		Name:    "After",
	}

	if _, err := client.UpdateLabel(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateLabel: %v", err)
	}
	revalidations.waitForTags(t, wantLabelRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

func TestCreatorRevalidateTags(t *testing.T) {
	tags := creatorRevalidateTags(" tenant-id ")
	want := []string{
		"tenant:tenant-id:creators",
		"tenant:tenant-id:series:detail",
	}
	if !slices.Equal(tags, want) {
		t.Fatalf("creatorRevalidateTags() = %v, want %v", tags, want)
	}
}

func wantCreatorRevalidateTags(tenantID uuid.UUID) []string {
	return []string{
		"tenant:" + tenantID.String() + ":creators",
		"tenant:" + tenantID.String() + ":series:detail",
	}
}

func TestCreateCreatorRevalidatesTheCreatorAndSeriesCaches(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	testServer, mock := newTestAdminServer(t, revalidations.attach)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateCreator)).
		WithArgs(sqlmock.AnyArg(), tenantID, sqlmock.AnyArg(), "Creator One", sql.NullString{}, uuid.NullUUID{}).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id"}).
			AddRow(uuid.Must(uuid.NewV7()), tenantID, "CREATOR001", "Creator One", nil, now, nil))
	expectPublicIDAttemptReleased(mock)
	expectRevalidationRecord(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByPublicIDForTenant)).
		WithArgs(tenantID, "CREATOR001").
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
			AddRow(uuid.Must(uuid.NewV7()), tenantID, "CREATOR001", "Creator One", nil, now, nil, nil, int64(0), int32(0), int32(0)))

	client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.CreateCreatorRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Name:   "Creator One",
	}

	if _, err := client.CreateCreator(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("CreateCreator: %v", err)
	}
	revalidations.waitForTags(t, wantCreatorRevalidateTags(tenantID))
	assertExpectations(t, mock)
}

func TestUpdateCreatorRevalidatesTheCreatorAndSeriesCaches(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	testServer, mock := newTestAdminServer(t, revalidations.attach)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	creatorID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(creatorID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
			AddRow(creatorID, tenantID, "CREATOR001", "Before", "old", now, nil, nil, int64(0), int32(0), int32(0)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.UpdateCreator)).
		WithArgs("After", sql.NullString{String: "new", Valid: true}, uuid.NullUUID{}, tenantID, creatorID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectCatalogIndexSync(mock, tenantID, "creator", creatorID)
	expectRevalidationRecord(mock, tenantID)
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetCreatorByIDForTenant)).
		WithArgs(tenantID, creatorID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "public_id", "name", "profile_text", "created_at", "icon_image_id", "icon_image_updated_at", "icon_image_file_size_bytes", "icon_image_width", "icon_image_height"}).
			AddRow(creatorID, tenantID, "CREATOR001", "After", "new", now, nil, nil, int64(0), int32(0), int32(0)))

	client := publiraadminv1connect.NewAdminCreatorServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	req := &publiraadminv1.UpdateCreatorRequest{
		Tenant:      &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		CreatorId:   creatorID.String(),
		Name:        "After",
		ProfileText: "new",
	}

	if _, err := client.UpdateCreator(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
		t.Fatalf("UpdateCreator: %v", err)
	}
	revalidations.waitForTags(t, wantCreatorRevalidateTags(tenantID))
	assertExpectations(t, mock)
}
