package credentialflow

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailrejection"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// EmailChangeTTL is how long both links of an email change stay good.
const EmailChangeTTL = 24 * time.Hour

// Proof is how the caller of [RequestEmailChange] proves the session's owner
// is the one asking. [Password] is the proof every API takes.
type Proof interface {
	// Verify checks the proof before the transaction. A refusal answers with
	// the error the client is given and the reason the audit trail records.
	Verify(ctx context.Context, store Store, account Account) (reason string, err error)
	// Spend uses the proof up on q, in the transaction that records the
	// request, so a proof that can be presented once buys one request.
	Spend(ctx context.Context, q dbmodels.Querier) (reason string, err error)
}

// Password proves the account by its current password. Each guess is charged
// against the allowance a signed-in caller has for the account, and a right
// one clears it.
type Password string

func (p Password) Verify(ctx context.Context, store Store, account Account) (string, error) {
	if err := store.ChargeStepUp(ctx, account.ID); err != nil {
		return "password_rate_limited", err
	}
	if !auth.VerifyUserPassword(string(p), account.PasswordHash) {
		return "invalid_password", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password")
	}
	store.ClearStepUp(ctx, account.ID)
	return "", nil
}

// Spend has nothing to spend: a password proves the account as often as it
// is given.
func (Password) Spend(context.Context, dbmodels.Querier) (string, error) {
	return "", nil
}

// EmailChangeRequest is what an account asks to change its address with.
type EmailChangeRequest struct {
	CurrentEmail string
	NewEmail     string
	// Proof is nil when the caller gave none, or more than the API takes.
	Proof Proof
	// ProofFields names the request fields a proof is read from, for the
	// answer to a request that gave none.
	ProofFields string
}

