package credentialflow

import (
	"context"
	"database/sql"
	"errors"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrejection"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
)

// StepUpGuard is the allowance of password guesses a signed-in caller has.
type StepUpGuard interface {
	ChargeStepUp(ctx context.Context, scope, accountID string) error
	ClearStepUp(ctx context.Context, scope, accountID string)
}

// MailGuard is the allowance of mail a form may send to one address.
type MailGuard interface {
	Allow(ctx context.Context, scope, address string) error
}

// newEmailField is the request field the new address arrives in, which a
// refusal names.
const newEmailField = "new_email"

// TenantAccounts is [Accounts] over one tenant's users rows, which hold its
// readers and its staff alike: the site and the tenant console both reach
// them, and both hold an account to the same rules.
type TenantAccounts struct {
	TenantID uuid.UUID
	// Disposable is the disposable-domain list the tenant's email rejection
	// settings may switch on.
	Disposable emailrejection.DisposableList
	StepUp     StepUpGuard
	Mail       MailGuard
}

var _ Accounts = TenantAccounts{}

func (TenantAccounts) AccountLogKey() string { return "user_id" }

// TenantAccount is what the flows read of a users row.
func TenantAccount(user dbmodels.User) Account {
	return Account{
		ID:                 user.ID,
		PublicID:           user.PublicID,
		Email:              user.Email,
		PasswordHash:       user.PasswordHash,
		CredentialsVersion: user.CredentialsVersion,
	}
}

func (a TenantAccounts) Account(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error) {
	user, err := q.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: a.TenantID, ID: id})
	if err != nil {
		return Account{}, err
	}
	return TenantAccount(user), nil
}

func (a TenantAccounts) LockAccount(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error) {
	user, err := q.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: a.TenantID, ID: id})
	if err != nil {
		return Account{}, err
	}
	return TenantAccount(user), nil
}

// RefuseAddress applies the tenant's email rejection settings, which hold its
// staff to the same addresses as its readers: a console account is a users
// row a reader's could become, and the other way round.
func (a TenantAccounts) RefuseAddress(ctx context.Context, q dbmodels.Querier, address string) (string, error, error) {
	verdict, err := emailrejection.Check(ctx, q, a.Disposable, a.TenantID, address)
	if err != nil {
		return "", nil, err
	}
	reason, refusal := emailrejection.Refusal(verdict, newEmailField)
	return reason, refusal, nil
}

// AddressHeld compares the inbox an address reaches rather than the address,
// so an account cannot move onto another's mailbox by adding a sub-address
// tag. The account's own row is left out, so it may move between tags of the
// inbox it already has.
func (a TenantAccounts) AddressHeld(ctx context.Context, q dbmodels.Querier, address string, except uuid.UUID) (bool, error) {
	return q.CanonicalEmailHeldByAnotherUserForTenant(ctx, dbmodels.CanonicalEmailHeldByAnotherUserForTenantParams{
		TenantID: uuid.NullUUID{UUID: a.TenantID, Valid: true},
		Email:    address,
		UserID:   except,
	})
}

// LockAddress takes the lock a sign-up takes for the same inbox, since the
// index on the canonical address is not unique and nothing else keeps two
// accounts off one mailbox.
func (a TenantAccounts) LockAddress(ctx context.Context, q dbmodels.Querier, address string) error {
	return q.LockCanonicalEmailForTenant(ctx, dbmodels.LockCanonicalEmailForTenantParams{TenantID: a.TenantID, Email: address})
}

func (a TenantAccounts) AllowMail(ctx context.Context, address string) error {
	return a.Mail.Allow(ctx, a.TenantID.String(), address)
}

func (a TenantAccounts) ChargeStepUp(ctx context.Context, accountID uuid.UUID) error {
	return a.StepUp.ChargeStepUp(ctx, a.TenantID.String(), accountID.String())
}

func (a TenantAccounts) ClearStepUp(ctx context.Context, accountID uuid.UUID) {
	a.StepUp.ClearStepUp(ctx, a.TenantID.String(), accountID.String())
}

