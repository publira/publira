package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenanttz"
)

// The reader's auth mail. Every event carries the tenant whose storefront the
// account belongs to: the link points at that tenant's domain, and the language
// and SMTP settings the mail goes out with are the tenant's own.
const (
	EventTypeReaderEmailVerificationEmail       = "reader_email_verification_email"
	EventTypeReaderEmailChangeConfirmationEmail = "reader_email_change_confirmation_email"
	EventTypeReaderEmailChangedNoticeEmail      = "reader_email_changed_notice_email"
	EventTypeReaderPasswordResetEmail           = "reader_password_reset_email"
	EventTypeReaderPasswordChangedNoticeEmail   = "reader_password_changed_notice_email"
	EventTypeReaderSignupAttemptNoticeEmail     = "reader_signup_attempt_notice_email"
	// EventTypeReaderSignInMethodChangedNoticeEmail tells the account's address
	// that a passkey was added or removed, or a provider unlinked.
	EventTypeReaderSignInMethodChangedNoticeEmail = "reader_sign_in_method_changed_notice_email"
	// EventTypeReaderMfaChangedNoticeEmail tells the account's address that
	// its multi-factor authentication was turned on, turned off, or removed by staff,
	// or its recovery codes regenerated.
	EventTypeReaderMfaChangedNoticeEmail = "reader_mfa_changed_notice_email"
	// EventTypeReaderAccountDeletedNoticeEmail tells the address an account held
	// that its reader deleted it.
	EventTypeReaderAccountDeletedNoticeEmail = "reader_account_deleted_notice_email"
)

// The changes a ReaderSignInMethodChangedNoticeEmailPayload reports. Each is
// the template's change value as it is, and picks the copy the mail reads.
const (
	SignInMethodPasskeyAdded     = "passkey_added"
	SignInMethodPasskeyRemoved   = "passkey_removed"
	SignInMethodIdentityUnlinked = "identity_unlinked"
)

// ReaderEmailVerificationEmailPayload names the verification row the mail is
// about and carries the link's secret, which is the one thing the row cannot
// give back — it stores the hash alone.
type ReaderEmailVerificationEmailPayload struct {
	TenantID string `json:"tenant_id"`
	TokenID  string `json:"token_id"`
	Token    string `json:"token"`
}

// ReaderEmailChangeConfirmationEmailPayload is one event per address to
// confirm. Which side it addresses comes from the token the payload carries,
// since a change request writes one token hash per side.
type ReaderEmailChangeConfirmationEmailPayload struct {
	TenantID string `json:"tenant_id"`
	TokenID  string `json:"token_id"`
	Token    string `json:"token"`
}

// ReaderEmailChangedNoticeEmailPayload names the completed change request. The
// notice announces an address that is already stored, so it needs no token.
type ReaderEmailChangedNoticeEmailPayload struct {
	TenantID string `json:"tenant_id"`
	TokenID  string `json:"token_id"`
}

// ReaderEmailChangedNoticeEmailIdempotencyKey is the outbox key of the notice
// that a reader's email change completed. It names the change request, whose
// row the notice reads both addresses from, which is also how the purge of
// those rows finds a notice still owed.
func ReaderEmailChangedNoticeEmailIdempotencyKey(tokenID uuid.UUID) string {
	return EventTypeReaderEmailChangedNoticeEmail + ":" + tokenID.String()
}

// ReaderPasswordResetEmailPayload names the reset row and carries the link's
// secret, as the verification payload does.
type ReaderPasswordResetEmailPayload struct {
	TenantID string `json:"tenant_id"`
	TokenID  string `json:"token_id"`
	Token    string `json:"token"`
}

// ReaderPasswordChangedNoticeEmailPayload names the account whose password was
// changed. The change writes no token row, so the reader's own row is all the
// notice points at.
type ReaderPasswordChangedNoticeEmailPayload struct {
	TenantID string `json:"tenant_id"`
	UserID   string `json:"user_id"`
}

