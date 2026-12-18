package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// The platform console's own auth mail. These events carry no tenant_id: the
// platform operator belongs to no tenant, so the handlers resolve the platform
// SMTP settings and the platform default locale and time zone.
const (
	EventTypePlatformPasswordResetEmail           = "platform_password_reset_email"
	EventTypePlatformEmailChangeConfirmationEmail = "platform_email_change_confirmation_email"
	EventTypePlatformEmailChangedNoticeEmail      = "platform_email_changed_notice_email"
	EventTypePlatformPasswordChangedNoticeEmail   = "platform_password_changed_notice_email"
	EventTypePlatformOperatorRoleGrantedEmail     = "platform_operator_role_granted_email"
	EventTypePlatformMfaChangedNoticeEmail        = "platform_mfa_changed_notice_email"
)

// PlatformPasswordLinkOperatorAdded is the purpose of the password link mailed
// to an operator whose account a Super admin just created. The account starts
// with a password nobody is told, so the link is how its first password is set:
// it is issued, expires, and is consumed exactly as a reset link is, and only
// the mail around it says why it came.
const PlatformPasswordLinkOperatorAdded = "operator_added"

// PlatformAppURLEnv names the address operators open the Platform Console at,
// which the links in its mail are built on.
const PlatformAppURLEnv = "PUBLIRA_PLATFORM_APP_URL"

// DevelopmentPlatformAppURL is the Platform Console's address in the local
// development stack, which [PlatformAppURLFromEnv] answers when
// [PlatformAppURLEnv] is unset.
const DevelopmentPlatformAppURL = "http://platform.localhost:3080"

// platformUserStatusActive is the platform_users status of an account that can
// sign in; a suspended or an inactive one cannot.
const platformUserStatusActive = "active"

// PlatformPasswordResetEmailPayload names the token row the mail is about and
// carries the link's secret, which is the one thing the row cannot give back.
type PlatformPasswordResetEmailPayload struct {
	TokenID string `json:"token_id"`
	Token   string `json:"token"`
	// Purpose picks the mail, as PlatformPasswordResetRequestPayload.Purpose
	// does: empty for a reset.
	Purpose string `json:"purpose,omitempty"`
}

// PlatformEmailChangeConfirmationEmailPayload is one event per address to
// confirm. Which side it addresses comes from the token the payload carries,
// since a change request writes one token hash per side.
type PlatformEmailChangeConfirmationEmailPayload struct {
	TokenID string `json:"token_id"`
	Token   string `json:"token"`
}

// PlatformEmailChangedNoticeEmailPayload names the completed change request.
// The notice announces an address that is already stored, so it needs no token.
type PlatformEmailChangedNoticeEmailPayload struct {
	TokenID string `json:"token_id"`
}

// PlatformEmailChangedNoticeEmailIdempotencyKey is the outbox key of the notice
// that an operator's email change completed, keyed like
// [ReaderEmailChangedNoticeEmailIdempotencyKey] and for the same reason.
func PlatformEmailChangedNoticeEmailIdempotencyKey(tokenID uuid.UUID) string {
	return EventTypePlatformEmailChangedNoticeEmail + ":" + tokenID.String()
}

// PlatformPasswordChangedNoticeEmailPayload names the operator whose password
// a reset link set, as [AdminPasswordChangedNoticeEmailPayload] does for a
// tenant console account.
type PlatformPasswordChangedNoticeEmailPayload struct {
	PlatformUserID string `json:"platform_user_id"`
}

// PlatformPasswordChangedNoticeEmailIdempotencyKey is the outbox key of the
// notice that a reset link set platformUserID's password, keyed as
// [AdminPasswordChangedNoticeEmailIdempotencyKey] keys a tenant one.
func PlatformPasswordChangedNoticeEmailIdempotencyKey(platformUserID uuid.UUID, credentialsVersion int32) string {
	return fmt.Sprintf("%s:%s:%d", EventTypePlatformPasswordChangedNoticeEmail, platformUserID, credentialsVersion)
}

// PlatformOperatorRoleGrantedEmailPayload names the platform user a Super admin
// gave a role to when the address already had an account. That account has a
// password of its own, so the mail carries no link that sets one.
type PlatformOperatorRoleGrantedEmailPayload struct {
	PlatformUserID string `json:"platform_user_id"`
}

// PlatformMfaChangedNoticeEmailPayload names the operator whose second factor
// changed, what changed, and when, as AdminMfaChangedNoticeEmailPayload does
// for a tenant console account.
type PlatformMfaChangedNoticeEmailPayload struct {
	PlatformUserID string `json:"platform_user_id"`
	Change         string `json:"change"`
	ChangedAt      string `json:"changed_at"`
}