func (a TenantAccounts) DeleteEmailChanges(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error {
	return q.DeleteUserEmailChangeTokensByUserID(ctx, dbmodels.DeleteUserEmailChangeTokensByUserIDParams{TenantID: a.TenantID, UserID: accountID})
}

func (a TenantAccounts) CreateEmailChange(ctx context.Context, q dbmodels.Querier, change NewEmailChange) error {
	_, err := q.CreateUserEmailChangeToken(ctx, dbmodels.CreateUserEmailChangeTokenParams{
		ID:                    change.ID,
		TenantID:              a.TenantID,
		UserID:                change.AccountID,
		CurrentEmail:          change.CurrentEmail,
		NewEmail:              change.NewEmail,
		CurrentEmailTokenHash: change.CurrentEmailTokenHash,
		NewEmailTokenHash:     change.NewEmailTokenHash,
		ExpiresAt:             change.ExpiresAt,
	})
	return err
}

func (a TenantAccounts) EmailChangeByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (EmailChange, Side, error) {
	row, err := q.GetUserEmailChangeTokenByHashForTenant(ctx, dbmodels.GetUserEmailChangeTokenByHashForTenantParams{
		TenantID:              a.TenantID,
		CurrentEmailTokenHash: tokenHash,
	})
	if err != nil {
		return EmailChange{}, "", err
	}
	return EmailChange{
		ID:                    row.ID,
		AccountID:             row.UserID,
		CurrentEmail:          row.CurrentEmail,
		NewEmail:              row.NewEmail,
		CurrentEmailConfirmed: row.CurrentEmailConfirmedAt.Valid,
		NewEmailConfirmed:     row.NewEmailConfirmedAt.Valid,
		ExpiresAt:             row.ExpiresAt,
		Completed:             row.CompletedAt.Valid,
	}, Side(row.MatchedTarget), nil
}

func (a TenantAccounts) MarkEmailChangeConfirmed(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side Side) error {
	if side == SideCurrentEmail {
		return q.MarkUserEmailChangeCurrentEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeCurrentEmailConfirmedParams{TenantID: a.TenantID, ID: changeID})
	}
	return q.MarkUserEmailChangeNewEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeNewEmailConfirmedParams{TenantID: a.TenantID, ID: changeID})
}

func (a TenantAccounts) LockEmailChange(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) (EmailChange, error) {
	row, err := q.LockUserEmailChangeToken(ctx, dbmodels.LockUserEmailChangeTokenParams{TenantID: a.TenantID, ID: changeID})
	if err != nil {
		return EmailChange{}, err
	}
	return EmailChange{ID: row.ID, ExpiresAt: row.ExpiresAt, Completed: row.CompletedAt.Valid}, nil
}

func (a TenantAccounts) SetEmail(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, address string) error {
	_, err := q.UpdateUserEmailByID(ctx, dbmodels.UpdateUserEmailByIDParams{TenantID: a.TenantID, ID: accountID, Email: address})
	return err
}

func (a TenantAccounts) RevokePasswordResets(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error {
	return q.DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: a.TenantID, UserID: accountID})
}

func (a TenantAccounts) MarkEmailChangeCompleted(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error {
	return q.MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: a.TenantID, ID: changeID})
}

func (a TenantAccounts) PasswordResetByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (PasswordReset, error) {
	row, err := q.GetUserPasswordResetTokenByHashForTenant(ctx, dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
		TenantID:  a.TenantID,
		TokenHash: tokenHash,
	})
	if err != nil {
		return PasswordReset{}, err
	}
	return PasswordReset{ID: row.ID, AccountID: row.UserID, ExpiresAt: row.ExpiresAt, Completed: row.CompletedAt.Valid}, nil
}

func (a TenantAccounts) ClaimPasswordReset(ctx context.Context, q dbmodels.Querier, resetID uuid.UUID) (bool, error) {
	claimed, err := q.ClaimUserPasswordResetToken(ctx, dbmodels.ClaimUserPasswordResetTokenParams{TenantID: a.TenantID, ID: resetID})
	return claimed > 0, err
}