// RequestEmailChange records a request to move account to a new address and
// queues a link to each of the two. account is the session's, as read when
// the session was checked.
//
// Every refusal of what the caller typed comes before the proof, so none of
// them costs a password guess. The mail allowance is charged after the check
// for another account on the new address: the answer discloses that account
// on purpose and mails nothing when it does, so charging first would let a
// signed-in caller spend the allowance of every address they can name.
func RequestEmailChange(ctx context.Context, store Store, account Account, req EmailChangeRequest) error {
	fail := func(reason string, err error) error {
		store.Audit(ctx, ActionEmailChangeRequest, OutcomeFailure, account.PublicID, reason)
		return err
	}
	internal := func(reason, msg string, err error) error {
		return fail(reason, store.InternalError(ctx, msg, err, store.AccountLogKey(), account.ID.String()))
	}

	currentEmail := strings.TrimSpace(req.CurrentEmail)
	newEmail := strings.TrimSpace(req.NewEmail)
	if currentEmail == "" || newEmail == "" || req.Proof == nil {
		return fail("invalid_input", connect.NewError(connect.CodeInvalidArgument, "current_email, new_email and "+req.ProofFields+" are required"))
	}
	currentEmail, err := emailaddress.Parse(currentEmail)
	if err != nil {
		return fail("invalid_current_email", connect.NewError(connect.CodeInvalidArgument, "invalid current email address"))
	}
	newAddress, err := emailaddress.Parse(newEmail)
	if err != nil {
		return fail("invalid_email", connect.NewError(connect.CodeInvalidArgument, "invalid email address"))
	}
	// In the form every account's address is stored in.
	newEmail = emailaddress.Normalize(newAddress)
	if !strings.EqualFold(currentEmail, account.Email) {
		return fail("current_email_mismatch", currentEmailMismatchError())
	}
	if strings.EqualFold(newEmail, account.Email) {
		return fail("same_email", connect.NewError(connect.CodeInvalidArgument, "new email must be different from current email"))
	}
	reason, refusal, err := store.RefuseAddress(ctx, store.Queries(ctx), newEmail)
	if err != nil {
		return internal(emailrejection.ReasonCheckFailed, "failed to check the address against the email rejection settings", err)
	}
	if refusal != nil {
		return fail(reason, refusal)
	}
	if reason, err := req.Proof.Verify(ctx, store, account); err != nil {
		return fail(reason, err)
	}

	held, err := store.AddressHeld(ctx, store.Queries(ctx), newEmail, account.ID)
	if err != nil {
		return internal("user_lookup_failed", "failed to check email uniqueness", err)
	}
	if held {
		return fail("email_already_exists", emailAlreadyExistsError())
	}

	// The session says who is asking, not that the address they named is
	// theirs, so the mail this queues for it is bounded like any other mail to
	// an address nobody has confirmed.
	if err := store.AllowMail(ctx, newEmail); err != nil {
		return fail("rate_limited", err)
	}

	currentEmailToken, err := newToken()
	if err != nil {
		return internal("token_generation_failed", "failed to generate the current address token for an email change", err)
	}
	newEmailToken, err := newToken()
	if err != nil {
		return internal("token_generation_failed", "failed to generate the new address token for an email change", err)
	}
	changeID, err := uuid.NewV7()
	if err != nil {
		return internal("token_id_generation_failed", "failed to generate an email change token ID", err)
	}

	tx, err := store.Begin(ctx)
	if err != nil {
		return internal("transaction_begin_failed", "failed to begin email change transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The delete below locks only the rows it finds, so two requests arriving
	// at once would each insert a request and leave two live links behind.
	// Locking the account row orders them: the second one's statements then
	// run on a snapshot that already holds the first one's request.
	locked, err := store.LockAccount(ctx, txq, account.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// The account was closed while this request waited, so the
			// session it came with is over and there is no address left to
			// move.
			return fail("account_gone", invalidSessionError())
		}
		return internal("user_lock_failed", "failed to lock the account for an email change request", err)
	}
	// The proof and the address above were checked against the row the
	// session read, and the lock is what makes those checks current. A
	// password set while this request waited ends the session it came with,
	// since every path that writes one bumps credentials_version.
	if locked.CredentialsVersion != account.CredentialsVersion {
		return fail("stale_session", invalidSessionError())
	}
	if !strings.EqualFold(currentEmail, locked.Email) {
		return fail("current_email_mismatch", currentEmailMismatchError())
	}
	if reason, err := req.Proof.Spend(ctx, txq); err != nil {
		return fail(reason, err)
	}

	if err := store.DeleteEmailChanges(ctx, txq, account.ID); err != nil {
		return internal("token_delete_failed", "failed to delete email change tokens", err)
	}
	if err := store.CreateEmailChange(ctx, txq, NewEmailChange{
		ID:                    changeID,
		AccountID:             account.ID,
		CurrentEmail:          locked.Email,
		NewEmail:              newEmail,
		CurrentEmailTokenHash: auth.HashToken(currentEmailToken),
		NewEmailTokenHash:     auth.HashToken(newEmailToken),
		ExpiresAt:             time.Now().Add(EmailChangeTTL),
	}); err != nil {
		return internal("token_create_failed", "failed to create email change token", err)
	}
	if err := store.QueueEmailChangeConfirmation(ctx, txq, changeID, SideCurrentEmail, currentEmailToken); err != nil {
		return internal("current_email_enqueue_failed", "failed to enqueue email change confirmation email", err)
	}
	if err := store.QueueEmailChangeConfirmation(ctx, txq, changeID, SideNewEmail, newEmailToken); err != nil {
		return internal("new_email_enqueue_failed", "failed to enqueue email change confirmation email", err)
	}
	if err := tx.Commit(); err != nil {
		return internal("transaction_commit_failed", "failed to commit email change transaction", err)
	}

	store.Audit(ctx, ActionEmailChangeRequest, OutcomeSuccess, account.PublicID, "confirmation_emails_enqueued")
	return nil
}

// EmailChangeConfirmation is where a followed link leaves the change.
type EmailChangeConfirmation struct {
	// Changed is true once both sides are confirmed and the address moved.
	Changed bool
	// PendingConfirmationFor names the side still to be confirmed while
	// Changed is false.
	PendingConfirmationFor Side
}

// ConfirmEmailChange records the side of a request token's link stands for,
// and moves the address once both sides are confirmed.
func ConfirmEmailChange(ctx context.Context, store Store, token string) (EmailChangeConfirmation, error) {
	accountID := ""
	fail := func(reason string, err error) error {
		store.Audit(ctx, ActionEmailChangeConfirm, OutcomeFailure, accountID, reason)
		return err
	}
	internal := func(reason, msg string, err error, keyvals ...any) error {
		return fail(reason, store.InternalError(ctx, msg, err, keyvals...))
	}
	changed := EmailChangeConfirmation{Changed: true}

	token = strings.TrimSpace(token)
	if token == "" {
		return EmailChangeConfirmation{}, fail("invalid_token", connect.NewError(connect.CodeInvalidArgument, "token is required"))
	}

	change, side, err := store.EmailChangeByToken(ctx, store.Queries(ctx), auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return EmailChangeConfirmation{}, fail("token_not_found", emailChangeNotFoundError())
		}
		return EmailChangeConfirmation{}, internal("token_lookup_failed", "failed to get email change token", err)
	}
	if change.Completed {
		return changed, nil
	}
	if change.ExpiresAt.Before(time.Now()) {
		return EmailChangeConfirmation{}, fail("token_expired", emailChangeExpiredError())
	}
	changeKey := []any{"token_id", change.ID.String()}

	account, err := store.Account(ctx, store.Queries(ctx), change.AccountID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return EmailChangeConfirmation{}, fail("user_not_found", accountNotFoundError())
		}
		return EmailChangeConfirmation{}, internal("user_lookup_failed", "failed to get the account for an email change confirmation", err, append(changeKey, store.AccountLogKey(), change.AccountID.String())...)
	}
	accountID = account.PublicID
	accountKey := []any{store.AccountLogKey(), account.ID.String()}
	if !strings.EqualFold(account.Email, change.CurrentEmail) {
		return EmailChangeConfirmation{}, fail("stale_request", connect.NewError(connect.CodeFailedPrecondition, "email change request is no longer valid"))
	}

	tx, err := store.Begin(ctx)
	if err != nil {
		return EmailChangeConfirmation{}, internal("transaction_begin_failed", "failed to begin email change confirmation transaction", err, accountKey...)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	currentEmailConfirmed := change.CurrentEmailConfirmed || side == SideCurrentEmail
	newEmailConfirmed := change.NewEmailConfirmed || side == SideNewEmail
	if !currentEmailConfirmed || !newEmailConfirmed {
		if err := store.MarkEmailChangeConfirmed(ctx, txq, change.ID, side); err != nil {
			return EmailChangeConfirmation{}, internal(string(side)+"_confirm_failed", "failed to confirm one side of an email change", err, changeKey...)
		}
		pending := SideCurrentEmail
		if !newEmailConfirmed {
			pending = SideNewEmail
		}
		if err := tx.Commit(); err != nil {
			return EmailChangeConfirmation{}, internal("transaction_commit_failed", "failed to commit email change confirmation transaction", err, changeKey...)
		}
		store.Audit(ctx, ActionEmailChangeConfirm, OutcomeSuccess, accountID, "waiting_for_"+string(pending))
		return EmailChangeConfirmation{PendingConfirmationFor: pending}, nil
	}

	// The request checked the inbox when it was made, and another account may
	// have taken it since; the lock orders this against a sign-up for any tag
	// of the same inbox, so the check below is the one that holds.
	if err := store.LockAddress(ctx, txq, change.NewEmail); err != nil {
		return EmailChangeConfirmation{}, internal("email_lock_failed", "failed to lock the inbox of an email change", err, accountKey...)
	}
	// The request was checked before the transaction, and it can expire while
	// this one waits on the inbox or the account, which is when the MFA
	// challenge purge may delete it. So the account and then the request are
	// held and the request checked again: deleted or expired, the change does
	// not go through, and held, the purge skips it until the notice written
	// below keeps it. The inbox comes before the account, the order a
	// provider sign-in that links the account takes them in, and the account
	// before the request, the order a new request that replaces this one
	// takes them in: the confirmation is marked only once the account is held.
	if _, err := store.LockAccount(ctx, txq, account.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return EmailChangeConfirmation{}, fail("user_not_found", accountNotFoundError())
		}
		return EmailChangeConfirmation{}, internal("user_lock_failed", "failed to lock the account for an email change confirmation", err, accountKey...)
	}
	if err := store.MarkEmailChangeConfirmed(ctx, txq, change.ID, side); err != nil {
		return EmailChangeConfirmation{}, internal(string(side)+"_confirm_failed", "failed to confirm one side of an email change", err, changeKey...)
	}
	held, err := store.LockEmailChange(ctx, txq, change.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// Gone while this waited: the purge took it once it expired, or
			// a new request replaced it before then.
			if change.ExpiresAt.Before(time.Now()) {
				return EmailChangeConfirmation{}, fail("token_expired", emailChangeExpiredError())
			}
			return EmailChangeConfirmation{}, fail("token_not_found", emailChangeNotFoundError())
		}
		return EmailChangeConfirmation{}, internal("token_lock_failed", "failed to lock email change token", err, changeKey...)
	}
	if held.Completed {
		return changed, nil
	}
	if held.ExpiresAt.Before(time.Now()) {
		return EmailChangeConfirmation{}, fail("token_expired", emailChangeExpiredError())
	}
	taken, err := store.AddressHeld(ctx, txq, change.NewEmail, account.ID)
	if err != nil {
		return EmailChangeConfirmation{}, internal("user_lookup_failed", "failed to check email uniqueness", err, accountKey...)
	}
	if taken {
		return EmailChangeConfirmation{}, fail("email_already_exists", emailAlreadyExistsError())
	}
	// Normalized again, since a request recorded by a release that stored
	// addresses as typed keeps the address that way, which the database
	// refuses.
	if err := store.SetEmail(ctx, txq, account.ID, emailaddress.Normalize(change.NewEmail)); err != nil {
		if dberr.IsUniqueViolation(err) {
			return EmailChangeConfirmation{}, fail("email_already_exists", emailAlreadyExistsError())
		}
		return EmailChangeConfirmation{}, internal("email_update_failed", "failed to update the account's email", err, accountKey...)
	}
	// A reset link already mailed went to the address being replaced, and
	// whoever can still read that mailbox is who the account is moving away
	// from.
	if err := store.RevokePasswordResets(ctx, txq, account.ID); err != nil {
		return EmailChangeConfirmation{}, internal("password_reset_revoke_failed", "failed to revoke password reset links", err, accountKey...)
	}
	if err := store.MarkEmailChangeCompleted(ctx, txq, change.ID); err != nil {
		return EmailChangeConfirmation{}, internal("request_complete_failed", "failed to complete email change token", err, changeKey...)
	}
	// The notice rides the same transaction as the address it announces, so
	// the old address is never told about a change that did not commit — and
	// never left untold about one that did.
	if err := store.QueueEmailChangedNotice(ctx, txq, change.ID); err != nil {
		return EmailChangeConfirmation{}, internal("old_email_notice_enqueue_failed", "failed to enqueue email changed notice email", err, changeKey...)
	}
	if err := store.RecordChange(ctx, txq, ActionEmailChangeConfirm, account); err != nil {
		return EmailChangeConfirmation{}, fail("audit_entry_failed", err)
	}
	if err := tx.Commit(); err != nil {
		return EmailChangeConfirmation{}, internal("transaction_commit_failed", "failed to commit email change confirmation transaction", err, changeKey...)
	}

	store.Audit(ctx, ActionEmailChangeConfirm, OutcomeSuccess, accountID, "email_changed")
	return changed, nil
}

func newToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func invalidSessionError() error {
	return connect.NewError(connect.CodeUnauthenticated, "invalid token")
}

func currentEmailMismatchError() error {
	return connect.NewError(connect.CodeInvalidArgument, "current email does not match")
}

func emailAlreadyExistsError() error {
	return connect.NewError(connect.CodeAlreadyExists, "email already exists")
}

func emailChangeNotFoundError() error {
	return connect.NewError(connect.CodeNotFound, "email change token not found")
}

func emailChangeExpiredError() error {
	return connect.NewError(connect.CodeFailedPrecondition, "email change token expired")
}

func accountNotFoundError() error {
	return connect.NewError(connect.CodeNotFound, "user not found")
}
