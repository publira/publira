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
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
)

func addOperatorRow(
	rows *sqlmock.Rows,
	id uuid.UUID,
	publicID string,
	createdAt time.Time,
) *sqlmock.Rows {
	return rows.AddRow(
		id,
		publicID,
		publicID+"@example.com",
		publicID,
		rolePlatformOperator,
		"active",
		createdAt,
	)
}

func TestListOperatorsFirstPageReportsNextToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	actorID := uuid.Must(uuid.NewV7())
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}
	token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsDesc)).
		WithArgs(uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addOperatorRow(
			addOperatorRow(
				addOperatorRow(sqlmock.NewRows(operatorTestColumns()), ids[0], "PLATUSER001", now),
				ids[1], "PLATUSER002", now.Add(-time.Minute),
			),
			ids[2], "PLATUSER003", now.Add(-2*time.Minute),
		))

	resp, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{Limit: 2})
	if err != nil {
		t.Fatalf("ListOperators: %v", err)
	}
	if len(resp.Operators) != 2 {
		t.Fatalf("operator count = %d, want the over-fetched row dropped", len(resp.Operators))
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
	assertOperatorHandlerExpectations(t, mock)
}

func TestListOperatorsFollowsNextToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	actorID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	resultID := uuid.Must(uuid.NewV7())
	resultAt := now.Add(-2 * time.Minute)
	token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsDesc)).
		WithArgs(boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addOperatorRow(
			sqlmock.NewRows(operatorTestColumns()), resultID, "PLATUSER003", resultAt,
		))

	resp, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{
		Limit: 2,
		Token: pagination.EncodeTimeUUID(pagination.Forward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListOperators: %v", err)
	}
	if len(resp.Operators) != 1 || resp.Operators[0].PublicId != "PLATUSER003" {
		t.Fatalf("operators = %+v, want PLATUSER003", resp.Operators)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the previous page")
	}
	cursor, err := pagination.Decode(resp.PreviousToken)
	if err != nil {
		t.Fatalf("decode previous_token: %v", err)
	}
	wantKeys := []string{resultAt.Format(time.RFC3339Nano), resultID.String()}
	if cursor.Direction != pagination.Backward || !slices.Equal(cursor.Keys, wantKeys) {
		t.Fatalf("previous_token = %+v, want backward keys %v", cursor, wantKeys)
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListOperatorsFollowsPreviousTokenBackwards(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	actorID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsAsc)).
		WithArgs(boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addOperatorRow(
			addOperatorRow(sqlmock.NewRows(operatorTestColumns()), uuid.Must(uuid.NewV7()), "PLATUSER002", now.Add(-2*time.Minute)),
			uuid.Must(uuid.NewV7()), "PLATUSER001", now.Add(-time.Minute),
		))

	resp, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{
		Limit: 2,
		Token: pagination.EncodeTimeUUID(pagination.Backward, boundaryAt, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListOperators: %v", err)
	}
	publicIDs := []string{resp.Operators[0].PublicId, resp.Operators[1].PublicId}
	if !slices.Equal(publicIDs, []string{"PLATUSER001", "PLATUSER002"}) {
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

func TestListOperatorsEmptyPageReturnsOneRecoveryToken(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		query     string
	}{
		{name: "forward", direction: pagination.Forward, query: dbmodels.ListPlatformOperatorsDesc},
		{name: "backward", direction: pagination.Backward, query: dbmodels.ListPlatformOperatorsAsc},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now().UTC().Truncate(time.Microsecond)
			actorID := uuid.Must(uuid.NewV7())
			boundaryID := uuid.Must(uuid.NewV7())
			token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
			mock.ExpectQuery(regexp.QuoteMeta(test.query)).
				WithArgs(boundaryID, false, now, int32(21)).
				WillReturnRows(sqlmock.NewRows(operatorTestColumns()))

			resp, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{
				Token: pagination.EncodeTimeUUID(test.direction, now, boundaryID),
			})
			if err != nil {
				t.Fatalf("ListOperators: %v", err)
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

func TestListOperatorsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	actorID := uuid.Must(uuid.NewV7())
	boundaryID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsDesc)).
		WithArgs(boundaryID, true, now, int32(21)).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()))

	resp, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{
		Token: pagination.EncodeTimeUUIDRecovery(pagination.Forward, now, boundaryID),
	})
	if err != nil {
		t.Fatalf("ListOperators: %v", err)
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty after one recovery", resp.PreviousToken, resp.NextToken)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListOperatorsRejectsInvalidToken(t *testing.T) {
	tests := []string{
		"not-base64",
		pagination.Encode(pagination.Forward, "not-a-time", uuid.Must(uuid.NewV7()).String()),
		pagination.Encode(pagination.Forward, time.Now().Format(time.RFC3339Nano), uuid.Must(uuid.NewV7()).String(), "not-inclusive"),
	}

	for _, pageToken := range tests {
		server, mock := newOperatorHandlerTestServer(t)
		now := time.Now().UTC().Truncate(time.Microsecond)
		token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
		_, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{Token: pageToken})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ListOperators code = %v, want invalid_argument", connect.CodeOf(err))
		}
		if err.Error() != "invalid_argument: token is invalid" {
			t.Fatalf("error = %q, want token internals hidden", err)
		}
		assertOperatorHandlerExpectations(t, mock)
	}
}