// ReaderSignInMethodChangedNoticeEmailPayload names the account a way to sign
// in was added to or taken from, and which change it was. The passkey or link
// the change is about may be gone by the time the mail goes out, so the
// payload carries everything the mail says about it.
type ReaderSignInMethodChangedNoticeEmailPayload struct {
	TenantID string `json:"tenant_id"`
	UserID   string `json:"user_id"`
	// Change is one of the SignInMethod values.
	Change string `json:"change"`
	// Provider is the signin provider unlinked, empty for a passkey.
	Provider string `json:"provider,omitempty"`
}

// ReaderMfaChangedNoticeEmailPayload names the account whose second factor
// changed, what changed, and when, as [AdminMfaChangedNoticeEmailPayload] does
// for a console account.
type ReaderMfaChangedNoticeEmailPayload struct {
	TenantID  string `json:"tenant_id"`
	UserID    string `json:"user_id"`
	Change    string `json:"change"`
	ChangedAt string `json:"changed_at"`
}

// NewReaderMfaChangedNoticeEmailPayload is the notice that change was made to
// userID's second factor at changedAt. Every change is a notice of its own, so
// its event is queued without an idempotency key.
func NewReaderMfaChangedNoticeEmailPayload(tenantID, userID uuid.UUID, change mfaflow.Change, changedAt time.Time) ReaderMfaChangedNoticeEmailPayload {
	return ReaderMfaChangedNoticeEmailPayload{
		TenantID:  tenantID.String(),
		UserID:    userID.String(),
		Change:    string(change),
		ChangedAt: changedAt.UTC().Format(time.RFC3339Nano),
	}
}

// ReaderSignupAttemptNoticeEmailPayload names the account a sign-up tried to
// reuse. The attempt stores nothing, so the reader's own row is all the notice
// points at and there is no token to carry.
type ReaderSignupAttemptNoticeEmailPayload struct {
	TenantID string `json:"tenant_id"`
	UserID   string `json:"user_id"`
	// Email is the address the sign-up typed, which the notice is sent to. It
	// reaches the account's inbox but may carry a sub-address tag the account's
	// own address does not. An event queued before the field existed has none
	// and goes to the account's address.
	Email string `json:"email,omitempty"`
}

// ReaderAccountDeletedNoticeEmailPayload carries everything the notice says,
// because the account's row is gone by the time the mail goes out. Email is
// dropped once the event finishes, so that the event does not keep the address
// of a deleted account.
type ReaderAccountDeletedNoticeEmailPayload struct {
	TenantID  string `json:"tenant_id"`
	UserID    string `json:"user_id"`
	Email     string `json:"email"`
	DeletedAt string `json:"deleted_at"`
}

// QueueReaderAccountDeletedNoticeEmail queues, in the transaction that deletes
// the account, the notice to the address it held.
func QueueReaderAccountDeletedNoticeEmail(ctx context.Context, queries *dbmodels.Queries, account dbmodels.User, deletedAt time.Time) error {
	_, err := outboxevent.Queue(ctx, queries, outboxevent.Event{
		Type:     EventTypeReaderAccountDeletedNoticeEmail,
		TenantID: uuid.NullUUID{UUID: account.TenantID, Valid: true},
		Payload: ReaderAccountDeletedNoticeEmailPayload{
			TenantID:  account.TenantID.String(),
			UserID:    account.ID.String(),
			Email:     account.Email,
			DeletedAt: deletedAt.UTC().Format(time.RFC3339Nano),
		},
		IdempotencyKey: EventTypeReaderAccountDeletedNoticeEmail + ":" + account.ID.String(),
	})
	return err
}

