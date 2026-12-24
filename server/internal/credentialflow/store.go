package credentialflow

import (
	"context"
	"database/sql"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// Store is one principal's accounts as the flows reach them, and what the API
// serving that principal does around them. An implementation is bound to the
// tenant an RPC acts on, where there is one, so none of its methods takes it.
//
// [TenantAccounts] and [PlatformAccounts] are the [Accounts] half for the two
// kinds of account; an API embeds the one it serves and adds the rest.
//
// The methods that read or write the database take the querier to do it on:
// the one [Store.Queries] answers for a step that stands on its own, or one
// over the transaction [Store.Begin] opened for a step that has to commit with
// others. Their errors are the database's, unwrapped, with sql.ErrNoRows for a
// row that is not there; the flow logs and replaces them through
// [Store.InternalError].
type Store interface {
	Accounts

	// Queries is the querier a step outside a transaction runs on.
	Queries(ctx context.Context) dbmodels.Querier
	// Begin opens the transaction the steps that commit together run in.
	Begin(ctx context.Context) (*sql.Tx, error)

	// QueueEmailChangeConfirmation queues, on q, the mail that carries the
	// link to one side of a change. Each side is a row of its own, so a
	// failure to deliver to one address is retried without resending the
	// other.
	QueueEmailChangeConfirmation(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side Side, token string) error
	// QueueEmailChangedNotice queues, on q, the notice to the address a
	// completed change replaced.
	QueueEmailChangedNotice(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error
	// QueuePasswordChangedNotice queues, on q, the notice to the account's
	// address that its password was set, by a reset link or by the account
	// itself. credentialsVersion is the version that left the account on,
	// which tells this change apart from the next one.
	QueuePasswordChangedNotice(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, credentialsVersion int32) error

	// AdmitPasswordReset decides whether this API sets the password of the
	// account a reset link belongs to. A refusal answers with the error the
	// client is given and the reason the audit trail records; an API that
	// takes every link answers an empty reason and nil.
	AdmitPasswordReset(ctx context.Context, account Account) (reason string, err error)

	// RecordChange writes, on q, the entry of the change action made to account
	// in the audit log the API's console shows, so that the two commit
	// together. Its error is answered as it is. An API that keeps no such log
	// of its accounts writes nothing.
	RecordChange(ctx context.Context, q dbmodels.Querier, action Action, account Account) error

	// Audit records one entry of action on the API's audit trail. accountID
	// is the account's public ID, empty before the account is known.
	Audit(ctx context.Context, action Action, outcome Outcome, accountID, reason string)
	// InternalError logs err with keyvals and the API's own scope, and
	// answers the generic error the client is given.
	InternalError(ctx context.Context, msg string, err error, keyvals ...any) error
}

// Accounts is the table side of a [Store]: the accounts, the email change
// requests, and the password reset links of one kind of principal.
type Accounts interface {
	// AccountLogKey is the key an account's ID is logged under.
	AccountLogKey() string

	// Account reads an account by its ID.
	Account(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error)
	// LockAccount reads an account and holds its row for the rest of the
	// transaction q runs in.
	LockAccount(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error)

	// RefuseAddress decides whether address may become an account's
	// address. A refused one answers with refusal, the error the client is
	// given, and the reason the audit trail records; an accepted one with an
	// empty reason and a nil refusal. err is a failure to decide.
	RefuseAddress(ctx context.Context, q dbmodels.Querier, address string) (reason string, refusal, err error)
	// AddressHeld reports whether an account other than except already holds
	// address, or an address that reaches the same inbox.
	AddressHeld(ctx context.Context, q dbmodels.Querier, address string, except uuid.UUID) (bool, error)
	// LockAddress holds, for the rest of the transaction q runs in, every
	// other attempt to give an account address or one that reaches the same
	// inbox. A principal whose database alone keeps addresses apart does
	// nothing.
	LockAddress(ctx context.Context, q dbmodels.Querier, address string) error
	// AllowMail charges the allowance of mail a form may send to address.
	AllowMail(ctx context.Context, address string) error
	// ChargeStepUp charges one guess at the account's password against the
	// allowance a signed-in caller has for them.
	ChargeStepUp(ctx context.Context, accountID uuid.UUID) error
	// ClearStepUp forgets the guesses charged so far, once one was right.
	ClearStepUp(ctx context.Context, accountID uuid.UUID)

	// DeleteEmailChanges deletes the account's pending requests.
	DeleteEmailChanges(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error
	// CreateEmailChange records a request.
	CreateEmailChange(ctx context.Context, q dbmodels.Querier, change NewEmailChange) error
	// EmailChangeByToken reads the request one of whose links hashes to
	// tokenHash, and which side of it that link is.
	EmailChangeByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (EmailChange, Side, error)
	// MarkEmailChangeConfirmed records that side of the request was
	// confirmed.
	MarkEmailChangeConfirmed(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side Side) error
	// LockEmailChange reads the request and holds its row for the rest of
	// the transaction q runs in.
	LockEmailChange(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) (EmailChange, error)
	// SetEmail gives the account address. A unique violation is returned as
	// it is.
	SetEmail(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, address string) error
	// RevokePasswordResets withdraws every reset link the account was
	// mailed.
	RevokePasswordResets(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error
	// MarkEmailChangeCompleted records that the request made its change.
	MarkEmailChangeCompleted(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error

	// PasswordResetByToken reads the reset link that hashes to tokenHash.
	PasswordResetByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (PasswordReset, error)
	// ClaimPasswordReset spends the link, and reports false when it was
	// spent or withdrawn since it was read.
	ClaimPasswordReset(ctx context.Context, q dbmodels.Querier, resetID uuid.UUID) (bool, error)
	// SetPassword stores the password hash a reset link set, which proves the
	// address as well.
	SetPassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error
	// ReplacePassword stores the password hash set on the strength of the
	// password it replaces, which proves nothing about the address.
	ReplacePassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error
	// BumpCredentialsVersion ends every session the account holds, and
	// answers the version it left the account on.
	BumpCredentialsVersion(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) (int32, error)
}

// Account is what the flows read of an account.
type Account struct {
	ID       uuid.UUID
	PublicID string
	Email    string
	// PasswordHash is invalid for an account that has never set a password.
	PasswordHash       sql.NullString
	CredentialsVersion int32
}

// Side is one of the two addresses an email change mails a link to.
type Side string

const (
	SideCurrentEmail Side = "current_email"
	SideNewEmail     Side = "new_email"
)

// NewEmailChange is a request about to be recorded. The links are stored by
// their hashes alone.
type NewEmailChange struct {
	ID                    uuid.UUID
	AccountID             uuid.UUID
	CurrentEmail          string
	NewEmail              string
	CurrentEmailTokenHash string
	NewEmailTokenHash     string
	ExpiresAt             time.Time
}

// EmailChange is a recorded request.
type EmailChange struct {
	ID                    uuid.UUID
	AccountID             uuid.UUID
	CurrentEmail          string
	NewEmail              string
	CurrentEmailConfirmed bool
	NewEmailConfirmed     bool
	ExpiresAt             time.Time
	Completed             bool
}

// PasswordReset is a mailed reset link.
type PasswordReset struct {
	ID        uuid.UUID
	AccountID uuid.UUID
	ExpiresAt time.Time
	Completed bool
}

// Action is one of the steps a flow records on the API's audit trail. Each API
// names the action in its own vocabulary.
type Action int

const (
	ActionEmailChangeRequest Action = iota
	ActionEmailChangeConfirm
	ActionPasswordResetConfirm
	ActionPasswordChange
)

// Outcome is whether an audited step succeeded.
type Outcome string

const (
	OutcomeSuccess Outcome = "success"
	OutcomeFailure Outcome = "failure"
)
