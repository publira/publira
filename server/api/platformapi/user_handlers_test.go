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

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
)

// The columns GetUserByPublicIDAcrossTenants returns.
func endUserGetByPublicIDColumns() []string {
	return []string{"id", "public_id", "name", "email", "status", "tenant_id", "created_at"}
}

// The columns ListEndUsers returns; the tenant a user belongs to comes along
// through a JOIN.
func listEndUsersResultColumns() []string {
	return []string{"id", "public_id", "name", "email", "status", "created_at", "tenant_id", "tenant_public_id", "tenant_name"}
}

func getTenantByUserIDColumns() []string {
	return []string{"id", "public_id", "name", "created_at"}
}

// The users columns GetUserByID, SuspendUserByID and UnsuspendUserByID
// return.
func updateUserStatusResultColumns() []string {
	return []string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at"}
}

func TestListEndUsers(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	tenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEndUsersDescAcrossTenants)).
		WillReturnRows(sqlmock.NewRows(listEndUsersResultColumns()).
			AddRow(endUserID, "EUSER00001", "End User", "enduser@example.com", "active", now, tenantID, "TENANT000001", "Readers"))

	resp, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{})
	if err != nil {
		t.Fatalf("ListEndUsers: %v", err)
	}
	if len(resp.Users) != 1 {
		t.Fatalf("len(users) = %d, want 1", len(resp.Users))
	}
	if resp.Users[0].PublicId != "EUSER00001" {
		t.Fatalf("public_id = %v, want EUSER00001", resp.Users[0].PublicId)
	}
	if got := resp.Users[0].TenantIds; len(got) != 1 || got[0] != "TENANT000001" { //nolint:staticcheck // the previous release's console reads only this field
		t.Fatalf("tenant_ids = %v, want [TENANT000001]", got)
	}
	if resp.Users[0].TenantId != tenantID.String() || resp.Users[0].TenantPublicId != "TENANT000001" {
		t.Fatalf("tenant = %q / %q, want %s / TENANT000001", resp.Users[0].TenantId, resp.Users[0].TenantPublicId, tenantID)
	}
	if resp.Users[0].TenantName != "Readers" {
		t.Fatalf("tenant_name = %q, want Readers", resp.Users[0].TenantName)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEndUsersDescAcrossTenants)).
		WillReturnError(errors.New(`pq: relation "users" does not exist`))

	_, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListEndUsers code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersUnauthenticated(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.ListEndUsers(context.Background(), &publirasplatformv1.ListEndUsersRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListEndUsers code = %v, want unauthenticated", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestGetEndUser asserts that a reader is reported as an account the
// moderation RPCs act on.
func TestGetEndUser(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicIDAcrossTenants)).
		WithArgs("EUSER00001").
		WillReturnRows(sqlmock.NewRows(endUserGetByPublicIDColumns()).
			AddRow(endUserID, "EUSER00001", "End User", "enduser@example.com", "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByUserIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(getTenantByUserIDColumns()).
			AddRow(endUserTenantID, "TENANT0001", "Example Tenant", now))

	// The user holds no tenant role.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	resp, err := server.GetEndUser(bearerHandlerContext(t, token), &publirasplatformv1.GetEndUserRequest{PublicId: "EUSER00001"})
	if err != nil {
		t.Fatalf("GetEndUser: %v", err)
	}
	if resp.User.PublicId != "EUSER00001" {
		t.Fatalf("public_id = %v, want EUSER00001", resp.User.PublicId)
	}
	if resp.User.TenantMember {
		t.Fatal("tenant_member = true, want false for a reader")
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestGetEndUserTenantMember asserts that an account holding a tenant role is
// reported as one the moderation RPCs refuse.
func TestGetEndUserTenantMember(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicIDAcrossTenants)).
		WithArgs("EUSER00002").
		WillReturnRows(sqlmock.NewRows(endUserGetByPublicIDColumns()).
			AddRow(endUserID, "EUSER00002", "Tenant Admin", "admin@example.com", "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByUserIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(getTenantByUserIDColumns()).
			AddRow(endUserTenantID, "TENANT0001", "Example Tenant", now))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))

	resp, err := server.GetEndUser(bearerHandlerContext(t, token), &publirasplatformv1.GetEndUserRequest{PublicId: "EUSER00002"})
	if err != nil {
		t.Fatalf("GetEndUser: %v", err)
	}
	if !resp.User.TenantMember {
		t.Fatal("tenant_member = false, want true for a tenant member")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestGetEndUserNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicIDAcrossTenants)).
		WithArgs("NOTEXIST01").
		WillReturnError(sql.ErrNoRows)

	_, err := server.GetEndUser(bearerHandlerContext(t, token), &publirasplatformv1.GetEndUserRequest{PublicId: "NOTEXIST01"})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEndUser code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestSuspendEndUser asserts that suspending an end user also invalidates