func (a TenantAccounts) SetPassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error {
	_, err := q.ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{
		TenantID:     a.TenantID,
		ID:           accountID,
		PasswordHash: sql.NullString{String: hash, Valid: true},
	})
	return err
}

func (a TenantAccounts) ReplacePassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error {
	_, err := q.UpdateUserPasswordHashByID(ctx, dbmodels.UpdateUserPasswordHashByIDParams{
		TenantID:     a.TenantID,
		ID:           accountID,
		PasswordHash: sql.NullString{String: hash, Valid: true},
	})
	return err
}

func (a TenantAccounts) BumpCredentialsVersion(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) (int32, error) {
	user, err := q.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: a.TenantID, ID: accountID})
	return user.CredentialsVersion, err
}

// PlatformAccounts is [Accounts] over platform_users, the Platform Console's
// operators. They belong to no tenant, keep no email rejection settings, and
// keep their addresses apart by the unique index on platform_users alone.
type PlatformAccounts struct {
	StepUp StepUpGuard
	Mail   MailGuard
}

var _ Accounts = PlatformAccounts{}

func (PlatformAccounts) AccountLogKey() string { return "platform_user_id" }

// NoPlatformPassword is the platform_users.password_hash of an operator without
// a password: one who was just added, or who signs in through a provider alone.
// The column takes no NULL, which the release before this one could not read.
const NoPlatformPassword = ""

// PlatformAccount is what the flows read of a platform_users row.
func PlatformAccount(user dbmodels.PlatformUser) Account {
	return Account{
		ID:                 user.ID,
		PublicID:           user.PublicID,
		Email:              user.Email,
		PasswordHash:       sql.NullString{String: user.PasswordHash, Valid: user.PasswordHash != NoPlatformPassword},
		CredentialsVersion: user.CredentialsVersion,
	}
}

func (PlatformAccounts) Account(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error) {
	user, err := q.GetPlatformUserByID(ctx, id)
	if err != nil {
		return Account{}, err
	}
	return PlatformAccount(user), nil
}