// NewReaderEmailVerificationEmailHandler sends a new reader the link that
// activates their account. A verification row that is gone, already used, or
// expired is a sign-up this event no longer speaks for, and the event is
// dropped rather than delivered.
func NewReaderEmailVerificationEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader email verification email"); err != nil {
			return err
		}
		var payload ReaderEmailVerificationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader email verification email payload: %w", err))
		}
		tenantID, tokenID, err := tenantAuthEventIDs(event, payload.TenantID, payload.TokenID)
		if err != nil {
			return Permanent(err)
		}
		if strings.TrimSpace(payload.Token) == "" {
			return Permanent(errors.New("reader email verification email payload has an empty token"))
		}

		verification, err := queries.GetUserEmailVerificationTokenByHashForTenant(ctx, dbmodels.GetUserEmailVerificationTokenByHashForTenantParams{
			TenantID:  tenantID,
			TokenHash: auth.HashToken(payload.Token),
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader email verification token: %w", err)
		}
		if verification.ID != tokenID {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_id_mismatch")
			return nil
		}
		if verification.UsedAt.Valid {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_used")
			return nil
		}
		if !verification.ExpiresAt.After(time.Now()) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_expired")
			return nil
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: verification.UserID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, verification.UserID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		verifyURL, err := tenantSiteTokenURL(cfg.TenantURLScheme, delivery.tenant, "/verify", payload.Token)
		if err != nil {
			return fmt.Errorf("build reader email verification url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, reader.Email, readerEmailVerificationEmailRequest(delivery, verification.ExpiresAt, verifyURL))
	}
}

func readerEmailVerificationEmailRequest(delivery tenantDelivery, expiresAt time.Time, verifyURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_email_verification",
		Locale:   delivery.locale,
		Data: map[string]any{
			"expires_at":  expiresAt.UTC().Format(time.RFC3339Nano),
			"tenant_name": delivery.tenantName,
			"verify_url":  verifyURL,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewReaderEmailChangeConfirmationEmailHandler sends one side of an address
// change its confirmation link. The stored token hashes decide which side, so a
// mail can never invite the wrong address to confirm.
func NewReaderEmailChangeConfirmationEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader email change confirmation email"); err != nil {
			return err
		}
		var payload ReaderEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader email change confirmation email payload: %w", err))
		}
		tenantID, tokenID, err := tenantAuthEventIDs(event, payload.TenantID, payload.TokenID)
		if err != nil {
			return Permanent(err)
		}
		if strings.TrimSpace(payload.Token) == "" {
			return Permanent(errors.New("reader email change confirmation email payload has an empty token"))
		}

		changeToken, err := queries.GetUserEmailChangeTokenByHashForTenant(ctx, dbmodels.GetUserEmailChangeTokenByHashForTenantParams{
			TenantID:              tenantID,
			CurrentEmailTokenHash: auth.HashToken(payload.Token),
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader email change token: %w", err)
		}
		if changeToken.ID != tokenID {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_id_mismatch")
			return nil
		}
		if changeToken.CompletedAt.Valid {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_completed")
			return nil
		}
		if !changeToken.ExpiresAt.After(time.Now()) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_expired")
			return nil
		}
		recipient := changeToken.CurrentEmail
		if changeToken.MatchedTarget == "new_email" {
			recipient = changeToken.NewEmail
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		confirmURL, err := tenantSiteTokenURL(cfg.TenantURLScheme, delivery.tenant, "/confirm-email", payload.Token)
		if err != nil {
			return fmt.Errorf("build reader email change confirmation url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, recipient, readerEmailChangeConfirmationEmailRequest(delivery, emailChangeConfirmation{
			currentEmail:  changeToken.CurrentEmail,
			newEmail:      changeToken.NewEmail,
			recipientKind: changeToken.MatchedTarget,
			expiresAt:     changeToken.ExpiresAt,
		}, confirmURL))
	}
}

func readerEmailChangeConfirmationEmailRequest(delivery tenantDelivery, change emailChangeConfirmation, confirmURL string) emailrenderer.Request {
	data := change.data(confirmURL)
	data["tenant_name"] = delivery.tenantName
	return emailrenderer.Request{
		Template: "reader_email_change_confirmation",
		Locale:   delivery.locale,
		Data:     data,
		TimeZone: delivery.timeZone,
	}
}