// their sessions.
func TestSuspendEndUser(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	// ensureManageableEndUser: read the user.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	// ensureManageableEndUser: check tenant membership, of which there is none.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	// Update the status to suspended.
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.SuspendUserByID)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "suspended", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	// Invalidate the sessions.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.BumpUserCredentialsVersion)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "suspended", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(2), nil, nil, nil, nil, nil, nil))

	// The entry commits with the suspension.
	expectOperatorAuditLogInsert(mock, "user_suspended", "user", endUserID.String())
	mock.ExpectCommit()

	// Read the tenant, of which there is none.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByUserIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(getTenantByUserIDColumns()))

	resp, err := server.SuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.SuspendEndUserRequest{UserId: endUserID.String()})
	if err != nil {
		t.Fatalf("SuspendEndUser: %v", err)
	}
	if resp.User.Status != "suspended" {
		t.Fatalf("status = %v, want suspended", resp.User.Status)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// expectManageableEndUser expects the reads of ensureManageableEndUser for
// an end user in status who holds no tenant role.
func expectManageableEndUser(mock sqlmock.Sqlmock, endUserID, tenantID uuid.UUID, status string, now time.Time) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, status, uuid.NullUUID{UUID: tenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))
}

// TestSuspendEndUserAlreadySuspended asserts that suspending a suspended
// account is refused before anything is written or recorded.
func TestSuspendEndUserAlreadySuspended(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	expectManageableEndUser(mock, endUserID, endUserTenantID, "suspended", now)

	_, err := server.SuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.SuspendEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SuspendEndUser code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestSuspendEndUserSuspendedMeanwhile asserts that a suspension committed
// between the read and the write is refused without bumping the credentials
// version or recording an entry.
func TestSuspendEndUserSuspendedMeanwhile(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	expectManageableEndUser(mock, endUserID, endUserTenantID, "active", now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.SuspendUserByID)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()))
	mock.ExpectRollback()

	_, err := server.SuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.SuspendEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SuspendEndUser code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestSuspendEndUserWithPlatformRole asserts that suspending a tenant member