func (PlatformAccounts) LockAccount(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (Account, error) {
	user, err := q.GetPlatformUserByIDForUpdate(ctx, id)
	if err != nil {
		return Account{}, err
	}
	return PlatformAccount(user), nil
}

func (PlatformAccounts) RefuseAddress(context.Context, dbmodels.Querier, string) (string, error, error) {
	return "", nil, nil
}

func (PlatformAccounts) AddressHeld(ctx context.Context, q dbmodels.Querier, address string, except uuid.UUID) (bool, error) {
	user, err := q.GetPlatformUserByEmail(ctx, address)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return user.ID != except, nil
}

func (PlatformAccounts) LockAddress(context.Context, dbmodels.Querier, string) error {
	return nil
}

func (a PlatformAccounts) AllowMail(ctx context.Context, address string) error {
	return a.Mail.Allow(ctx, mailguard.PlatformScope, address)
}

func (a PlatformAccounts) ChargeStepUp(ctx context.Context, accountID uuid.UUID) error {
	return a.StepUp.ChargeStepUp(ctx, loginguard.PlatformScope, accountID.String())
}

func (a PlatformAccounts) ClearStepUp(ctx context.Context, accountID uuid.UUID) {
	a.StepUp.ClearStepUp(ctx, loginguard.PlatformScope, accountID.String())
}

func (PlatformAccounts) DeleteEmailChanges(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error {
	return q.DeletePlatformUserEmailChangeTokensByUserID(ctx, accountID)
}

func (PlatformAccounts) CreateEmailChange(ctx context.Context, q dbmodels.Querier, change NewEmailChange) error {
	_, err := q.CreatePlatformUserEmailChangeToken(ctx, dbmodels.CreatePlatformUserEmailChangeTokenParams{
		ID:                    change.ID,
		PlatformUserID:        change.AccountID,
		CurrentEmail:          change.CurrentEmail,
		NewEmail:              change.NewEmail,
		CurrentEmailTokenHash: change.CurrentEmailTokenHash,
		NewEmailTokenHash:     change.NewEmailTokenHash,
		ExpiresAt:             change.ExpiresAt,
	})
	return err
}

func (PlatformAccounts) EmailChangeByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (EmailChange, Side, error) {
	row, err := q.GetPlatformUserEmailChangeTokenByHash(ctx, tokenHash)
	if err != nil {
		return EmailChange{}, "", err
	}
	return EmailChange{
		ID:                    row.ID,
		AccountID:             row.PlatformUserID,
		CurrentEmail:          row.CurrentEmail,
		NewEmail:              row.NewEmail,
		CurrentEmailConfirmed: row.CurrentEmailConfirmedAt.Valid,
		NewEmailConfirmed:     row.NewEmailConfirmedAt.Valid,
		ExpiresAt:             row.ExpiresAt,
		Completed:             row.CompletedAt.Valid,
	}, Side(row.MatchedTarget), nil
}

func (PlatformAccounts) MarkEmailChangeConfirmed(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID, side Side) error {
	if side == SideCurrentEmail {
		return q.MarkPlatformUserEmailChangeCurrentEmailConfirmed(ctx, changeID)
	}
	return q.MarkPlatformUserEmailChangeNewEmailConfirmed(ctx, changeID)
}

func (PlatformAccounts) LockEmailChange(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) (EmailChange, error) {
	row, err := q.LockPlatformUserEmailChangeToken(ctx, changeID)
	if err != nil {
		return EmailChange{}, err
	}
	return EmailChange{ID: row.ID, ExpiresAt: row.ExpiresAt, Completed: row.CompletedAt.Valid}, nil
}

func (PlatformAccounts) SetEmail(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, address string) error {
	_, err := q.UpdatePlatformUserEmailByID(ctx, dbmodels.UpdatePlatformUserEmailByIDParams{ID: accountID, Email: address})
	return err
}

func (PlatformAccounts) RevokePasswordResets(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) error {
	return q.DeletePlatformUserPasswordResetTokensByUserID(ctx, accountID)
}

func (PlatformAccounts) MarkEmailChangeCompleted(ctx context.Context, q dbmodels.Querier, changeID uuid.UUID) error {
	return q.MarkPlatformUserEmailChangeCompleted(ctx, changeID)
}

func (PlatformAccounts) PasswordResetByToken(ctx context.Context, q dbmodels.Querier, tokenHash string) (PasswordReset, error) {
	row, err := q.GetPlatformUserPasswordResetTokenByHash(ctx, tokenHash)
	if err != nil {
		return PasswordReset{}, err
	}
	return PasswordReset{ID: row.ID, AccountID: row.PlatformUserID, ExpiresAt: row.ExpiresAt, Completed: row.CompletedAt.Valid}, nil
}

func (PlatformAccounts) ClaimPasswordReset(ctx context.Context, q dbmodels.Querier, resetID uuid.UUID) (bool, error) {
	claimed, err := q.ClaimPlatformUserPasswordResetToken(ctx, resetID)
	return claimed > 0, err
}

func (PlatformAccounts) SetPassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error {
	_, err := q.UpdatePlatformUserPasswordHashByID(ctx, dbmodels.UpdatePlatformUserPasswordHashByIDParams{ID: accountID, PasswordHash: hash})
	return err
}

// ReplacePassword is SetPassword: an operator's row records no proof of the
// address for a reset to renew.
func (a PlatformAccounts) ReplacePassword(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID, hash string) error {
	return a.SetPassword(ctx, q, accountID, hash)
}

func (PlatformAccounts) BumpCredentialsVersion(ctx context.Context, q dbmodels.Querier, accountID uuid.UUID) (int32, error) {
	operator, err := q.BumpPlatformUserCredentialsVersion(ctx, accountID)
	return operator.CredentialsVersion, err
}