func TestListOperatorsHidesDatabaseError(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsDesc)).
		WithArgs(uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnError(errors.New("relation platform_users does not exist"))

	_, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ListOperators code = %v, want internal", connect.CodeOf(err))
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestListOperatorsPreservesContextCanceled(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformOperatorsDesc)).
		WithArgs(uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnError(context.Canceled)

	_, err := server.ListOperators(bearerHandlerContext(t, token), &publirasplatformv1.ListOperatorsRequest{})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ListOperators error = %v, want context.Canceled", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestGetOperator(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	actorID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, actorID, auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByPublicID)).
		WithArgs("PLATUSER002").
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER002", "operator2@example.com", "Operator Two", rolePlatformOperator, "active", now))

	resp, err := server.GetOperator(bearerHandlerContext(t, token), &publirasplatformv1.GetOperatorRequest{PublicId: "PLATUSER002"})
	if err != nil {
		t.Fatalf("GetOperator: %v", err)
	}
	if resp.Operator == nil || resp.Operator.PublicId != "PLATUSER002" {
		t.Fatalf("operator = %v, want public_id=PLATUSER002", resp.Operator)
	}
	if resp.Operator.Email != "operator2@example.com" {
		t.Fatalf("email = %q, want operator2@example.com", resp.Operator.Email)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestGetOperatorNotFound(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByPublicID)).
		WithArgs("MISSINGUSER1").
		WillReturnError(sql.ErrNoRows)

	_, err := server.GetOperator(bearerHandlerContext(t, token), &publirasplatformv1.GetOperatorRequest{PublicId: "MISSINGUSER1"})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetOperator code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestGetOperatorRequiresPublicID(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformOperator, now)

	_, err := server.GetOperator(bearerHandlerContext(t, token), &publirasplatformv1.GetOperatorRequest{PublicId: "   "})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("GetOperator code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCreateOperatorSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	newOperatorID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("new-operator@example.com").
		WillReturnError(sql.ErrNoRows)
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUser)).
		WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), "new-operator@example.com", sqlmock.AnyArg(), "New Operator").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(newOperatorID, "PLATNEW001", "new-operator@example.com", "hash", "New Operator", "active", now, int32(1)))
	expectPublicIDAttemptReleased(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUserRole)).
		WithArgs(sqlmock.AnyArg(), newOperatorID, "platform_operator").
		WillReturnRows(sqlmock.NewRows([]string{"id", "role", "created_at", "platform_user_id"}).
			AddRow(uuid.Must(uuid.NewV7()), "platform_operator", now, newOperatorID))
	// The new account's password is one nobody is told, so the same transaction
	// asks the worker for the link that sets the first one.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
		WithArgs(sqlmock.AnyArg(), nil, outbox.EventTypePlatformPasswordResetRequest, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(newOutboxEventRow(outbox.EventTypePlatformPasswordResetRequest))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(newOperatorID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(newOperatorID, "PLATNEW001", "new-operator@example.com", "New Operator", "platform_operator", "active", now))
	expectOperatorAuditLogInsert(mock, "operator_created", "operator", newOperatorID.String())
	mock.ExpectCommit()

	resp, err := server.CreateOperator(bearerHandlerContext(t, token), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new-operator@example.com",
		Role:  "platform_operator",
	})
	if err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	if resp.Operator == nil || resp.Operator.PublicId != "PLATNEW001" || resp.Operator.Id != newOperatorID.String() {
		t.Fatalf("operator = %v, want id=%s public_id=PLATNEW001", resp.Operator, newOperatorID)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCreateOperatorRequiresSuperAdmin(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	operatorID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, operatorID, auth.RolePlatformOperator, now)

	_, err := server.CreateOperator(bearerHandlerContext(t, token), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new-operator@example.com",
		Role:  "platform_operator",
	})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("CreateOperator code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestCreateOperatorRejectsInvalidInput holds the checks that run before the
// transaction: platform_user_roles takes whatever role reaches the insert, so a
// value outside the operator roles has to be refused before Begin.
func TestCreateOperatorRejectsInvalidInput(t *testing.T) {
	tests := []struct {
		name    string
		req     *publirasplatformv1.CreateOperatorRequest
		message string
	}{
		{
			name:    "tenant role",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "new-operator@example.com", Role: "tenant_admin"},
			message: "invalid role",
		},
		{
			name:    "empty role",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "new-operator@example.com", Role: ""},
			message: "invalid role",
		},
		{
			name:    "role in another letter case",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "new-operator@example.com", Role: "Platform_Operator"},
			message: "invalid role",
		},
		{
			name:    "empty name",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "", Email: "new-operator@example.com", Role: "platform_operator"},
			message: "name is required",
		},
		{
			name:    "blank name",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "   ", Email: "new-operator@example.com", Role: "platform_operator"},
			message: "name is required",
		},
		{
			name:    "empty email",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "", Role: "platform_operator"},
			message: "email is required",
		},
		{
			name:    "unparsable email",
			req:     &publirasplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "not-an-address", Role: "platform_operator"},
			message: "invalid email address",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformSuperAdmin, time.Now())

			_, err := server.CreateOperator(bearerHandlerContext(t, token), tt.req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("CreateOperator code = %v, want invalid_argument", connect.CodeOf(err))
			}
			var connectErr *connect.Error
			if !errors.As(err, &connectErr) || connectErr.Message() != tt.message {
				t.Fatalf("CreateOperator message = %v, want %q", err, tt.message)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestUpdateOperatorRoleSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER002", "operator2@example.com", "Operator Two", "platform_operator", "active", now))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeletePlatformUserRolesByPlatformUserID)).
		WithArgs(targetID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUserRole)).
		WithArgs(sqlmock.AnyArg(), targetID, "platform_auditor").
		WillReturnRows(sqlmock.NewRows([]string{"id", "role", "created_at", "platform_user_id"}).
			AddRow(uuid.Must(uuid.NewV7()), "platform_auditor", now, targetID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER002", "operator2@example.com", "Operator Two", "platform_auditor", "active", now))
	expectOperatorAuditLogInsert(mock, "operator_updated", "operator", targetID.String())
	mock.ExpectCommit()

	resp, err := server.UpdateOperatorRole(bearerHandlerContext(t, token), &publirasplatformv1.UpdateOperatorRoleRequest{
		OperatorId: targetID.String(),
		Role:       "platform_auditor",
	})
	if err != nil {
		t.Fatalf("UpdateOperatorRole: %v", err)
	}
	if resp.Operator == nil || resp.Operator.Role != "platform_auditor" {
		t.Fatalf("operator.role = %v, want platform_auditor", resp.Operator)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdateOperatorRoleRejectsRoleOutsideOperatorRoles(t *testing.T) {
	tests := []struct {
		name string
		role string
	}{
		{name: "tenant role", role: "tenant_admin"},
		{name: "empty role", role: ""},
		{name: "role in another letter case", role: "Platform_Operator"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformSuperAdmin, time.Now())

			_, err := server.UpdateOperatorRole(bearerHandlerContext(t, token), &publirasplatformv1.UpdateOperatorRoleRequest{
				OperatorId: uuid.Must(uuid.NewV7()).String(),
				Role:       tt.role,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdateOperatorRole code = %v, want invalid_argument", connect.CodeOf(err))
			}
			var connectErr *connect.Error
			if !errors.As(err, &connectErr) || connectErr.Message() != "invalid role" {
				t.Fatalf("UpdateOperatorRole message = %v, want %q", err, "invalid role")
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestSuspendOperatorSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER003", "operator3@example.com", "Operator Three", "platform_operator", "active", now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformUserStatusByID)).
		WithArgs(targetID, "suspended").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(targetID, "PLATUSER003", "operator3@example.com", "hash", "Operator Three", "suspended", now, int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.BumpPlatformUserCredentialsVersion)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(targetID, "PLATUSER003", "operator3@example.com", "hash", "Operator Three", "suspended", now, int32(2)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER003", "operator3@example.com", "Operator Three", "platform_operator", "suspended", now))
	expectOperatorAuditLogInsert(mock, "operator_suspended", "operator", targetID.String())
	mock.ExpectCommit()

	resp, err := server.SuspendOperator(bearerHandlerContext(t, token), &publirasplatformv1.SuspendOperatorRequest{OperatorId: targetID.String()})
	if err != nil {
		t.Fatalf("SuspendOperator: %v", err)
	}
	if resp.Operator == nil || resp.Operator.Status != "suspended" {
		t.Fatalf("operator.status = %v, want suspended", resp.Operator)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUnsuspendOperatorRejectsInvalidState(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER004", "operator4@example.com", "Operator Four", "platform_operator", "active", now))
	mock.ExpectRollback()

	_, err := server.UnsuspendOperator(bearerHandlerContext(t, token), &publirasplatformv1.UnsuspendOperatorRequest{OperatorId: targetID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UnsuspendOperator code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestDeactivateOperatorSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER005", "operator5@example.com", "Operator Five", "platform_operator", "active", now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformUserStatusByID)).
		WithArgs(targetID, "inactive").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(targetID, "PLATUSER005", "operator5@example.com", "hash", "Operator Five", "inactive", now, int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.BumpPlatformUserCredentialsVersion)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(targetID, "PLATUSER005", "operator5@example.com", "hash", "Operator Five", "inactive", now, int32(2)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER005", "operator5@example.com", "Operator Five", "platform_operator", "inactive", now))
	expectOperatorAuditLogInsert(mock, "operator_deactivated", "operator", targetID.String())
	mock.ExpectCommit()

	resp, err := server.DeactivateOperator(bearerHandlerContext(t, token), &publirasplatformv1.DeactivateOperatorRequest{OperatorId: targetID.String()})
	if err != nil {
		t.Fatalf("DeactivateOperator: %v", err)
	}
	if resp.Operator == nil || resp.Operator.Status != "inactive" {
		t.Fatalf("operator.status = %v, want inactive", resp.Operator)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestDeactivateOperatorRequiresSuperAdmin(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	operatorID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, operatorID, auth.RolePlatformOperator, now)

	_, err := server.DeactivateOperator(bearerHandlerContext(t, token), &publirasplatformv1.DeactivateOperatorRequest{OperatorId: uuid.Must(uuid.NewV7()).String()})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeactivateOperator code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestDeactivateOperatorSelfDeactivationForbidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(adminID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(adminID, "PLATUSER001", "platform@example.com", "Platform User", "platform_super_admin", "active", now))
	mock.ExpectRollback()

	_, err := server.DeactivateOperator(bearerHandlerContext(t, token), &publirasplatformv1.DeactivateOperatorRequest{OperatorId: adminID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("DeactivateOperator code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestDeactivateOperatorAlreadyInactiveRejected(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	targetID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	mock.ExpectBegin()
	expectOperatorLock(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
		WithArgs(targetID).
		WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
			AddRow(targetID, "PLATUSER006", "operator6@example.com", "Operator Six", "platform_operator", "inactive", now))
	mock.ExpectRollback()

	_, err := server.DeactivateOperator(bearerHandlerContext(t, token), &publirasplatformv1.DeactivateOperatorRequest{OperatorId: targetID.String()})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("DeactivateOperator code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// TestOperatorChangesRefuseToTakeTheLastActiveSuperAdminAway covers each
// change that would leave the platform without an active super admin: the
// count runs under the operator lock, after the target is read, and a refusal
// writes nothing.
func TestOperatorChangesRefuseToTakeTheLastActiveSuperAdminAway(t *testing.T) {
	tests := []struct {
		name string
		call func(ctx context.Context, server *platformServer, targetID uuid.UUID) error
	}{
		{
			name: "UpdateOperatorRole",
			call: func(ctx context.Context, server *platformServer, targetID uuid.UUID) error {
				_, err := server.UpdateOperatorRole(ctx, &publirasplatformv1.UpdateOperatorRoleRequest{
					OperatorId: targetID.String(),
					Role:       auth.RolePlatformOperator,
				})
				return err
			},
		},
		{
			name: "SuspendOperator",
			call: func(ctx context.Context, server *platformServer, targetID uuid.UUID) error {
				_, err := server.SuspendOperator(ctx, &publirasplatformv1.SuspendOperatorRequest{OperatorId: targetID.String()})
				return err
			},
		},
		{
			name: "DeactivateOperator",
			call: func(ctx context.Context, server *platformServer, targetID uuid.UUID) error {
				_, err := server.DeactivateOperator(ctx, &publirasplatformv1.DeactivateOperatorRequest{OperatorId: targetID.String()})
				return err
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now()
			targetID := uuid.Must(uuid.NewV7())
			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformSuperAdmin, now)

			mock.ExpectBegin()
			expectOperatorLock(mock)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformOperatorByID)).
				WithArgs(targetID).
				WillReturnRows(sqlmock.NewRows(operatorTestColumns()).
					AddRow(targetID, "PLATUSER007", "admin7@example.com", "Admin Seven", auth.RolePlatformSuperAdmin, "active", now))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountOtherActivePlatformSuperAdmins)).
				WithArgs(targetID).
				WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
			mock.ExpectRollback()

			err := tt.call(bearerHandlerContext(t, token), server, targetID)
			if connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("%s code = %v, want failed_precondition (err=%v)", tt.name, connect.CodeOf(err), err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestSuspendOperatorRejectsMalformedOperatorID(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	adminID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, adminID, auth.RolePlatformSuperAdmin, now)

	_, err := server.SuspendOperator(bearerHandlerContext(t, token), &publirasplatformv1.SuspendOperatorRequest{OperatorId: "PLATUSER003"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SuspendOperator code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// expectOperatorLock expects the operator lock every change to an existing
// operator's role or status takes before it reads the operator.
func expectOperatorLock(mock sqlmock.Sqlmock) {
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.LockPlatformOperators)).
		WillReturnResult(sqlmock.NewResult(0, 1))
}
