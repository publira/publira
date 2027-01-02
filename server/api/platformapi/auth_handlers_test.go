package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func platformPasswordResetTokenColumns() []string {
	return []string{"id", "platform_user_id", "token_hash", "expires_at", "completed_at", "created_at"}
}

func outboxEventColumns() []string {
	return []string{"id", "tenant_id", "event_type", "payload", "idempotency_key", "status", "attempts", "available_at", "last_error", "created_at", "updated_at", "progress_cursor"}
}

func newOutboxEventRow(eventType string) *sqlmock.Rows {
	return sqlmock.NewRows(outboxEventColumns()).
		AddRow(uuid.Must(uuid.NewV7()), nil, eventType, []byte("{}"), "key", "pending", int32(0), time.Now(), nil, time.Now(), time.Now(), nil)
}

func platformEmailChangeTokenColumns() []string {
	return []string{"id", "platform_user_id", "current_email", "new_email", "current_email_token_hash", "new_email_token_hash", "current_email_confirmed_at", "new_email_confirmed_at", "expires_at", "completed_at", "created_at", "matched_target"}
}

// expectNoSignInSettings answers the read Login begins with as an install that
// saved nothing, where the password sign-in is on.
func expectNoSignInSettings(mock sqlmock.Sqlmock) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSignInConfig)).WillReturnError(sql.ErrNoRows)
}

func TestPlatformAuthLoginSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	password := "secret-password"
	passwordHashBytes, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		t.Fatalf("GenerateFromPassword: %v", err)
	}

	expectNoSignInSettings(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("platform@example.com").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", string(passwordHashBytes), "Platform User", "active", now, int32(1)))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformUserRoles)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow(rolePlatformOperator))

	// No authenticator, no passkey, and no saved policy: nothing is owed past
	// the password.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserMfaTotp)).
		WithArgs(userID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUserWebauthnCredentials)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int64(0)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformPolicyConfig)).
		WillReturnError(sql.ErrNoRows)

	resp, err := server.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "platform@example.com",
		Password: password,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	if resp.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none", resp.MfaChallenge)
	}
	if resp.User == nil || resp.User.Role != rolePlatformOperator {
		t.Fatalf("user.role = %v, want %s", resp.User, rolePlatformOperator)
	}
	if resp.AccessToken == nil || resp.AccessToken.Token == "" {
		t.Fatalf("session is missing token")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthLoginDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	expectNoSignInSettings(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("platform@example.com").
		WillReturnError(errors.New(`pq: relation "platform_users" does not exist`))

	_, err := server.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "platform@example.com",
		Password: "secret-password",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("Login code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// The form answers a registered address exactly as it answers an unknown one,
// so it records the request the worker resolves and never asks whether the
// address has an account: sqlmock refuses any lookup it was not told to expect,
// and a lookup is what would let the time the form takes tell the two apart.
func TestPlatformAuthRequestPasswordResetRecordsTheRequestWithoutLookingUpTheAddress(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
		WithArgs(sqlmock.AnyArg(), nil, outbox.EventTypePlatformPasswordResetRequest, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(newOutboxEventRow(outbox.EventTypePlatformPasswordResetRequest))

	resp, err := server.RequestPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: "platform@example.com",
	})
	if err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	if !resp.Requested {
		t.Fatal("requested = false, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthVerifyPasswordResetTokenValid(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserPasswordResetTokenByHash)).
		WithArgs(auth.HashToken("valid-token")).
		WillReturnRows(sqlmock.NewRows(platformPasswordResetTokenColumns()).
			AddRow(uuid.Must(uuid.NewV7()), userID, auth.HashToken("valid-token"), now.Add(time.Hour), nil, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByID)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hash", "Platform Operator", "active", now, 1))

	resp, err := server.VerifyPasswordResetToken(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest{
		Token: "valid-token",
	})
	if err != nil {
		t.Fatalf("VerifyPasswordResetToken: %v", err)
	}
	if !resp.Valid || resp.AcceptsIdToken {
		t.Fatalf("response = %+v, want a valid link that takes a password alone", resp)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// expectCredentialChangeEntry expects the audit entry of a change made from a
// mailed link, filed by the operator on themselves under the role they hold.
func expectCredentialChangeEntry(mock sqlmock.Sqlmock, operatorID uuid.UUID, action string) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformUserRoles)).
		WithArgs(operatorID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow(rolePlatformOperator))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.InsertPlatformAuditLog)).
		WithArgs(sqlmock.AnyArg(), uuid.NullUUID{UUID: operatorID, Valid: true}, rolePlatformOperator, action, "operator", operatorID.String(), auditlog.OutcomeSuccess, nil, nil, uuid.NullUUID{}, nil, nil, nil, nil).
		WillReturnResult(sqlmock.NewResult(0, 1))
}

func TestPlatformAuthConfirmPasswordResetSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	tokenID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserPasswordResetTokenByHash)).
		WithArgs(auth.HashToken("valid-token")).
		WillReturnRows(sqlmock.NewRows(platformPasswordResetTokenColumns()).
			AddRow(tokenID, userID, auth.HashToken("valid-token"), now.Add(time.Hour), nil, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByID)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hashed", "Platform User", "active", now, int32(1)))
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByIDForUpdate)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hashed", "Platform User", "active", now, int32(1)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.ClaimPlatformUserPasswordResetToken)).
		WithArgs(tokenID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformUserPasswordHashByID)).
		WithArgs(userID, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "updated-hash", "Platform User", "active", now, int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.BumpPlatformUserCredentialsVersion)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "updated-hash", "Platform User", "active", now, int32(2)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
		WithArgs(sqlmock.AnyArg(), nil, outbox.EventTypePlatformPasswordChangedNoticeEmail, sqlmock.AnyArg(),
			outbox.PlatformPasswordChangedNoticeEmailIdempotencyKey(userID, 2), sqlmock.AnyArg()).
		WillReturnRows(newOutboxEventRow(outbox.EventTypePlatformPasswordChangedNoticeEmail))
	expectCredentialChangeEntry(mock, userID, "operator_password_reset")
	mock.ExpectCommit()

	resp, err := server.ConfirmPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       "valid-token",
		NewPassword: "new-password",
	})
	if err != nil {
		t.Fatalf("ConfirmPasswordReset: %v", err)
	}
	if !resp.Confirmed {
		t.Fatal("confirmed = false, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthConfirmPasswordResetInvalidToken(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserPasswordResetTokenByHash)).
		WithArgs(auth.HashToken("invalid-token")).
		WillReturnError(sql.ErrNoRows)

	_, err := server.ConfirmPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       "invalid-token",
		NewPassword: "new-password",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset code = %v, want not_found", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthRequestEmailChangeSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	passwordHashBytes, err := bcrypt.GenerateFromPassword([]byte("current-password"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatalf("GenerateFromPassword: %v", err)
	}

	expectSessionNotSignedOut(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByPublicID)).
		WithArgs("PLATUSER001").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", string(passwordHashBytes), "Platform User", "active", now, int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPlatformUserRoles)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow(rolePlatformOperator))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("next@example.com").
		WillReturnError(sql.ErrNoRows)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByIDForUpdate)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", string(passwordHashBytes), "Platform User", "active", now, int32(1)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeletePlatformUserEmailChangeTokensByUserID)).
		WithArgs(userID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUserEmailChangeToken)).
		WithArgs(sqlmock.AnyArg(), userID, "platform@example.com", "next@example.com", sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "platform_user_id", "current_email", "new_email", "current_email_token_hash", "new_email_token_hash", "current_email_confirmed_at", "new_email_confirmed_at", "expires_at", "completed_at", "created_at"}).
			AddRow(uuid.Must(uuid.NewV7()), userID, "platform@example.com", "next@example.com", "h1", "h2", nil, nil, now.Add(time.Hour), nil, now))
	// One event per address to confirm, so a delivery failure to one side is
	// retried without resending the other.
	for range 2 {
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
			WithArgs(sqlmock.AnyArg(), nil, outbox.EventTypePlatformEmailChangeConfirmationEmail, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg()).
			WillReturnRows(newOutboxEventRow(outbox.EventTypePlatformEmailChangeConfirmationEmail))
	}
	mock.ExpectCommit()

	resp, err := server.RequestEmailChange(bearerHandlerContext(t, issueTestPlatformToken("PLATUSER001", auth.RolePlatformOperator)), &publiraplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    "platform@example.com",
		NewEmail:        "next@example.com",
		CurrentPassword: "current-password",
	})
	if err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	if !resp.Requested {
		t.Fatal("requested = false, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthVerifyEmailChangeTokenValid(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	tokenID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserEmailChangeTokenByHash)).
		WithArgs(auth.HashToken("valid-email-token")).
		WillReturnRows(sqlmock.NewRows(platformEmailChangeTokenColumns()).
			AddRow(tokenID, userID, "platform@example.com", "next@example.com", "h1", auth.HashToken("valid-email-token"), nil, nil, now.Add(time.Hour), nil, now, "new_email"))

	resp, err := server.VerifyEmailChangeToken(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyEmailChangeTokenRequest{Token: "valid-email-token"})
	if err != nil {
		t.Fatalf("VerifyEmailChangeToken: %v", err)
	}
	if !resp.Valid {
		t.Fatal("valid = false, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthConfirmEmailChangeSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	tokenID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserEmailChangeTokenByHash)).
		WithArgs(auth.HashToken("confirm-token")).
		WillReturnRows(sqlmock.NewRows(platformEmailChangeTokenColumns()).
			AddRow(tokenID, userID, "platform@example.com", "next@example.com", "h1", auth.HashToken("confirm-token"), now.Add(-10*time.Minute), nil, now.Add(time.Hour), nil, now, "new_email"))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByID)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hashed", "Platform User", "active", now, int32(1)))
	// The confirmation of this side, the stored address, the completion, and
	// the notice announcing both go in together: the previous address is
	// never told about a change that failed. The request is held and checked
	// again first, so the purge cannot delete it between the checks above and
	// the notice, and so is the new address.
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByIDForUpdate)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hashed", "Platform User", "active", now, int32(1)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.MarkPlatformUserEmailChangeNewEmailConfirmed)).
		WithArgs(tokenID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformUserEmailChangeToken)).
		WithArgs(tokenID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "expires_at", "completed_at"}).
			AddRow(tokenID, now.Add(time.Hour), nil))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("next@example.com").
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformUserEmailByID)).
		WithArgs(userID, "next@example.com").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "next@example.com", "hashed", "Platform User", "active", now, int32(1)))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.DeletePlatformUserPasswordResetTokensByUserID)).
		WithArgs(userID).
		WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.MarkPlatformUserEmailChangeCompleted)).
		WithArgs(tokenID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
		WithArgs(sqlmock.AnyArg(), nil, outbox.EventTypePlatformEmailChangedNoticeEmail, sqlmock.AnyArg(), sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(newOutboxEventRow(outbox.EventTypePlatformEmailChangedNoticeEmail))
	expectCredentialChangeEntry(mock, userID, "operator_email_changed")
	mock.ExpectCommit()

	resp, err := server.ConfirmEmailChange(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: "confirm-token"})
	if err != nil {
		t.Fatalf("ConfirmEmailChange: %v", err)
	}
	if !resp.Confirmed || !resp.Changed {
		t.Fatalf("response = %+v, want confirmed=true changed=true", resp)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthConfirmEmailChangePendingAfterFirstConfirmation(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	tokenID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserEmailChangeTokenByHash)).
		WithArgs(auth.HashToken("first-token")).
		WillReturnRows(sqlmock.NewRows(platformEmailChangeTokenColumns()).
			AddRow(tokenID, userID, "platform@example.com", "next@example.com", auth.HashToken("first-token"), "h2", nil, nil, now.Add(time.Hour), nil, now, "current_email"))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByID)).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "PLATUSER001", "platform@example.com", "hashed", "Platform User", "active", now, int32(1)))
	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.MarkPlatformUserEmailChangeCurrentEmailConfirmed)).
		WithArgs(tokenID).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	resp, err := server.ConfirmEmailChange(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmEmailChangeRequest{Token: "first-token"})
	if err != nil {
		t.Fatalf("ConfirmEmailChange: %v", err)
	}
	if !resp.Confirmed || resp.Changed {
		t.Fatalf("response = %+v, want confirmed=true changed=false", resp)
	}
	if resp.PendingConfirmationFor != "new_email" {
		t.Fatalf("pending_confirmation_for = %q, want new_email", resp.PendingConfirmationFor)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthGetMeSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)

	resp, err := server.GetMe(bearerHandlerContext(t, token), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if resp.User == nil || resp.User.Role != rolePlatformOperator {
		t.Fatalf("user.role = %v, want %s", resp.User, rolePlatformOperator)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthLogoutRecordsTheSessionItEnds(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, now)
	claims, err := testutil.TokenManager().Verify(token, auth.AudiencePlatform)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	sessionID, expiresAt, ok := claims.SessionID()
	if !ok {
		t.Fatal("the test token names no session")
	}

	mock.ExpectExec(regexp.QuoteMeta(dbmodels.RecordPlatformUserSessionSignedOut)).
		WithArgs(sessionID, userID, expiresAt).
		WillReturnResult(sqlmock.NewResult(0, 1))

	if _, err := server.Logout(bearerHandlerContext(t, token), &publiraplatformv1.PlatformAuthServiceLogoutRequest{}); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A token that no longer holds a session has nothing left to end, and the
// console drops its cookie either way, so signing out with one succeeds and
// records nothing.
func TestPlatformAuthLogoutWithASignedOutTokenRecordsNothing(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.PlatformUserSessionSignedOut)).
		WithArgs(sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(true))

	if _, err := server.Logout(bearerHandlerContext(t, issueTestPlatformToken("PLATUSER001", auth.RolePlatformOperator)), &publiraplatformv1.PlatformAuthServiceLogoutRequest{}); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// The sign-out is not answered as done when the record of it could not be
// written, since the token would go on working.
func TestPlatformAuthLogoutFailsWhenTheSessionCannotBeRecorded(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	userID := uuid.Must(uuid.NewV7())

	token := expectOperatorAuth(mock, userID, auth.RolePlatformOperator, time.Now())
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.RecordPlatformUserSessionSignedOut)).
		WillReturnError(errors.New("connection reset"))

	_, err := server.Logout(bearerHandlerContext(t, token), &publiraplatformv1.PlatformAuthServiceLogoutRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("Logout code = %v, want internal", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A request without a token has no session to end, so signing out succeeds
// without reaching the database.
func TestPlatformAuthLogoutWithoutATokenSucceeds(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.Logout(context.Background(), &publiraplatformv1.PlatformAuthServiceLogoutRequest{})
	if err != nil {
		t.Fatalf("Logout: %v", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthGetMeUnauthenticated(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.GetMe(context.Background(), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe code = %v, want unauthenticated", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestPlatformAuthLoginInvalidCredentials(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	expectNoSignInSettings(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformUserByEmail)).
		WithArgs("platform@example.com").
		WillReturnError(sql.ErrNoRows)

	_, err := server.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "platform@example.com",
		Password: "wrong-password",
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login code = %v, want unauthenticated", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}