// NewReaderEmailChangedNoticeEmailHandler tells the previous address that the
// change went through. The completed request row holds both addresses, so the
// notice names what was actually stored rather than what was asked for.
func NewReaderEmailChangedNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader email changed notice email"); err != nil {
			return err
		}
		var payload ReaderEmailChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader email changed notice email payload: %w", err))
		}
		tenantID, tokenID, err := tenantAuthEventIDs(event, payload.TenantID, payload.TokenID)
		if err != nil {
			return Permanent(err)
		}

		changeToken, err := queries.GetUserEmailChangeTokenByIDForTenant(ctx, dbmodels.GetUserEmailChangeTokenByIDForTenantParams{
			TenantID: tenantID,
			ID:       tokenID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader email change token: %w", err)
		}
		// The event is written in the transaction that completes the change, so
		// an incomplete row means the payload names something else entirely.
		if !changeToken.CompletedAt.Valid {
			return Permanent(fmt.Errorf("reader email change request %s is not completed", tokenID))
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}

		return deliverEmail(ctx, cfg, delivery.settings, changeToken.CurrentEmail, readerEmailChangedNoticeEmailRequest(delivery, changeToken.CurrentEmail, changeToken.NewEmail))
	}
}

func readerEmailChangedNoticeEmailRequest(delivery tenantDelivery, previousEmail, newEmail string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_email_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"new_email":      newEmail,
			"previous_email": previousEmail,
			"tenant_name":    delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewReaderPasswordResetEmailHandler sends the reader's password reset link. A
// token row that is gone, completed, or expired is a request this event no
// longer speaks for, and the event is dropped rather than delivered.
func NewReaderPasswordResetEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader password reset email"); err != nil {
			return err
		}
		var payload ReaderPasswordResetEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader password reset email payload: %w", err))
		}
		tenantID, tokenID, err := tenantAuthEventIDs(event, payload.TenantID, payload.TokenID)
		if err != nil {
			return Permanent(err)
		}
		if strings.TrimSpace(payload.Token) == "" {
			return Permanent(errors.New("reader password reset email payload has an empty token"))
		}

		resetToken, err := queries.GetUserPasswordResetTokenByHashForTenant(ctx, dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
			TenantID:  tenantID,
			TokenHash: auth.HashToken(payload.Token),
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader password reset token: %w", err)
		}
		if resetToken.ID != tokenID {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_id_mismatch")
			return nil
		}
		if resetToken.CompletedAt.Valid {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_completed")
			return nil
		}
		if !resetToken.ExpiresAt.After(time.Now()) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_expired")
			return nil
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: resetToken.UserID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, resetToken.UserID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		resetURL, err := tenantSiteTokenURL(cfg.TenantURLScheme, delivery.tenant, "/confirm-password", payload.Token)
		if err != nil {
			return fmt.Errorf("build reader password reset url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, reader.Email, readerPasswordResetEmailRequest(delivery, resetToken.ExpiresAt, resetURL))
	}
}