// is refused.
func TestSuspendEndUserWithPlatformRole(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "PLATUSER002", "enduser@example.com", "hash", "End User", now, "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	// Refused because the user holds a tenant role.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))

	_, err := server.SuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.SuspendEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("SuspendEndUser code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUnsuspendEndUser(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "suspended", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UnsuspendUserByID)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))
	expectOperatorAuditLogInsert(mock, "user_unsuspended", "user", endUserID.String())
	mock.ExpectCommit()

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByUserIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(getTenantByUserIDColumns()))

	resp, err := server.UnsuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.UnsuspendEndUserRequest{UserId: endUserID.String()})
	if err != nil {
		t.Fatalf("UnsuspendEndUser: %v", err)
	}
	if resp.User.Status != "active" {
		t.Fatalf("status = %v, want active", resp.User.Status)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestUnsuspendEndUserNotSuspended asserts that unsuspending an account that
// is not suspended is refused before anything is written or recorded.
func TestUnsuspendEndUserNotSuspended(t *testing.T) {
	for _, status := range []string{"active", "inactive"} {
		t.Run(status, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now()
			endUserID := uuid.Must(uuid.NewV7())
			endUserTenantID := uuid.Must(uuid.NewV7())

			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
			expectManageableEndUser(mock, endUserID, endUserTenantID, status, now)

			_, err := server.UnsuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.UnsuspendEndUserRequest{UserId: endUserID.String()})
			if connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("UnsuspendEndUser code = %v, want failed_precondition", connect.CodeOf(err))
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// TestUnsuspendEndUserUnsuspendedMeanwhile asserts that an unsuspension
// committed between the read and the write is refused without recording an
// entry.
func TestUnsuspendEndUserUnsuspendedMeanwhile(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	expectManageableEndUser(mock, endUserID, endUserTenantID, "suspended", now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UnsuspendUserByID)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()))
	mock.ExpectRollback()

	_, err := server.UnsuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.UnsuspendEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UnsuspendEndUser code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestUnsuspendEndUserWithTenantMembership asserts that lifting the
// suspension of a user who is a tenant member is refused.
func TestUnsuspendEndUserWithTenantMembership(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "TENANTUSER01", "tenantuser@example.com", "hash", "Tenant User", now, "suspended", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_editor"))

	_, err := server.UnsuspendEndUser(bearerHandlerContext(t, token), &publirasplatformv1.UnsuspendEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UnsuspendEndUser code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestDeleteEndUser(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "EUSER00001", "enduser@example.com", "hash", "End User", now, "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}))

	mock.ExpectBegin()
	// The account has no links or subscriptions to settle before it goes.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListUserIdentitiesForUser)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"id"}))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.LockSubscriptionsOfUser)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListBilledStripeSubscriptionIDsForUser)).
		WithArgs(endUserTenantID, uuid.NullUUID{UUID: endUserID, Valid: true}).
		WillReturnRows(sqlmock.NewRows([]string{"stripe_subscription_id"}))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeleteUserByID)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnResult(sqlmock.NewResult(1, 1))
	expectOperatorAuditLogInsert(mock, "user_deleted", "user", endUserID.String())
	mock.ExpectCommit()

	resp, err := server.DeleteEndUser(bearerHandlerContext(t, token), &publirasplatformv1.DeleteEndUserRequest{UserId: endUserID.String()})
	if err != nil {
		t.Fatalf("DeleteEndUser: %v", err)
	}
	if resp.PublicId != "EUSER00001" {
		t.Fatalf("public_id = %v, want EUSER00001", resp.PublicId)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestDeleteEndUserWithPlatformRole asserts that deleting a user who is a
// tenant member is refused.
func TestDeleteEndUserWithPlatformRole(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	endUserID := uuid.Must(uuid.NewV7())
	endUserTenantID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByIDAcrossTenants)).
		WithArgs(endUserID).
		WillReturnRows(sqlmock.NewRows(updateUserStatusResultColumns()).
			AddRow(endUserID, "PLATUSER002", "platform2@example.com", "hash", "Platform User 2", now, "active", uuid.NullUUID{UUID: endUserTenantID, Valid: true}, nil, int32(1), nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(endUserTenantID, endUserID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_admin"))

	_, err := server.DeleteEndUser(bearerHandlerContext(t, token), &publirasplatformv1.DeleteEndUserRequest{UserId: endUserID.String()})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteEndUser code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func addEndUserRow(rows *sqlmock.Rows, id uuid.UUID, publicID, name string, createdAt time.Time) *sqlmock.Rows {
	return rows.AddRow(id, publicID, name, publicID+"@example.com", userStatusActive, createdAt, nil, "TENANT000001", "Readers")
}

func endUserNames(users []*publirasplatformv1.EndUser) []string {
	names := make([]string, 0, len(users))
	for _, user := range users {
		names = append(names, user.Name)
	}
	return names
}

func TestListEndUsersFirstPageReportsNextToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	userID := uuid.Must(uuid.NewV7())
	newerID := uuid.Must(uuid.NewV7())
	olderID := uuid.Must(uuid.NewV7())
	extraID := uuid.Must(uuid.NewV7())
	olderAt := now.Add(-2 * time.Minute)
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	// The handler over-fetches by one row; that extra row is what says another
	// page exists, and it must not reach the response.
	rows := addEndUserRow(
		addEndUserRow(
			addEndUserRow(sqlmock.NewRows(listEndUsersResultColumns()), newerID, "EUSER00001", "Newer", now.Add(-time.Minute)),
			olderID, "EUSER00002", "Older", olderAt),
		extraID, "EUSER00003", "Extra", now.Add(-3*time.Minute))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEndUsersDescAcrossTenants)).
		WithArgs(sql.NullTime{}, sql.NullTime{}, sql.NullString{}, sqlmock.AnyArg(), sql.NullString{}, uuid.NullUUID{}, sql.NullString{}, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(rows)

	resp, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{Limit: 2})
	if err != nil {
		t.Fatalf("ListEndUsers: %v", err)
	}
	if got := endUserNames(resp.Users); !slices.Equal(got, []string{"Newer", "Older"}) {
		t.Fatalf("users = %v, want the first page only", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	next, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	wantNext := []string{olderAt.Format(time.RFC3339Nano), olderID.String()}
	if next.Direction != pagination.Forward || !slices.Equal(next.Keys, wantNext) {
		t.Fatalf("next_token = %+v, want forward keys %v", next, wantNext)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersFollowsPreviousTokenBackwards(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	userID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	newerID := uuid.Must(uuid.NewV7())
	olderID := uuid.Must(uuid.NewV7())
	olderAt := now.Add(-2 * time.Minute)
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	rows := addEndUserRow(
		addEndUserRow(sqlmock.NewRows(listEndUsersResultColumns()), olderID, "EUSER00002", "Older", olderAt),
		newerID, "EUSER00001", "Newer", now.Add(-time.Minute))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEndUsersAscAcrossTenants)).
		WithArgs(sql.NullTime{}, sql.NullTime{}, sql.NullString{}, sqlmock.AnyArg(), sql.NullString{}, uuid.NullUUID{}, sql.NullString{}, uuid.NullUUID{UUID: boundaryID, Valid: true}, false, sqlmock.AnyArg(), int32(3)).
		WillReturnRows(rows)

	resp, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{
		Limit: 2,
		Token: pagination.EncodeTimeUUID(pagination.Backward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListEndUsers: %v", err)
	}
	if got := endUserNames(resp.Users); !slices.Equal(got, []string{"Newer", "Older"}) {
		t.Fatalf("users = %v, want the backward page restored to descending order", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	next, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	wantNext := []string{olderAt.Format(time.RFC3339Nano), olderID.String()}
	if next.Direction != pagination.Forward || !slices.Equal(next.Keys, wantNext) {
		t.Fatalf("next_token = %+v, want forward keys %v", next, wantNext)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersEmptyPageKeepsAWayBack(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	userID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListEndUsersDescAcrossTenants)).
		WithArgs(sql.NullTime{}, sql.NullTime{}, sql.NullString{}, sqlmock.AnyArg(), sql.NullString{}, uuid.NullUUID{}, sql.NullString{}, uuid.NullUUID{UUID: boundaryID, Valid: true}, false, sqlmock.AnyArg(), int32(defaultListLimit+1)).
		WillReturnRows(sqlmock.NewRows(listEndUsersResultColumns()))

	resp, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{
		Token: pagination.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListEndUsers: %v", err)
	}
	if len(resp.Users) != 0 {
		t.Fatalf("users count = %d, want 0", len(resp.Users))
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on an emptied page", resp.NextToken)
	}
	previous, err := pagination.Decode(resp.PreviousToken)
	if err != nil {
		t.Fatalf("decode previous_token: %v", err)
	}
	wantKeys := []string{boundaryAt.Format(time.RFC3339Nano), boundaryID.String(), "inclusive"}
	if previous.Direction != pagination.Backward || !slices.Equal(previous.Keys, wantKeys) {
		t.Fatalf("previous_token = %+v, want backward recovery keys %v", previous, wantKeys)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersRejectsBrokenToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	userID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	_, err := server.ListEndUsers(bearerHandlerContext(t, token), &publirasplatformv1.ListEndUsersRequest{
		Token: "not-a-token",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListEndUsers code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListEndUsersRejectsAnotherFiltersToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	suspended := pagination.NewListKey("created_at_desc").Value("status", "suspended")

	tests := map[string]struct {
		token string
		req   *publirasplatformv1.ListEndUsersRequest
	}{
		"another status": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "active"},
		},
		"another tenant": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "suspended", TenantId: uuid.Must(uuid.NewV7()).String()},
		},
		"another tenant by public ID": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "suspended", TenantPublicId: "TENANT001"}, //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		},
		"a user ID set": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "suspended", UserIds: []string{uuid.Must(uuid.NewV7()).String()}},
		},
		"a created_after bound": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "suspended", CreatedAfter: "2026-01-01T00:00:00Z"},
		},
		"no filter": {
			token: suspended.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{},
		},
		"a recovery token": {
			token: suspended.EncodeTimeUUIDRecovery(pagination.Backward, boundaryAt, boundaryID),
			req:   &publirasplatformv1.ListEndUsersRequest{Status: "active"},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, boundaryAt)
			tt.req.Token = tt.token
			_, err := server.ListEndUsers(bearerHandlerContext(t, token), tt.req)
			if err == nil || err.Error() != "invalid_argument: token was issued for another filter" {
				t.Fatalf("ListEndUsers error = %v, want invalid_argument for another filter", err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}