// PlatformMfaChangedNoticeEmailEvent is the payload and the idempotency key of
// the notice that change was made to platformUserID's second factor at
// changedAt, keyed as AdminMfaChangedNoticeEmailEvent keys a tenant one.
func PlatformMfaChangedNoticeEmailEvent(platformUserID uuid.UUID, change mfaflow.Change, changedAt time.Time) ([]byte, string, error) {
	payload, err := json.Marshal(PlatformMfaChangedNoticeEmailPayload{
		PlatformUserID: platformUserID.String(),
		Change:         string(change),
		ChangedAt:      changedAt.UTC().Format(time.RFC3339Nano),
	})
	if err != nil {
		return nil, "", fmt.Errorf("marshal %s payload: %w", EventTypePlatformMfaChangedNoticeEmail, err)
	}
	key, err := uuid.NewV7()
	if err != nil {
		return nil, "", fmt.Errorf("generate %s key: %w", EventTypePlatformMfaChangedNoticeEmail, err)
	}
	return payload, EventTypePlatformMfaChangedNoticeEmail + ":" + key.String(), nil
}

// NewPlatformPasswordResetEmailHandler sends the platform operator's password
// link: a reset, or the first password of an account just added. A token row
// that is gone, completed, or expired is a request this event no longer speaks
// for, and the event is dropped rather than delivered.
func NewPlatformPasswordResetEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform password reset email"); err != nil {
			return err
		}
		payload, tokenID, err := decodePlatformPasswordResetEmailPayload(event)
		if err != nil {
			return Permanent(err)
		}

		resetToken, err := queries.GetPlatformUserPasswordResetTokenByHash(ctx, auth.HashToken(payload.Token))
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform password reset token: %w", err)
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

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		operator, err := queries.GetPlatformUserByID(ctx, resetToken.PlatformUserID)
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, resetToken.PlatformUserID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform user: %w", err)
		}
		// A reset was asked for by whoever holds the address, so it goes out
		// whatever the account's status. The mail to an added operator says the
		// account is ready to use, which stops being true once it is suspended
		// or deactivated.
		if payload.Purpose == PlatformPasswordLinkOperatorAdded && operator.Status != platformUserStatusActive {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "operator_not_active")
			return nil
		}
		resetURL, err := cfg.platformConsoleURL("/confirm-password", payload.Token)
		if err != nil {
			return fmt.Errorf("build platform password reset url: %w", err)
		}
		return deliverEmail(ctx, cfg, delivery.settings, operator.Email, platformPasswordLinkEmailRequest(delivery, payload.Purpose, resetToken.ExpiresAt, resetURL))
	}
}

// platformPasswordLinkEmailRequest words a password link by what it is for: a
// reset the operator asked for, or the first password of an account a Super
// admin added.
func platformPasswordLinkEmailRequest(delivery platformDelivery, purpose string, expiresAt time.Time, resetURL string) emailrenderer.Request {
	request := emailrenderer.Request{
		Template: "platform_console_password_reset",
		Locale:   delivery.locale,
		Data: map[string]any{
			"expires_at": expiresAt.UTC().Format(time.RFC3339Nano),
			"reset_url":  resetURL,
		},
		TimeZone: delivery.timeZone,
	}
	if purpose == PlatformPasswordLinkOperatorAdded {
		request.Template = "platform_console_operator_added"
		request.Data = map[string]any{
			"expires_at":       expiresAt.UTC().Format(time.RFC3339Nano),
			"set_password_url": resetURL,
		}
	}
	return request
}

// NewPlatformOperatorRoleGrantedEmailHandler tells a platform user who already
// had an account that a Super admin gave it a role, so they can now sign in to
// the console with the password they have.
func NewPlatformOperatorRoleGrantedEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform operator role granted email"); err != nil {
			return err
		}
		userID, err := decodePlatformOperatorRoleGrantedEmailPayload(event)
		if err != nil {
			return Permanent(err)
		}

		operator, err := queries.GetPlatformUserByID(ctx, userID)
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, userID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform user: %w", err)
		}
		// The mail says the account can sign in. A role is only ever replaced,
		// never taken away, so the account's status is what can make that
		// untrue between the grant and the delivery.
		if operator.Status != platformUserStatusActive {
			logDroppedEvent(ctx, cfg.Logger, event, userID.String(), "operator_not_active")
			return nil
		}

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		signInURL, err := cfg.platformConsoleURL("/login", "")
		if err != nil {
			return fmt.Errorf("build platform sign-in url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, operator.Email, platformOperatorRoleGrantedEmailRequest(delivery, signInURL))
	}
}

