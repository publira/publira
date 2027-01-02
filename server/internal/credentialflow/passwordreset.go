package credentialflow

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// PasswordResetNotFoundError answers a reset link nobody issued, or one
// withdrawn since. An API that refuses a link it did issue answers it the same
// way, so the refusal does not tell the link apart from one never mailed.
func PasswordResetNotFoundError() error {
	return connect.NewError(connect.CodeNotFound, "password reset token not found")
}

// ConfirmPasswordReset sets newPassword on the account the reset link token
// was mailed for, and spends the link. A link already spent is answered as a
// success, with this request's password never applied.
func ConfirmPasswordReset(ctx context.Context, store Store, token, newPassword string) error {
	accountID := ""
	fail := func(reason string, err error) error {
		store.Audit(ctx, ActionPasswordResetConfirm, OutcomeFailure, accountID, reason)
		return err
	}
	internal := func(reason, msg string, err error, keyvals ...any) error {
		return fail(reason, store.InternalError(ctx, msg, err, keyvals...))
	}

	token = strings.TrimSpace(token)
	if token == "" || strings.TrimSpace(newPassword) == "" {
		return fail("invalid_input", connect.NewError(connect.CodeInvalidArgument, "token and new_password are required"))
	}
	if err := auth.CheckNewPassword(newPassword, ""); err != nil {
		return fail("password_policy", rpcerrors.NewPasswordError(err, "new_password"))
	}

	reset, err := store.PasswordResetByToken(ctx, store.Queries(ctx), auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fail("token_not_found", PasswordResetNotFoundError())
		}
		return internal("token_lookup_failed", "failed to get password reset token", err)
	}
	resetKey := []any{"token_id", reset.ID.String()}

	account, err := store.Account(ctx, store.Queries(ctx), reset.AccountID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fail("user_not_found", accountNotFoundError())
		}
		return internal("user_lookup_failed", "failed to get the account for a password reset", err, append(resetKey, store.AccountLogKey(), reset.AccountID.String())...)
	}
	accountID = account.PublicID
	accountKey := []any{store.AccountLogKey(), account.ID.String()}
	// Asked before the link's state, so a link this API refuses reads the
	// same whether or not it was used.
	if reason, err := store.AdmitPasswordReset(ctx, account); err != nil {
		return fail(reason, err)
	}

	if reset.Completed {
		return nil
	}
	if reset.ExpiresAt.Before(time.Now()) {
		return fail("token_expired", connect.NewError(connect.CodeFailedPrecondition, "password reset token expired"))
	}
	// Only a link that can still set a password says whether the one sent is
	// the account's address.
	if err := auth.CheckNewPassword(newPassword, account.Email); err != nil {
		return fail("password_policy", rpcerrors.NewPasswordError(err, "new_password"))
	}

	passwordHash, err := auth.HashPassword(newPassword)
	if err != nil {
		return internal("password_hash_failed", "failed to hash the new password for a password reset", err, accountKey...)
	}

	// The link is spent in the same transaction as the password it sets, so
	// of two requests carrying the same link the second waits for the first
	// and then finds nothing left to claim, and a failure after the claim
	// leaves both the password and the link as they were.
	tx, err := store.Begin(ctx)
	if err != nil {
		return internal("transaction_begin_failed", "failed to begin password reset transaction", err, accountKey...)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The account row is locked before the link, in the order a deletion
	// takes them when it cascades, and on a tenant the order the worker takes
	// them in when it replaces a link: claiming the link first would leave
	// this transaction holding it while it waits for the account, and either
	// of those waiting for the link.
	if _, err := store.LockAccount(ctx, txq, account.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fail("user_not_found", accountNotFoundError())
		}
		return internal("user_lock_failed", "failed to lock the account for a password reset", err, accountKey...)
	}
	claimed, err := store.ClaimPasswordReset(ctx, txq, reset.ID)
	if err != nil {
		return internal("token_complete_failed", "failed to claim password reset token", err, resetKey...)
	}
	if !claimed {
		// The link was spent or withdrawn since it was read. Read again to
		// tell which: a spent link is answered as a replay is, and a
		// withdrawn one as unknown.
		if _, err := store.PasswordResetByToken(ctx, txq, auth.HashToken(token)); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return fail("token_not_found", PasswordResetNotFoundError())
			}
			return internal("token_lookup_failed", "failed to get password reset token", err, resetKey...)
		}
		return nil
	}
	if err := store.SetPassword(ctx, txq, account.ID, passwordHash); err != nil {
		return internal("password_update_failed", "failed to update password", err, accountKey...)
	}
	credentialsVersion, err := store.BumpCredentialsVersion(ctx, txq, account.ID)
	if err != nil {
		return internal("credentials_version_bump_failed", "failed to bump credentials version", err, accountKey...)
	}
	if err := store.QueuePasswordChangedNotice(ctx, txq, account.ID, credentialsVersion); err != nil {
		return internal("password_changed_notice_enqueue_failed", "failed to enqueue password changed notice email", err, accountKey...)
	}
	if err := store.RecordChange(ctx, txq, ActionPasswordResetConfirm, account); err != nil {
		return fail("audit_entry_failed", err)
	}
	if err := tx.Commit(); err != nil {
		return internal("transaction_commit_failed", "failed to commit password reset transaction", err, accountKey...)
	}

	store.Audit(ctx, ActionPasswordResetConfirm, OutcomeSuccess, accountID, "confirmed")
	return nil
}
