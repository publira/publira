package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantlock"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

func tenantTestColumns() []string {
	return []string{"id", "public_id", "domain", "name", "created_at", "status", "admin_domain", "timezone", "default_locale", "supported_locales", "image_domain", "deletion_requested_at"}
}

func tenantMemberColumns() []string {
	return []string{"user_id", "public_id", "name", "email", "role", "status", "created_at"}
}

func addTenantRow(rows *sqlmock.Rows, id uuid.UUID, publicID, name string, createdAt time.Time) *sqlmock.Rows {
	return rows.AddRow(id, publicID, publicID+".example.com", name, createdAt, tenantstatus.Active, nil, tenanttz.Default, "ja", testSupportedLocalesRow, nil, nil)
}

func TestTenantToProtoExposesTimezone(t *testing.T) {
	tests := []struct {
		name            string
		stored          string
		platformDefault string
		want            string
	}{
		{name: "configured value", stored: "America/Los_Angeles", platformDefault: "Europe/Berlin", want: "America/Los_Angeles"},
		{name: "blank falls back to the platform default", stored: "", platformDefault: "Europe/Berlin", want: "Europe/Berlin"},
		{name: "blank platform default falls back to the built-in default", stored: "", platformDefault: "", want: tenanttz.Default},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := tenantToProto(dbmodels.Tenant{
				PublicID:  "TENANT001",
				Name:      "Test Tenant",
				Status:    tenantstatus.Active,
				Domain:    "tenant.example.com",
				CreatedAt: time.Now(),
				Timezone:  tt.stored,
			}, func() string { return tt.platformDefault })
			if got.Timezone != tt.want {
				t.Fatalf("timezone = %q, want %q", got.Timezone, tt.want)
			}
		})
	}
}

func TestListTenantsFirstPageReportsNextToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantsDesc)).
		WithArgs(
			sql.NullString{String: "Acme", Valid: true},
			sql.NullString{String: tenantstatus.Active, Valid: true},
			uuid.NullUUID{}, false, sql.NullTime{}, int32(3),
		).
		WillReturnRows(addTenantRow(
			addTenantRow(
				addTenantRow(sqlmock.NewRows(tenantTestColumns()), ids[0], "TENANT001", "Acme One", now),
				ids[1], "TENANT002", "Acme Two", now.Add(-time.Minute),
			),
			ids[2], "TENANT003", "Acme Three", now.Add(-2*time.Minute),
		))

	resp, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{
		Limit:  2,
		Name:   " Acme ",
		Status: " active ",
	})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if len(resp.Tenants) != 2 {
		t.Fatalf("tenant count = %d, want the over-fetched row dropped", len(resp.Tenants))
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	cursor, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	wantKeys := []string{"created_at_desc+name:Acme+status:active", now.Add(-time.Minute).Format(time.RFC3339Nano), ids[1].String()}
	if cursor.Direction != pagination.Forward || !slices.Equal(cursor.Keys, wantKeys) {
		t.Fatalf("next_token = %+v, want forward keys %v", cursor, wantKeys)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantsFollowsNextToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantsDesc)).
		WithArgs(
			sql.NullString{},
			sql.NullString{},
			boundaryID, false, boundaryAt, int32(3),
		).
		WillReturnRows(addTenantRow(
			sqlmock.NewRows(tenantTestColumns()), uuid.Must(uuid.NewV7()), "TENANT003", "Third", now.Add(-2*time.Minute),
		))

	resp, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{
		Limit: 2,
		Token: pagination.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the previous page")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantsFollowsPreviousTokenBackwards(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantsAsc)).
		WithArgs(
			sql.NullString{},
			sql.NullString{},
			boundaryID, false, boundaryAt, int32(3),
		).
		WillReturnRows(addTenantRow(
			addTenantRow(sqlmock.NewRows(tenantTestColumns()), uuid.Must(uuid.NewV7()), "TENANT002", "Older", now.Add(-2*time.Minute)),
			uuid.Must(uuid.NewV7()), "TENANT001", "Newer", now.Add(-time.Minute),
		))

	resp, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{
		Limit: 2,
		Token: pagination.EncodeTimeUUID(pagination.Backward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	publicIDs := []string{resp.Tenants[0].PublicId, resp.Tenants[1].PublicId}
	if !slices.Equal(publicIDs, []string{"TENANT001", "TENANT002"}) {
		t.Fatalf("public IDs = %v, want backward page restored to descending order", publicIDs)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantsEmptyPageReturnsOneRecoveryToken(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		query     string
	}{
		{name: "forward", direction: pagination.Forward, query: dbmodels.ListTenantsDesc},
		{name: "backward", direction: pagination.Backward, query: dbmodels.ListTenantsAsc},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			mock.ExpectQuery(regexp.QuoteMeta(test.query)).
				WithArgs(
					sql.NullString{},
					sql.NullString{},
					boundaryID, false, now, int32(21),
				).
				WillReturnRows(sqlmock.NewRows(tenantTestColumns()))

			resp, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{
				Token: pagination.EncodeTimeUUID(test.direction, now, boundaryID),
			})
			if err != nil {
				t.Fatalf("ListTenants: %v", err)
			}
			if test.direction == pagination.Forward {
				want := pagination.EncodeTimeUUIDRecovery(pagination.Backward, now, boundaryID)
				if resp.PreviousToken != want || resp.NextToken != "" {
					t.Fatalf("tokens = (%q, %q), want recovery previous token %q", resp.PreviousToken, resp.NextToken, want)
				}
			} else {
				want := pagination.EncodeTimeUUIDRecovery(pagination.Forward, now, boundaryID)
				if resp.PreviousToken != "" || resp.NextToken != want {
					t.Fatalf("tokens = (%q, %q), want recovery next token %q", resp.PreviousToken, resp.NextToken, want)
				}
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestListTenantsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantsDesc)).
		WithArgs(
			sql.NullString{},
			sql.NullString{},
			boundaryID, true, now, int32(21),
		).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()))

	resp, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{
		Token: pagination.EncodeTimeUUIDRecovery(pagination.Forward, now, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty after one recovery", resp.PreviousToken, resp.NextToken)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantsRejectsAnotherFiltersToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	active := pagination.NewListKey("created_at_desc").Value("status", tenantstatus.Active)

	tests := map[string]struct {
		token string
		req   *publirasplatformv1.ListTenantsRequest
	}{
		"another status": {
			token: active.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListTenantsRequest{Status: "suspended"},
		},
		"a filter added": {
			token: active.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListTenantsRequest{Name: "Acme", Status: tenantstatus.Active},
		},
		"a filter removed": {
			token: active.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListTenantsRequest{},
		},
		"an unfiltered token": {
			token: pagination.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListTenantsRequest{Status: tenantstatus.Active},
		},
		"a recovery token": {
			token: active.EncodeTimeUUIDRecovery(pagination.Backward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListTenantsRequest{Status: "suspended"},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			tt.req.Token = tt.token
			_, err := server.ListTenants(context.Background(), tt.req)
			if err == nil || err.Error() != "invalid_argument: token was issued for another filter" {
				t.Fatalf("ListTenants error = %v, want invalid_argument for another filter", err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestListTenantsRejectsInvalidToken(t *testing.T) {
	tests := []string{
		"not-base64",
		pagination.Encode(pagination.Forward, "not-a-time", uuid.Must(uuid.NewV7()).String()),
		pagination.Encode(pagination.Forward, time.Now().Format(time.RFC3339Nano), uuid.Must(uuid.NewV7()).String(), "not-inclusive"),
	}

	for _, token := range tests {
		server, mock := newOperatorHandlerTestServer(t)
		_, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{Token: token})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ListTenants code = %v, want invalid_argument", connect.CodeOf(err))
		}
		assertOperatorHandlerExpectations(t, mock)
	}
}

func TestListTenantsDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantsDesc)).
		WithArgs(
			sql.NullString{},
			sql.NullString{},
			uuid.NullUUID{}, false, sql.NullTime{}, int32(21),
		).
		WillReturnError(errors.New(`pq: relation "tenants" does not exist`))

	_, err := server.ListTenants(context.Background(), &publirasplatformv1.ListTenantsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListTenants code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantMembersSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	member1ID := uuid.Must(uuid.NewV7())
	member2ID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantMembersDesc)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(sqlmock.NewRows(tenantMemberColumns()).
			AddRow(member1ID, "USER000001", "Alice", "alice@example.com", "tenant_admin", "active", now).
			AddRow(member2ID, "USER000002", "Bob", "bob@example.com", "tenant_editor", "active", now))

	resp, err := server.ListTenantMembers(context.Background(), &publirasplatformv1.ListTenantMembersRequest{TenantId: tenantID.String()})
	if err != nil {
		t.Fatalf("ListTenantMembers: %v", err)
	}
	if len(resp.Members) != 2 {
		t.Fatalf("member count = %d, want 2", len(resp.Members))
	}
	if resp.Members[0].UserId != member1ID.String() {
		t.Fatalf("members[0].user_id = %q, want %s", resp.Members[0].UserId, member1ID)
	}
	if resp.Members[0].Role != "tenant_admin" {
		t.Fatalf("members[0].role = %q, want tenant_admin", resp.Members[0].Role)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantMembersRejectsAnotherTenantsToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	otherTenant := pagination.NewListKey("created_at_desc").Value("tenant_id", testUserID)

	for name, token := range map[string]string{
		"boundary": otherTenant.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
		"recovery": otherTenant.EncodeTimeUUIDRecovery(pagination.Backward, boundaryAt, boundaryID),
	} {
		t.Run(name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			_, err := server.ListTenantMembers(context.Background(), &publirasplatformv1.ListTenantMembersRequest{
				TenantId: testTenantID,
				Token:    token,
			})
			if err == nil || err.Error() != "invalid_argument: token was issued for another filter" {
				t.Fatalf("ListTenantMembers with another tenant's token error = %v, want invalid_argument", err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestListTenantMembersEmptyList(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantMembersDesc)).
		WithArgs(uuid.NullUUID{UUID: tenantID, Valid: true}, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(sqlmock.NewRows(tenantMemberColumns()))

	resp, err := server.ListTenantMembers(context.Background(), &publirasplatformv1.ListTenantMembersRequest{TenantId: tenantID.String()})
	if err != nil {
		t.Fatalf("ListTenantMembers: %v", err)
	}
	if len(resp.Members) != 0 {
		t.Fatalf("member count = %d, want 0", len(resp.Members))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListTenantMembersTenantNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(uuid.MustParse(testTenantID)).
		WillReturnError(sql.ErrNoRows)

	_, err := server.ListTenantMembers(context.Background(), &publirasplatformv1.ListTenantMembersRequest{TenantId: testTenantID})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ListTenantMembers code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// expectTenantMemberAuditLogInsert expects the entry a member change files
// inside its transaction, under the operator, naming the user, and filed
// under the tenant whose role it is.
func expectTenantMemberAuditLogInsert(mock sqlmock.Sqlmock, operatorID, tenantID uuid.UUID, action string, userID uuid.UUID) {
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.InsertPlatformAuditLog)).
		WithArgs(sqlmock.AnyArg(), uuid.NullUUID{UUID: operatorID, Valid: true}, "platform_operator", action, "user", userID.String(), auditlog.OutcomeSuccess, nil, nil, uuid.NullUUID{UUID: tenantID, Valid: true}, nil, nil, nil, nil).
		WillReturnResult(sqlmock.NewResult(0, 1))
}

// expectAdminLock expects the tenant's administrator lock, which every change
// to a member's roles takes before reading them.
func expectAdminLock(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectExec(regexp.QuoteMeta("SELECT set_config('lock_timeout', $1, true)")).
		WithArgs(tenantlock.Timeout.String()).
		WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectExec(regexp.QuoteMeta("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))")).
		WithArgs("tenant-admins:" + tenantID.String()).
		WillReturnResult(sqlmock.NewResult(0, 0))
}

// expectAccountLock expects the administrator lock and the account's row that
// adding a member reads before granting, answering an account that is active
// with a confirmed address and a proven password.
func expectAccountLock(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID, now time.Time) {
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForUpdate)).
		WithArgs(tenantID, userID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
			AddRow(userID, "USER000001", "alice@example.com", "hashed", "Alice", now, "active", tenantID, now, int32(1), nil, nil, nil, nil, now, nil, nil, nil, nil))
}

func TestAddTenantMemberSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())
	operatorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))

	expectAccountLock(mock, tenantID, targetUserID, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateTenantUserRole)).
		WithArgs(sqlmock.AnyArg(), tenantID, targetUserID, "tenant_admin").
		WillReturnRows(sqlmock.NewRows([]string{"id", "user_id", "role", "created_at", "tenant_id"}).
			AddRow(uuid.Must(uuid.NewV7()), targetUserID, "tenant_admin", now, tenantID))
	expectTenantMemberAuditLogInsert(mock, operatorID, tenantID, "tenant_member_added", targetUserID)
	mock.ExpectCommit()

	resp, err := server.AddTenantMember(newOperatorActorContext(operatorID), &publirasplatformv1.AddTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
		Role:     "tenant_admin",
	})
	if err != nil {
		t.Fatalf("AddTenantMember: %v", err)
	}
	if resp.Member.UserId != targetUserID.String() {
		t.Fatalf("member.user_id = %q, want %s", resp.Member.UserId, targetUserID)
	}
	if resp.Member.Role != "tenant_admin" {
		t.Fatalf("member.role = %q, want tenant_admin", resp.Member.Role)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestAddTenantMemberByEmailSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())
	operatorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByEmailForTenant)).
		WithArgs(sql.NullString{String: tenantID.String(), Valid: true}, "alice@example.com").
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
			AddRow(targetUserID, "USER000001", "alice@example.com", "hashed", "Alice", now, "active", tenantID, nil, int32(1), nil, nil, nil, nil, nil, nil, nil, nil, nil))

	expectAccountLock(mock, tenantID, targetUserID, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateTenantUserRole)).
		WithArgs(sqlmock.AnyArg(), tenantID, targetUserID, "tenant_admin").
		WillReturnRows(sqlmock.NewRows([]string{"id", "user_id", "role", "created_at", "tenant_id"}).
			AddRow(uuid.Must(uuid.NewV7()), targetUserID, "tenant_admin", now, tenantID))
	expectTenantMemberAuditLogInsert(mock, operatorID, tenantID, "tenant_member_added", targetUserID)
	mock.ExpectCommit()

	resp, err := server.AddTenantMember(newOperatorActorContext(operatorID), &publirasplatformv1.AddTenantMemberRequest{
		TenantId: tenantID.String(),
		Email:    "alice@example.com",
		Role:     "tenant_admin",
	})
	if err != nil {
		t.Fatalf("AddTenantMember by email: %v", err)
	}
	if resp.Member.UserId != targetUserID.String() {
		t.Fatalf("member.user_id = %q, want %s", resp.Member.UserId, targetUserID)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// Every tenant RPC refuses the same tenant_id the same way, and a tenant header
// does not stand in for one the request leaves out.
func TestPlatformTenantRPCsRefuseATenantIDOneWay(t *testing.T) {
	ctx, info := testutil.NewServerContext(context.WithValue(t.Context(), platformActorContextKey{}, platformActor{
		UserID: uuid.Must(uuid.NewV7()),
		Role:   auth.RolePlatformSuperAdmin,
		Email:  "platform@example.com",
	}))
	info.RequestHeader().Set(rpcmiddleware.TenantIDHeaderName, testTenantID)

	for _, rpc := range []struct {
		name string
		call func(ctx context.Context, s *platformServer, tenantID string) error
	}{
		{name: "SuspendTenant", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.SuspendTenant(ctx, &publirasplatformv1.SuspendTenantRequest{TenantId: tenantID})
			return err
		}},
		{name: "ResumeTenant", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.ResumeTenant(ctx, &publirasplatformv1.ResumeTenantRequest{TenantId: tenantID})
			return err
		}},
		{name: "DeleteTenant", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.DeleteTenant(ctx, &publirasplatformv1.DeleteTenantRequest{TenantId: tenantID})
			return err
		}},
		{name: "UpdateTenant", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{TenantId: tenantID})
			return err
		}},
		{name: "ListTenantMembers", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.ListTenantMembers(ctx, &publirasplatformv1.ListTenantMembersRequest{TenantId: tenantID})
			return err
		}},
		{name: "AddTenantMember", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.AddTenantMember(ctx, &publirasplatformv1.AddTenantMemberRequest{TenantId: tenantID})
			return err
		}},
		{name: "UpdateTenantMemberRole", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.UpdateTenantMemberRole(ctx, &publirasplatformv1.UpdateTenantMemberRoleRequest{TenantId: tenantID})
			return err
		}},
		{name: "RemoveTenantMember", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.RemoveTenantMember(ctx, &publirasplatformv1.RemoveTenantMemberRequest{TenantId: tenantID})
			return err
		}},
		{name: "ListTenantAdminInvitations", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.ListTenantAdminInvitations(ctx, &publirasplatformv1.ListTenantAdminInvitationsRequest{TenantId: tenantID})
			return err
		}},
		{name: "CreateTenantAdminInvitation", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.CreateTenantAdminInvitation(ctx, &publirasplatformv1.CreateTenantAdminInvitationRequest{TenantId: tenantID})
			return err
		}},
		{name: "ResendTenantAdminInvitation", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.ResendTenantAdminInvitation(ctx, &publirasplatformv1.ResendTenantAdminInvitationRequest{TenantId: tenantID})
			return err
		}},
		{name: "CancelTenantAdminInvitation", call: func(ctx context.Context, s *platformServer, tenantID string) error {
			_, err := s.CancelTenantAdminInvitation(ctx, &publirasplatformv1.CancelTenantAdminInvitationRequest{TenantId: tenantID})
			return err
		}},
	} {
		for _, tenantID := range []struct {
			name    string
			value   string
			message string
		}{
			{name: "missing", value: "", message: "tenant_id is required"},
			{name: "blank", value: " ", message: "tenant_id is required"},
			{name: "malformed", value: "TENANT000001", message: "tenant_id must be a UUID"},
		} {
			t.Run(rpc.name+"/"+tenantID.name, func(t *testing.T) {
				server, mock := newOperatorHandlerTestServer(t)

				err := rpc.call(ctx, server, tenantID.value)
				testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "tenant_id", "")
				if connectErr, ok := errors.AsType[*connect.Error](err); !ok || connectErr.Message() != tenantID.message {
					t.Fatalf("message = %v, want %q", err, tenantID.message)
				}
				assertOperatorHandlerExpectations(t, mock)
			})
		}
	}
}