func platformOperatorRoleGrantedEmailRequest(delivery platformDelivery, signInURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "platform_console_operator_role_granted",
		Locale:   delivery.locale,
		Data: map[string]any{
			"sign_in_url": signInURL,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewPlatformEmailChangeConfirmationEmailHandler sends one side of an address
// change its confirmation link. The stored token hashes decide which side, so a
// mail can never invite the wrong address to confirm.
func NewPlatformEmailChangeConfirmationEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform email change confirmation email"); err != nil {
			return err
		}
		payload, tokenID, err := decodePlatformEmailChangeConfirmationEmailPayload(event)
		if err != nil {
			return Permanent(err)
		}

		changeToken, err := queries.GetPlatformUserEmailChangeTokenByHash(ctx, auth.HashToken(payload.Token))
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform email change token: %w", err)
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

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		confirmURL, err := cfg.platformConsoleURL("/confirm-email", payload.Token)
		if err != nil {
			return fmt.Errorf("build platform email change confirmation url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, recipient, platformEmailChangeConfirmationEmailRequest(delivery, emailChangeConfirmation{
			currentEmail:  changeToken.CurrentEmail,
			newEmail:      changeToken.NewEmail,
			recipientKind: changeToken.MatchedTarget,
			expiresAt:     changeToken.ExpiresAt,
		}, confirmURL))
	}
}

func platformEmailChangeConfirmationEmailRequest(delivery platformDelivery, change emailChangeConfirmation, confirmURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "platform_console_email_change_confirmation",
		Locale:   delivery.locale,
		Data:     change.data(confirmURL),
		TimeZone: delivery.timeZone,
	}
}

// NewPlatformEmailChangedNoticeEmailHandler tells the previous address that the
// change went through. The completed request row holds both addresses, so the
// notice names what was actually stored rather than what was asked for.
func NewPlatformEmailChangedNoticeEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform email changed notice email"); err != nil {
			return err
		}
		tokenID, err := decodePlatformEmailChangedNoticeEmailPayload(event)
		if err != nil {
			return Permanent(err)
		}

		changeToken, err := queries.GetPlatformUserEmailChangeTokenByID(ctx, tokenID)
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, tokenID.String(), "token_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform email change token: %w", err)
		}
		// The event is written in the transaction that completes the change, so
		// an incomplete row means the payload names something else entirely.
		if !changeToken.CompletedAt.Valid {
			return Permanent(fmt.Errorf("platform email change request %s is not completed", tokenID))
		}

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}

		return deliverEmail(ctx, cfg, delivery.settings, changeToken.CurrentEmail, platformEmailChangedNoticeEmailRequest(delivery, changeToken.CurrentEmail, changeToken.NewEmail))
	}
}

func platformEmailChangedNoticeEmailRequest(delivery platformDelivery, previousEmail, newEmail string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "platform_console_email_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"new_email":      newEmail,
			"previous_email": previousEmail,
		},
		TimeZone: delivery.timeZone,
	}
}

// NewPlatformPasswordChangedNoticeEmailHandler tells an operator that a reset
// link set the password on their account, for the reason
// [NewAdminPasswordChangedNoticeEmailHandler] tells a member of staff, at the
// address the account holds when the mail goes out, whatever its status.
func NewPlatformPasswordChangedNoticeEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform password changed notice email"); err != nil {
			return err
		}
		var payload PlatformPasswordChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode platform password changed notice email payload: %w", err))
		}
		if event.TenantID.Valid {
			return Permanent(fmt.Errorf("%s event belongs to no tenant but names %s", event.EventType, event.TenantID.UUID))
		}
		userID, err := uuid.Parse(payload.PlatformUserID)
		if err != nil {
			return Permanent(fmt.Errorf("%s payload has an invalid platform_user_id", event.EventType))
		}

		operator, err := queries.GetPlatformUserByID(ctx, userID)
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, userID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform user: %w", err)
		}

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		resetURL, err := cfg.platformConsoleURL("/reset-password", "")
		if err != nil {
			return fmt.Errorf("build platform password reset url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, operator.Email, platformPasswordChangedNoticeEmailRequest(delivery, operator.Email, resetURL))
	}
}

func platformPasswordChangedNoticeEmailRequest(delivery platformDelivery, email, resetURL string) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "platform_console_password_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"email":     email,
			"reset_url": resetURL,
		},
		TimeZone: delivery.timeZone,
	}
}

