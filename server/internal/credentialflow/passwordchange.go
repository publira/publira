package credentialflow

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// PasswordChange is what a signed-in account replaces its password with.
type PasswordChange struct {
	CurrentPassword string
	NewPassword     string
	// IssueSession signs the session that replaces the caller's, for the
	// account on credentialsVersion. Its error is answered as it is.
	IssueSession func(ctx context.Context, credentialsVersion int32) (*publirattypesv1.AccessToken, error)
	// RecordChange writes, on q, the entry of the change in the audit log the
	// console shows, so that the two commit together. Its error is answered as
	// it is, and nil is for an API that keeps no such log of its accounts.
	RecordChange func(ctx context.Context, q dbmodels.Querier) error
}

// ChangePassword replaces the password of account, the session's as read when
// the session was checked, and answers the session that replaces the one the
// change ended.
//
// The current password is checked against the locked row rather than the one
// the session read, which is what puts two changes in order. Without the lock
// both would verify the same old password and both would commit, leaving the
// account on a password the first caller was never told about and that caller
// with a session the second change has already ended. The loser is told its
// current password is wrong, because by then it is.
func ChangePassword(ctx context.Context, store Store, account Account, change PasswordChange) (*publirattypesv1.AccessToken, error) {
	fail := func(reason string, err error) error {
		store.Audit(ctx, ActionPasswordChange, OutcomeFailure, account.PublicID, reason)
		return err
	}
	internal := func(reason, msg string, err error) error {
		return fail(reason, store.InternalError(ctx, msg, err, store.AccountLogKey(), account.ID.String()))
	}

	if strings.TrimSpace(change.CurrentPassword) == "" || strings.TrimSpace(change.NewPassword) == "" {
		return nil, fail("invalid_input", connect.NewError(connect.CodeInvalidArgument, "current_password and new_password are required"))
	}
	if change.NewPassword == change.CurrentPassword {
		// Refused rather than accepted as a no-op: the change would end every
		// other session the account holds and leave it on the password an
		// attacker already knows, which is the opposite of what the form is
		// for.
		return nil, fail("same_password", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("new password must be different from current password"), "new_password"))
	}
	if err := auth.CheckNewPassword(change.NewPassword); err != nil {
		return nil, fail("password_policy", rpcerrors.NewPasswordError(err, "new_password"))
	}

	// Charged before the transaction, so a caller who is out of allowances is
	// turned away without a bcrypt verification and without taking a row lock
	// on the account they are guessing at.
	if err := store.ChargeStepUp(ctx, account.ID); err != nil {
		return nil, fail("rate_limited", err)
	}

	tx, err := store.Begin(ctx)
	if err != nil {
		return nil, internal("transaction_begin_failed", "failed to begin password change transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	locked, err := store.LockAccount(ctx, txq, account.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// The account was closed while this request waited. There is
			// nothing left to change, and the session it came with is over.
			return nil, fail("account_gone", invalidSessionError())
		}
		return nil, internal("user_lock_failed", "failed to lock the account for a password change", err)
	}
	if !auth.VerifyUserPassword(change.CurrentPassword, locked.PasswordHash) {
		// Not Unauthenticated: the session is fine, the confirmation field is
		// wrong. Clients treat Unauthenticated as "sign in again", which would
		// log the caller out for a typo.
		return nil, fail("invalid_password", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password"))
	}
	store.ClearStepUp(ctx, account.ID)

	passwordHash, err := auth.HashPassword(change.NewPassword)
	if err != nil {
		return nil, internal("password_hash_failed", "failed to hash the new password for a password change", err)
	}
	if err := store.ReplacePassword(ctx, txq, account.ID, passwordHash); err != nil {
		return nil, internal("password_update_failed", "failed to update password", err)
	}
	// A reset link mailed before the change would otherwise replace the
	// password just chosen.
	if err := store.RevokePasswordResets(ctx, txq, account.ID); err != nil {
		return nil, internal("password_reset_revoke_failed", "failed to revoke password reset links", err)
	}
	credentialsVersion, err := store.BumpCredentialsVersion(ctx, txq, account.ID)
	if err != nil {
		return nil, internal("credentials_version_bump_failed", "failed to bump credentials version", err)
	}
	if err := store.QueuePasswordChangedNotice(ctx, txq, account.ID, credentialsVersion); err != nil {
		return nil, internal("password_changed_notice_enqueue_failed", "failed to enqueue password changed notice email", err)
	}
	if change.RecordChange != nil {
		if err := change.RecordChange(ctx, txq); err != nil {
			return nil, fail("audit_entry_failed", err)
		}
	}

	// Signed before the commit, so a caller is never left with a change that
	// took effect and no session to see it through.
	session, err := change.IssueSession(ctx, credentialsVersion)
	if err != nil {
		return nil, fail("token_issue_failed", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, internal("transaction_commit_failed", "failed to commit password change transaction", err)
	}

	store.Audit(ctx, ActionPasswordChange, OutcomeSuccess, account.PublicID, "password_changed")
	return session, nil
}