func TestAddTenantMemberRefusesNamingTheUserByUserID(t *testing.T) {
	tests := []struct {
		name    string
		req     *publirasplatformv1.AddTenantMemberRequest
		message string
	}{
		{
			name:    "neither user_id nor email",
			req:     &publirasplatformv1.AddTenantMemberRequest{TenantId: testTenantID, Role: "tenant_admin"},
			message: "user_id or email is required",
		},
		{
			name: "both user_id and email",
			req: &publirasplatformv1.AddTenantMemberRequest{
				TenantId: testTenantID,
				UserId:   uuid.Must(uuid.NewV7()).String(),
				Email:    "alice@example.com",
				Role:     "tenant_admin",
			},
			message: "user_id and email cannot both be set",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			_, err := server.AddTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), tt.req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("AddTenantMember code = %v, want invalid_argument", connect.CodeOf(err))
			}
			var connectErr *connect.Error
			if !errors.As(err, &connectErr) || connectErr.Message() != tt.message {
				t.Fatalf("AddTenantMember message = %v, want %q", err, tt.message)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestAddTenantMemberTenantNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(uuid.MustParse(testTenantID)).
		WillReturnError(sql.ErrNoRows)

	_, err := server.AddTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.AddTenantMemberRequest{
		TenantId: testTenantID,
		UserId:   testUserID,
		Role:     "tenant_admin",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("AddTenantMember code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestAddTenantMemberUserNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, uuid.MustParse(testUserID)).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	_, err := server.AddTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.AddTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   testUserID,
		Role:     "tenant_admin",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("AddTenantMember code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestAddTenantMemberAlreadyExists(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))

	expectAccountLock(mock, tenantID, targetUserID, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))
	mock.ExpectRollback()

	_, err := server.AddTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.AddTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
		Role:     "tenant_admin",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("AddTenantMember code = %v, want already_exists", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// An account that is suspended, or whose owner has not confirmed its address
// or set its password, is refused with the reason the Platform Console
// explains it by, and nothing is granted.
func TestAddTenantMemberRefusesAnAccountItWouldNotGrantTo(t *testing.T) {
	tests := []struct {
		name     string
		status   string
		verified bool
		reason   string
	}{
		{name: "never confirmed", status: "inactive", reason: rpcerrors.ReasonAccountUnconfirmed},
		{name: "confirmed with the password chosen at sign-up", status: "active", verified: true, reason: rpcerrors.ReasonAccountUnconfirmed},
		{name: "suspended", status: "suspended", verified: true, reason: rpcerrors.ReasonAccountSuspended},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			targetUserID := uuid.Must(uuid.NewV7())
			var verifiedAt any
			if tt.verified {
				verifiedAt = now
			}

			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
				WithArgs(tenantID).
				WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
					AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))
			mock.ExpectBegin()
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
				WithArgs(tenantID, targetUserID).
				WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", tt.status, tenantID, now))
			mock.ExpectExec(regexp.QuoteMeta("SELECT set_config('lock_timeout', $1, true)")).
				WithArgs(tenantlock.Timeout.String()).
				WillReturnResult(sqlmock.NewResult(0, 0))
			mock.ExpectExec(regexp.QuoteMeta("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))")).
				WithArgs("tenant-admins:" + tenantID.String()).
				WillReturnResult(sqlmock.NewResult(0, 0))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDForUpdate)).
				WithArgs(tenantID, targetUserID).
				WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
					AddRow(targetUserID, "USER000001", "alice@example.com", "hashed", "Alice", now, tt.status, tenantID, verifiedAt, int32(1), nil, nil, nil, nil, nil, nil, nil, nil, nil))
			mock.ExpectRollback()

			_, err := server.AddTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.AddTenantMemberRequest{
				TenantId: tenantID.String(),
				UserId:   targetUserID.String(),
				Role:     "tenant_admin",
			})
			if connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != tt.reason {
				t.Fatalf("AddTenantMember err = %v, want failed_precondition %s", err, tt.reason)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestUpdateTenantMemberRoleSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())
	operatorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))

	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeleteTenantUserRolesByUserID)).
		WithArgs(tenantID, targetUserID).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreateTenantUserRole)).
		WithArgs(sqlmock.AnyArg(), tenantID, targetUserID, "tenant_editor").
		WillReturnRows(sqlmock.NewRows([]string{"id", "user_id", "role", "created_at", "tenant_id"}).
			AddRow(uuid.Must(uuid.NewV7()), targetUserID, "tenant_editor", now, tenantID))
	expectTenantMemberAuditLogInsert(mock, operatorID, tenantID, "tenant_member_role_updated", targetUserID)
	mock.ExpectCommit()

	resp, err := server.UpdateTenantMemberRole(newOperatorActorContext(operatorID), &publirasplatformv1.UpdateTenantMemberRoleRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
		Role:     "tenant_editor",
	})
	if err != nil {
		t.Fatalf("UpdateTenantMemberRole: %v", err)
	}
	if resp.Member.Role != "tenant_editor" {
		t.Fatalf("member.role = %q, want tenant_editor", resp.Member.Role)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdateTenantMemberRoleMemberNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))
	mock.ExpectRollback()

	_, err := server.UpdateTenantMemberRole(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.UpdateTenantMemberRoleRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
		Role:     "tenant_editor",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UpdateTenantMemberRole code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestRemoveTenantMemberSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())
	operatorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeleteTenantUserRolesByUserID)).
		WithArgs(tenantID, targetUserID).
		WillReturnResult(sqlmock.NewResult(1, 1))
	expectTenantMemberAuditLogInsert(mock, operatorID, tenantID, "tenant_member_removed", targetUserID)
	mock.ExpectCommit()

	resp, err := server.RemoveTenantMember(newOperatorActorContext(operatorID), &publirasplatformv1.RemoveTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
	})
	if err != nil {
		t.Fatalf("RemoveTenantMember: %v", err)
	}
	if resp.UserId != targetUserID.String() {
		t.Fatalf("user_id = %q, want %s", resp.UserId, targetUserID)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A change whose entry cannot be written is not committed either.
func TestRemoveTenantMemberRollsBackWhenItsEntryFails(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	targetUserID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(tenantUserRows(targetUserID, "USER000001", "Alice", "alice@example.com", "active", tenantID, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, targetUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeleteTenantUserRolesByUserID)).
		WithArgs(tenantID, targetUserID).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.InsertPlatformAuditLog)).
		WillReturnError(errors.New("connection reset"))
	mock.ExpectRollback()

	_, err := server.RemoveTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.RemoveTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   targetUserID.String(),
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("RemoveTenantMember code = %v, want internal", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestRemoveTenantMemberNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantTestColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example.com", "Test Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))

	mock.ExpectBegin()
	expectAdminLock(mock, tenantID)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByID)).
		WithArgs(tenantID, uuid.MustParse(testUserID)).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	_, err := server.RemoveTenantMember(newOperatorActorContext(uuid.Must(uuid.NewV7())), &publirasplatformv1.RemoveTenantMemberRequest{
		TenantId: tenantID.String(),
		UserId:   testUserID,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("RemoveTenantMember code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// testTenantID and testUserID are IDs no fixture holds.
const (
	testTenantID = "01a0deb5-0000-7000-8000-000000000001"
	testUserID   = "01a0deb5-0000-7000-8000-000000000002"
)

// tenantUserRows is the users row GetUserByID answers for a user of tenantID.
func tenantUserRows(id uuid.UUID, publicID, name, email, status string, tenantID uuid.UUID, createdAt time.Time) *sqlmock.Rows {
	return sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
		AddRow(id, publicID, email, "", name, createdAt, status, tenantID, nil, int32(0), nil, nil, nil, nil, nil, nil, nil, nil, nil)
}

// Each refusal names the request field publiractl names as a flag, and reads
// nothing first.
func TestPlatformTenantRPCsNameTheRefusedField(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name  string
		call  func(*platformServer) error
		field string
	}{
		{name: "get with no public ID", field: "public_id", call: func(s *platformServer) error {
			_, err := s.GetTenant(ctx, &publirasplatformv1.GetTenantRequest{})
			return err
		}},
		{name: "update with a blank name", field: "name", call: func(s *platformServer) error {
			_, err := s.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{TenantId: testTenantID, Name: new(" "), Domain: new("tenant.example.com")})
			return err
		}},
		{name: "update with a blank domain", field: "domain", call: func(s *platformServer) error {
			_, err := s.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{TenantId: testTenantID, Name: new("Tenant"), Domain: new(" ")})
			return err
		}},
		{name: "add a member with an unknown role", field: "role", call: func(s *platformServer) error {
			_, err := s.AddTenantMember(ctx, &publirasplatformv1.AddTenantMemberRequest{TenantId: testTenantID, UserId: testUserID, Role: "owner"})
			return err
		}},
		{name: "add a member by a malformed email", field: "email", call: func(s *platformServer) error {
			_, err := s.AddTenantMember(ctx, &publirasplatformv1.AddTenantMemberRequest{TenantId: testTenantID, Email: "nobody", Role: "tenant_admin"})
			return err
		}},
		{name: "change the role of no user", field: "user_id", call: func(s *platformServer) error {
			_, err := s.UpdateTenantMemberRole(ctx, &publirasplatformv1.UpdateTenantMemberRoleRequest{TenantId: testTenantID, Role: "tenant_admin"})
			return err
		}},
		{name: "remove a user named by a public ID", field: "user_id", call: func(s *platformServer) error {
			_, err := s.RemoveTenantMember(ctx, &publirasplatformv1.RemoveTenantMemberRequest{TenantId: testTenantID, UserId: "USER000001"})
			return err
		}},
		{name: "remove no user", field: "user_id", call: func(s *platformServer) error {
			_, err := s.RemoveTenantMember(ctx, &publirasplatformv1.RemoveTenantMemberRequest{TenantId: testTenantID})
			return err
		}},
		{name: "invite a malformed email", field: "email", call: func(s *platformServer) error {
			_, err := s.CreateTenantAdminInvitation(ctx, &publirasplatformv1.CreateTenantAdminInvitationRequest{TenantId: testTenantID, Email: "nobody"})
			return err
		}},
		{name: "resend no invitation", field: "invitation_id", call: func(s *platformServer) error {
			_, err := s.ResendTenantAdminInvitation(ctx, &publirasplatformv1.ResendTenantAdminInvitationRequest{TenantId: testTenantID})
			return err
		}},
		{name: "cancel an invitation named by a malformed ID", field: "invitation_id", call: func(s *platformServer) error {
			_, err := s.CancelTenantAdminInvitation(ctx, &publirasplatformv1.CancelTenantAdminInvitationRequest{TenantId: testTenantID, InvitationId: "invitation"})
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			err := tc.call(server)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("code = %v, want invalid_argument (err = %v)", connect.CodeOf(err), err)
			}
			assertFieldViolation(t, err, tc.field)
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}