// platformMfaChanges are the changes an operator is told of. An operator holds
// no passkeys.
var platformMfaChanges = []mfaflow.Change{
	mfaflow.ChangeTotpEnabled,
	mfaflow.ChangeTotpDisabled,
	mfaflow.ChangeRecoveryCodesRegenerated,
}

// NewPlatformMfaChangedNoticeEmailHandler tells an operator that their
// authenticator app or recovery codes changed, at the address the account
// holds when the mail goes out, whatever its status: the warning is for
// whoever holds the address either way.
func NewPlatformMfaChangedNoticeEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("platform mfa changed notice email"); err != nil {
			return err
		}
		var payload PlatformMfaChangedNoticeEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode platform mfa changed notice email payload: %w", err))
		}
		if event.TenantID.Valid {
			return Permanent(fmt.Errorf("%s event names a tenant", event.EventType))
		}
		userID, change, changedAt, err := decodeMfaChange(event, payload.PlatformUserID, payload.Change, payload.ChangedAt, platformMfaChanges)
		if err != nil {
			return Permanent(err)
		}

		operator, err := queries.GetPlatformUserByID(ctx, userID)
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, userID.String(), "user_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load platform user: %w", err)
		}

		delivery, err := resolvePlatformDelivery(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}

		return deliverEmail(ctx, cfg, delivery.settings, operator.Email, platformMfaChangedNoticeEmailRequest(delivery, change, changedAt))
	}
}

func platformMfaChangedNoticeEmailRequest(delivery platformDelivery, change mfaflow.Change, changedAt time.Time) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "platform_console_mfa_changed_notice",
		Locale:   delivery.locale,
		Data: map[string]any{
			"change":     string(change),
			"changed_at": changedAt.UTC().Format(time.RFC3339Nano),
		},
		TimeZone: delivery.timeZone,
	}
}

func decodePlatformPasswordResetEmailPayload(event dbmodels.OutboxEvent) (PlatformPasswordResetEmailPayload, uuid.UUID, error) {
	var payload PlatformPasswordResetEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return payload, uuid.Nil, fmt.Errorf("decode platform password reset email payload: %w", err)
	}
	tokenID, err := platformAuthEventTokenID(event, payload.TokenID)
	if err != nil {
		return payload, uuid.Nil, err
	}
	if strings.TrimSpace(payload.Token) == "" {
		return payload, uuid.Nil, errors.New("platform password reset email payload has an empty token")
	}
	if err := checkPlatformPasswordLinkPurpose(event, payload.Purpose); err != nil {
		return payload, uuid.Nil, err
	}
	return payload, tokenID, nil
}

// checkPlatformPasswordLinkPurpose refuses a purpose this worker has no mail
// for, rather than sending such a link in a reset mail nobody asked for.
func checkPlatformPasswordLinkPurpose(event dbmodels.OutboxEvent, purpose string) error {
	switch purpose {
	case "", PlatformPasswordLinkOperatorAdded:
		return nil
	default:
		return fmt.Errorf("%s payload has an unknown purpose %q", event.EventType, purpose)
	}
}

func decodePlatformOperatorRoleGrantedEmailPayload(event dbmodels.OutboxEvent) (uuid.UUID, error) {
	var payload PlatformOperatorRoleGrantedEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, fmt.Errorf("decode platform operator role granted email payload: %w", err)
	}
	if event.TenantID.Valid {
		return uuid.Nil, fmt.Errorf("%s event belongs to no tenant but names %s", event.EventType, event.TenantID.UUID)
	}
	userID, err := uuid.Parse(payload.PlatformUserID)
	if err != nil {
		return uuid.Nil, fmt.Errorf("%s payload has an invalid platform_user_id", event.EventType)
	}
	return userID, nil
}

func decodePlatformEmailChangeConfirmationEmailPayload(event dbmodels.OutboxEvent) (PlatformEmailChangeConfirmationEmailPayload, uuid.UUID, error) {
	var payload PlatformEmailChangeConfirmationEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return payload, uuid.Nil, fmt.Errorf("decode platform email change confirmation email payload: %w", err)
	}
	tokenID, err := platformAuthEventTokenID(event, payload.TokenID)
	if err != nil {
		return payload, uuid.Nil, err
	}
	if strings.TrimSpace(payload.Token) == "" {
		return payload, uuid.Nil, errors.New("platform email change confirmation email payload has an empty token")
	}
	return payload, tokenID, nil
}

func decodePlatformEmailChangedNoticeEmailPayload(event dbmodels.OutboxEvent) (uuid.UUID, error) {
	var payload PlatformEmailChangedNoticeEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, fmt.Errorf("decode platform email changed notice email payload: %w", err)
	}
	return platformAuthEventTokenID(event, payload.TokenID)
}