func readerPasswordResetEmailRequest(delivery tenantDelivery, expiresAt time.Time, resetURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_password_reset",
		Locale:   delivery.locale,
		Data: map[string]any{
			"expires_at":  expiresAt.UTC().Format(time.RFC3339Nano),
			"reset_url":   resetURL,
			"tenant_name": delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewReaderPasswordChangedNoticeEmailHandler tells a reader that the password
// on their account was changed. A change made by someone who got hold of the
// old password leaves the reader locked out and told nothing, so this mail is
// the one report of it, and the link it carries is the reset form — the way
// back in for the owner of the mailbox, and no help to whoever made the change.
func NewReaderPasswordChangedNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader password changed notice email"); err != nil {
			return err
		}
		var payload ReaderPasswordChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader password changed notice email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		readerID, err := uuid.Parse(payload.UserID)
		if err != nil {
			return Permanent(fmt.Errorf("%s payload has an invalid user_id", event.EventType))
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: readerID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, readerID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		resetURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, "/reset-password")
		if err != nil {
			return fmt.Errorf("build reader password reset url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, reader.Email, readerPasswordChangedNoticeEmailRequest(delivery, reader.Email, resetURL))
	}
}

func readerPasswordChangedNoticeEmailRequest(delivery tenantDelivery, email, resetURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_password_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"email":       email,
			"reset_url":   resetURL,
			"tenant_name": delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewReaderSignInMethodChangedNoticeEmailHandler tells a reader that a way to
// sign in to their account was added or taken away. Whoever holds a session
// can take those steps with the account's password or one of its other ways
// in, so the mail is the report of a change the owner did not make: a passkey
// added is a way in that outlives a password change, and a provider unlinked
// may be the owner's only one. The link it carries is the storefront's
// security settings, where both can be put right after signing in.
func NewReaderSignInMethodChangedNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader sign-in method changed notice email"); err != nil {
			return err
		}
		var payload ReaderSignInMethodChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader sign-in method changed notice email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		readerID, err := uuid.Parse(payload.UserID)
		if err != nil {
			return Permanent(fmt.Errorf("%s payload has an invalid user_id", event.EventType))
		}
		var providerName string
		switch payload.Change {
		case SignInMethodPasskeyAdded, SignInMethodPasskeyRemoved:
		case SignInMethodIdentityUnlinked:
			providerName = signInProviderName(payload.Provider)
			if providerName == "" {
				return Unrecognized(fmt.Errorf("%s payload has an unknown provider %q", event.EventType, payload.Provider))
			}
		default:
			return Unrecognized(fmt.Errorf("%s payload has an unknown change %q", event.EventType, payload.Change))
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: readerID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, readerID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		settingsURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, securitySettingsPath)
		if err != nil {
			return fmt.Errorf("build reader security settings url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, reader.Email, readerSignInMethodChangedNoticeEmailRequest(delivery, payload.Change, providerName, reader.Email, settingsURL))
	}
}

// readerSignInMethodChangedNoticeEmailRequest names the provider for an
// unlinked identity, and is given the empty string for a passkey, which has
// none.
func readerSignInMethodChangedNoticeEmailRequest(delivery tenantDelivery, change, providerName, email, settingsURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_sign_in_method_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"change":        change,
			"email":         email,
			"provider_name": providerName,
			"settings_url":  settingsURL,
			"tenant_name":   delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// readerMfaChanges are the changes a reader is told of. The site's passkeys
// are no second factor and have a notice of their own.
var readerMfaChanges = []mfaflow.Change{
	mfaflow.ChangeTotpEnabled,
	mfaflow.ChangeTotpDisabled,
	mfaflow.ChangeRecoveryCodesRegenerated,
	mfaflow.ChangeRemovedByStaff,
}

// NewReaderMfaChangedNoticeEmailHandler tells a reader that their multi-factor
// authentication changed. Someone who got into the account can turn it on with an
// authenticator of their own and lock the owner out, and staff can be talked
// into removing it, so the mail is the owner's report of a change they did not
// make.
func NewReaderMfaChangedNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader mfa changed notice email"); err != nil {
			return err
		}
		var payload ReaderMfaChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader mfa changed notice email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		readerID, change, changedAt, err := decodeMfaChange(event, payload.UserID, payload.Change, payload.ChangedAt, readerMfaChanges)
		if err != nil {
			return err
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: readerID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, readerID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		settingsURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, securitySettingsPath)
		if err != nil {
			return fmt.Errorf("build reader security settings url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, reader.Email, readerMfaChangedNoticeEmailRequest(delivery, change, changedAt, reader.Email, settingsURL))
	}
}

func readerMfaChangedNoticeEmailRequest(delivery tenantDelivery, change mfaflow.Change, changedAt time.Time, email, settingsURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_mfa_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"change":       string(change),
			"changed_at":   changedAt.UTC().Format(time.RFC3339Nano),
			"email":        email,
			"settings_url": settingsURL,
			"tenant_name":  delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// securitySettingsPath is the storefront page that lists a reader's passkeys
// and linked providers, and holds their multi-factor authentication.
const securitySettingsPath = "/settings/security"

// signInProviderName is the provider's own name, the same in every locale, for
// a signin provider value, and empty for one this install does not offer.
func signInProviderName(provider string) string {
	switch provider {
	case signin.ProviderApple:
		return "Apple"
	case signin.ProviderGoogle:
		return "Google"
	case signin.ProviderMicrosoft:
		return "Microsoft"
	default:
		return ""
	}
}

// NewReaderSignupAttemptNoticeEmailHandler tells a reader that a sign-up was
// attempted with their address. The sign-up itself is answered as though the
// address were free, so this mail is the only report the attempt produces, and
// it carries no link that acts on the account — only the page that leads back
// into the account the reader already has.
func NewReaderSignupAttemptNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader signup attempt notice email"); err != nil {
			return err
		}
		var payload ReaderSignupAttemptNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader signup attempt notice email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		readerID, err := uuid.Parse(payload.UserID)
		if err != nil {
			return Permanent(fmt.Errorf("%s payload has an invalid user_id", event.EventType))
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		reader, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: readerID})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, readerID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reader: %w", err)
		}
		// Which way back in the notice offers is the account's state at the
		// moment it goes out. A reset sets a password an unconfirmed account
		// still cannot sign in with, so the one page that helps there is the
		// resend form; both are pages the recipient has to fill in themselves,
		// which is what keeps the attempt from reaching the account.
		accountState, actionPath := "confirmed", "/reset-password"
		if !reader.EmailVerifiedAt.Valid {
			accountState, actionPath = "unconfirmed", "/resend-verification"
		}
		actionURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, actionPath)
		if err != nil {
			return fmt.Errorf("build reader signup attempt notice url: %w", err)
		}

		recipient := reader.Email
		if payload.Email != "" {
			// An account that moved to another inbox since the attempt no longer
			// holds the address typed, and the notice would tell whoever does
			// now where the account went.
			if emailaddress.Canonical(payload.Email) != emailaddress.Canonical(reader.Email) {
				logDroppedEvent(ctx, cfg.Logger, event, "", "email_moved")
				return nil
			}
			recipient = payload.Email
		}
		// The body names the address the mail goes to, never the account's own
		// when the two differ: a mail domain that does not deliver tags to one
		// inbox makes the recipient someone else, who must not learn the address
		// the account was opened with.
		return deliverEmail(ctx, cfg, delivery.settings, recipient, readerSignupAttemptNoticeEmailRequest(delivery, accountState, actionURL, recipient))
	}
}