// platformAuthEventTokenID checks what every platform auth event shares: it
// names no tenant, and its token_id points at a row the handler can reload.
func platformAuthEventTokenID(event dbmodels.OutboxEvent, tokenID string) (uuid.UUID, error) {
	if event.TenantID.Valid {
		return uuid.Nil, fmt.Errorf("%s event belongs to no tenant but names %s", event.EventType, event.TenantID.UUID)
	}
	parsed, err := uuid.Parse(tokenID)
	if err != nil {
		return uuid.Nil, fmt.Errorf("%s payload has an invalid token_id", event.EventType)
	}
	return parsed, nil
}

// platformDelivery is what every platform auth mail needs beyond its own row:
// the language and zone the platform console is configured in, and where to
// hand the message to.
type platformDelivery struct {
	locale   string
	settings emailsettings.SMTPSettings
	timeZone string
}

// resolvePlatformDelivery reads the locale before the SMTP settings on purpose.
// A platform default locale no catalog covers will not start rendering after a
// retry, and an SMTP outage must not disguise it as a failure that can.
func resolvePlatformDelivery(
	ctx context.Context,
	queries *dbmodels.Queries,
	encryptor emailsettings.SecretManager,
) (platformDelivery, error) {
	timeZone, platformLocale, err := platformconfig.Defaults(ctx, queries)
	if err != nil {
		if errors.Is(err, locale.ErrUnresolved) {
			return platformDelivery{}, Permanent(fmt.Errorf("resolve platform default locale: %w", err))
		}
		return platformDelivery{}, err
	}
	settings, err := resolvePlatformSMTPSettings(ctx, queries, encryptor)
	if err != nil {
		return platformDelivery{}, fmt.Errorf("resolve platform smtp settings: %w", err)
	}
	return platformDelivery{locale: platformLocale, settings: settings, timeZone: timeZone}, nil
}

// resolvePlatformSMTPSettings is the platform-only half of resolveSMTPSettings:
// mail that belongs to no tenant can never be sent through a tenant override.
// It classifies its failures the same way.
func resolvePlatformSMTPSettings(
	ctx context.Context,
	queries *dbmodels.Queries,
	encryptor emailsettings.SecretManager,
) (emailsettings.SMTPSettings, error) {
	config, err := queries.GetPlatformSMTPConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return emailsettings.SMTPSettings{}, Blocked(errors.New("the platform's smtp settings are not saved"))
	}
	if err != nil {
		return emailsettings.SMTPSettings{}, err
	}
	password, err := emailsettings.DecryptPassword(config.PasswordEncrypted, encryptor, secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword))
	if err != nil {
		return emailsettings.SMTPSettings{}, Blocked(fmt.Errorf("open the platform's smtp password: %w", err))
	}
	settings := platformSMTPSettings(config, password)
	if err := emailsettings.Validate(settings, true); err != nil {
		return emailsettings.SMTPSettings{}, Blocked(fmt.Errorf("the platform's smtp settings: %w", err))
	}
	return settings, nil
}

// PlatformAppURLFromEnv reads [PlatformAppURLEnv] once, when the worker
// starts, so a value no link can be built on stops it there rather than
// failing every Platform Console mail. set reports whether the variable was
// set: unset answers [DevelopmentPlatformAppURL], which only the local
// development stack serves, and the caller is the one to say so.
func PlatformAppURLFromEnv() (_ *url.URL, set bool, _ error) {
	raw := strings.TrimSpace(os.Getenv(PlatformAppURLEnv))
	if raw == "" {
		parsed, err := url.Parse(DevelopmentPlatformAppURL)
		return parsed, false, err
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, true, fmt.Errorf("%s: %w", PlatformAppURLEnv, err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, true, fmt.Errorf("%s must be an http or https URL, not %q", PlatformAppURLEnv, raw)
	}
	if parsed.Host == "" {
		return nil, true, fmt.Errorf("%s names no host: %q", PlatformAppURLEnv, raw)
	}
	return parsed, true, nil
}

// platformConsoleURL builds a link into the platform console, carrying token
// when there is one. The worker runs outside the request that produced the
// event, so the console's origin is the one it was started with rather than
// an incoming Host header.
func (cfg EmailHandlerConfig) platformConsoleURL(path, token string) (string, error) {
	if cfg.PlatformAppURL == nil {
		return "", Blocked(errors.New("the platform console url is not configured"))
	}
	target := cfg.PlatformAppURL.ResolveReference(&url.URL{Path: path})
	if token != "" {
		query := target.Query()
		query.Set("token", token)
		target.RawQuery = query.Encode()
	}
	return target.String(), nil
}