func readerSignupAttemptNoticeEmailRequest(delivery tenantDelivery, accountState, actionURL, email string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_signup_attempt_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"account_state": accountState,
			"action_url":    actionURL,
			"email":         email,
			"tenant_name":   delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewReaderAccountDeletedNoticeEmailHandler tells the address an account held
// that the account was deleted. Whoever holds a session and one way to confirm
// it can delete the account, and its owner has no account left to find that out
// from, so the link the mail carries is the contact form, which needs none.
func NewReaderAccountDeletedNoticeEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("reader account deleted notice email"); err != nil {
			return err
		}
		var payload ReaderAccountDeletedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode reader account deleted notice email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		if strings.TrimSpace(payload.Email) == "" {
			return Permanent(fmt.Errorf("%s payload has an empty email", event.EventType))
		}
		deletedAt, err := time.Parse(time.RFC3339Nano, payload.DeletedAt)
		if err != nil {
			return Permanent(fmt.Errorf("%s payload has an invalid deleted_at: %w", event.EventType, err))
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		contactURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, "/contact")
		if err != nil {
			return fmt.Errorf("build reader contact url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, payload.Email, readerAccountDeletedNoticeEmailRequest(delivery, deletedAt, contactURL))
	}
}

func readerAccountDeletedNoticeEmailRequest(delivery tenantDelivery, deletedAt time.Time, contactURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_account_deleted_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"contact_url": contactURL,
			"deleted_at":  deletedAt.UTC().Format(time.RFC3339Nano),
			"tenant_name": delivery.tenantName,
		},
		TimeZone: delivery.timeZone,
	}
}

// tenantAuthEventIDs checks what every tenant-scoped auth event shares, the
// reader's and the admin console's alike: the tenant the row belongs to is named
// by both the event and its payload — the table's own check constraint requires
// them to agree — and its token_id points at a row the handler can reload.
func tenantAuthEventIDs(event dbmodels.OutboxEvent, tenantID, tokenID string) (uuid.UUID, uuid.UUID, error) {
	parsedTenant, err := eventTenant(event, tenantID)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	parsedToken, err := uuid.Parse(tokenID)
	if err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("%s payload has an invalid token_id", event.EventType)
	}
	return parsedTenant, parsedToken, nil
}

// mailTenant is what every tenant-scoped mail is written with beyond its own
// row: the tenant the link points into, the name it is branded with, and the
// language and zone the mail is written in.
type mailTenant struct {
	locale     string
	tenant     dbmodels.Tenant
	tenantName string
	timeZone   string
}

// tenantDelivery is a [mailTenant] with where to hand the message to.
type tenantDelivery struct {
	mailTenant
	settings emailsettings.SMTPSettings
}

// resolveTenantDelivery reads the locale before the SMTP settings on purpose. A
// tenant locale no catalog covers will not start rendering after a retry, and an
// SMTP outage must not disguise it as a failure that can.
func resolveTenantDelivery(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	encryptor secretcrypto.SecretManager,
) (tenantDelivery, error) {
	tenant, err := resolveMailTenant(ctx, queries, tenantID)
	if err != nil {
		return tenantDelivery{}, err
	}
	return tenant.withSMTPSettings(ctx, queries, encryptor)
}

// resolveMailTenant is the half of resolveTenantDelivery that comes before the
// SMTP settings, for a handler with work to do or a reason to stop in between.
// Such a handler finishes with [mailTenant.withSMTPSettings].
func resolveMailTenant(ctx context.Context, queries *dbmodels.Queries, tenantID uuid.UUID) (mailTenant, error) {
	tenant, err := queries.GetTenantByID(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return mailTenant{}, Permanent(fmt.Errorf("tenant %s no longer exists", tenantID))
	}
	if err != nil {
		return mailTenant{}, fmt.Errorf("load tenant: %w", err)
	}
	tenantLocale, err := locale.Resolve(tenant.DefaultLocale)
	if err != nil {
		return mailTenant{}, Permanent(fmt.Errorf("resolve default locale of tenant %s: %w", tenantID, err))
	}
	return mailTenant{
		locale:     tenantLocale,
		tenant:     tenant,
		tenantName: tenantDisplayName(tenant.Name),
		timeZone:   tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, queries)),
	}, nil
}

func (t mailTenant) withSMTPSettings(
	ctx context.Context,
	queries *dbmodels.Queries,
	encryptor secretcrypto.SecretManager,
) (tenantDelivery, error) {
	settings, err := resolveSMTPSettings(ctx, queries, t.tenant, encryptor)
	if err != nil {
		return tenantDelivery{}, fmt.Errorf("resolve smtp settings: %w", err)
	}
	return tenantDelivery{mailTenant: t, settings: settings}, nil
}

// tenantDisplayName is the name a tenant's mail is branded with. A tenant that
// has none yet is branded as the product it runs on, so the mail still says
// who it is from.
func tenantDisplayName(name string) string {
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		return trimmed
	}
	return "Publira"
}

// tenantSiteURL builds a link into the tenant's own storefront. The worker runs
// outside the request that produced the event, so the origin comes from the
// tenant's configured domain rather than from an incoming Host header. A
// tenant without one fails the mail for good.
func tenantSiteURL(scheme tenantorigin.Scheme, tenant dbmodels.Tenant, path string) (string, error) {
	origin, err := scheme.Site(tenant)
	if err != nil {
		return "", Permanent(err)
	}
	return origin.JoinPath(path).String(), nil
}

// tenantSiteTokenURL is the same link carrying the secret the mail exists to
// deliver, which the database stores only as a hash.
func tenantSiteTokenURL(scheme tenantorigin.Scheme, tenant dbmodels.Tenant, path, token string) (string, error) {
	base, err := tenantSiteURL(scheme, tenant, path)
	if err != nil {
		return "", err
	}
	return base + "?token=" + url.QueryEscape(token), nil
}
