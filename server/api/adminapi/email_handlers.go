package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantsmtp"
)

func tenantEmailSettingsToProto(config dbmodels.TenantSmtpConfig) *publiraadminv1.TenantEmailSettings {
	settings := &publiraadminv1.TenantEmailSettings{
		SmtpOverrideEnabled: config.SmtpOverrideEnabled,
		HasPassword:         config.PasswordEncrypted.Valid && strings.TrimSpace(config.PasswordEncrypted.String) != "",
		Revision:            config.Revision,
	}
	if config.Host.Valid {
		settings.Host = config.Host.String
	}
	if config.Port.Valid {
		settings.Port = config.Port.Int32
	}
	if config.Username.Valid {
		settings.Username = config.Username.String
	}
	if config.Encryption.Valid {
		settings.Encryption = config.Encryption.String
	}
	if config.FromName.Valid {
		settings.FromName = config.FromName.String
	}
	if config.FromAddress.Valid {
		settings.FromAddress = config.FromAddress.String
	}
	if config.ReplyTo.Valid {
		settings.ReplyTo = config.ReplyTo.String
	}
	return settings
}

func tenantEmailSettingsFromTestRequest(req *publiraadminv1.SendTenantSmtpTestEmailRequest, password string) emailsettings.SMTPSettings {
	return emailsettings.SMTPSettings{
		Host:        req.Host,
		Port:        req.Port,
		Username:    req.Username,
		Password:    password,
		Encryption:  req.Encryption,
		FromName:    req.FromName,
		FromAddress: req.FromAddress,
		ReplyTo:     req.ReplyTo,
	}
}

func (s *adminServer) GetTenantEmailSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantEmailSettingsRequest,
) (*publiraadminv1.GetTenantEmailSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	config, err := s.queriesFor(ctx).GetTenantSMTPConfigByTenantID(ctx, tenant.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publiraadminv1.GetTenantEmailSettingsResponse{
				Settings: &publiraadminv1.TenantEmailSettings{},
			}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get tenant email settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantEmailSettingsResponse{
		Settings: tenantEmailSettingsToProto(config),
	}, nil
}

func (s *adminServer) UpdateTenantEmailSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantEmailSettingsRequest,
) (*publiraadminv1.UpdateTenantEmailSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	params := tenantsmtp.SaveParams{
		TenantID:        tenant.ID,
		OverrideEnabled: req.SmtpOverrideEnabled,
		Settings: emailsettings.SMTPSettings{
			Host:        req.Host,
			Port:        req.Port,
			Username:    req.Username,
			Encryption:  req.Encryption,
			FromName:    req.FromName,
			FromAddress: req.FromAddress,
			ReplyTo:     req.ReplyTo,
		},
		PasswordMode:     secretupdate.Mode(req.PasswordUpdateMode),
		Password:         req.Password,
		ExpectedRevision: req.ExpectedRevision,
	}
	// Validated before the transaction, so a form with a typo costs no write.
	if err := params.Validate(); err != nil {
		return nil, s.tenantEmailSettingsSaveError(ctx, tenant.ID, err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant email settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	saved, changed, err := tenantsmtp.Save(ctx, txq, s.encryptor, params)
	if err != nil {
		return nil, s.tenantEmailSettingsSaveError(ctx, tenant.ID, err)
	}
	if changed {
		if err := auditlog.WriteTenant(ctx, txq, s.logger, auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "tenant_email_settings_updated",
			TargetType:  "smtp_config",
			TargetID:    tenant.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			ClientIP:    clientip.FromContext(ctx),
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to audit tenant email settings", err, "tenant_id", tenant.ID.String())
		}
		if err := tx.Commit(); err != nil {
			return nil, s.internalDBError(ctx, "failed to commit tenant email settings", err, "tenant_id", tenant.ID.String())
		}
	}

	return &publiraadminv1.UpdateTenantEmailSettingsResponse{
		Settings: tenantEmailSettingsToProto(saved),
	}, nil
}

// tenantEmailSettingsSaveError maps what tenantsmtp refuses to this API's
// codes: the caller's mistake as invalid_argument naming its field, a save
// over a newer one and a server without the encryption keys as
// failed_precondition, and anything else as internal.
func (s *adminServer) tenantEmailSettingsSaveError(ctx context.Context, tenantID uuid.UUID, err error) error {
	if fieldErr := tenantSMTPFieldError(err); fieldErr != nil {
		return fieldErr
	}
	switch {
	case errors.Is(err, tenantsmtp.ErrConflict):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantSettingsChanged)
	case errors.Is(err, emailsettings.ErrSecretManagerUnavailable):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("smtp password encryption is not configured"), rpcerrors.ReasonSecretEncryptionUnavailable)
	}
	return s.internalError(ctx, "failed to save tenant email settings", err, "tenant_id", tenantID.String())
}

// GetTenantEmailSender answers the from address resolveSMTPSettings in
// internal/outbox sends the tenant's mail with: the tenant's own while its
// override is on, and the platform relay's otherwise. The relay's address is
// read through a query of its own, because that column is all of
// platform_smtp_config the admin database role is granted.
func (s *adminServer) GetTenantEmailSender(
	ctx context.Context,
	req *publiraadminv1.GetTenantEmailSenderRequest,
) (*publiraadminv1.GetTenantEmailSenderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	config, found, err := s.loadTenantSMTPConfigByID(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}
	if found && config.SmtpOverrideEnabled {
		return &publiraadminv1.GetTenantEmailSenderResponse{
			FromAddress: config.FromAddress.String,
		}, nil
	}

	fromAddress, err := s.queriesFor(ctx).GetPlatformSMTPFromAddress(ctx)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to get platform smtp from address", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantEmailSenderResponse{
		FromAddress: fromAddress,
	}, nil
}

func (s *adminServer) SendTenantSmtpTestEmail(
	ctx context.Context,
	req *publiraadminv1.SendTenantSmtpTestEmailRequest,
) (*publiraadminv1.SendTenantSmtpTestEmailResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	if s.tester == nil {
		return nil, connect.NewError(connect.CodeInternal, "smtp tester is unavailable")
	}

	recipientEmail, err := emailsettings.ResolveRecipient(int32(req.RecipientType), req.RecipientEmail, sessionCtx.User.Email)
	if err != nil {
		field := "recipient_type"
		if int32(req.RecipientType) == emailsettings.TestRecipientTypeCustom {
			field = "recipient_email"
		}
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, field)
	}

	settings, err := s.resolveTenantSMTPSettingsForTest(ctx, tenant, req)
	if err != nil {
		return nil, err
	}

	release, ok := s.smtpTests.acquire(tenant.ID)
	if !ok {
		return nil, rpcerrors.NewRateLimitedError(ctx, 0)
	}
	defer release()

	if err := s.tester.SendTestEmail(ctx, settings, recipientEmail); err != nil {
		reason := internalsmtp.TestFailureReason(err)
		s.recorderFor(ctx).RecordTenant(ctx, auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "tenant_smtp_test_email_sent",
			TargetType:  "smtp_config",
			TargetID:    tenant.PublicID,
			Outcome:     auditlog.OutcomeFailure,
			Reason:      reason,
			ClientIP:    clientip.FromContext(ctx),
		})
		return nil, rpcerrors.NewErrorInfoError(
			connect.CodeFailedPrecondition,
			errors.New("smtp connection test failed"),
			reason,
		)
	}

	s.recorderFor(ctx).RecordTenant(ctx, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "tenant_smtp_test_email_sent",
		TargetType:  "smtp_config",
		TargetID:    tenant.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	})

	return &publiraadminv1.SendTenantSmtpTestEmailResponse{
		RecipientEmail: recipientEmail,
	}, nil
}

func (s *adminServer) loadTenantSMTPConfigByID(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantSmtpConfig, bool, error) {
	config, err := s.queriesFor(ctx).GetTenantSMTPConfigByTenantID(ctx, tenantID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.TenantSmtpConfig{}, false, nil
		}
		return dbmodels.TenantSmtpConfig{}, false, s.internalDBError(ctx, "failed to get tenant smtp config", err, "tenant_id", tenantID.String())
	}
	return config, true, nil
}

// resolveTenantSMTPSettingsForTest answers with the settings the test message
// goes out over, which are always the tenant's own. A tenant that overrides
// nothing has nothing here to test: its mail leaves over the platform relay,
// whose settings the platform console owns and tests through
// SendPlatformSmtpTestEmail. Reading them here would mean the admin database
// role could read the platform SMTP credentials, and that role serves every
// tenant console request. An empty sender name is filled in the way the
// outbox fills it, so the test message arrives under the name real mail does.
func (s *adminServer) resolveTenantSMTPSettingsForTest(ctx context.Context, tenant dbmodels.Tenant, req *publiraadminv1.SendTenantSmtpTestEmailRequest) (emailsettings.SMTPSettings, error) {
	if !req.SmtpOverrideEnabled {
		return emailsettings.SMTPSettings{}, rpcerrors.NewFieldViolationError(
			connect.CodeFailedPrecondition,
			errors.New("the smtp connection test needs this tenant's own smtp settings"),
			"smtp_override_enabled",
		)
	}

	existing, _, err := s.loadTenantSMTPConfigByID(ctx, tenant.ID)
	if err != nil {
		return emailsettings.SMTPSettings{}, err
	}
	stated := tenantEmailSettingsFromTestRequest(req, "")
	password, err := emailsettings.ResolvePasswordForTest(stated, tenantsmtp.SavedServer(existing), existing.PasswordEncrypted.String, secretupdate.Mode(req.PasswordUpdateMode), req.Password, s.encryptor, secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposeTenantSMTPPassword))
	if err != nil {
		return emailsettings.SMTPSettings{}, tenantSMTPTestPasswordError(err)
	}
	stated.Password = password
	settings := emailsettings.WithTenantFromName(stated, tenant.Name)
	if err := emailsettings.Validate(settings, true); err != nil {
		if fieldErr := tenantSMTPFieldError(err); fieldErr != nil {
			return emailsettings.SMTPSettings{}, fieldErr
		}
		return emailsettings.SMTPSettings{}, s.internalError(ctx, "failed to validate SMTP test settings", err, "tenant_id", tenant.ID.String())
	}
	return settings, nil
}

func tenantSMTPFieldError(err error) *connect.Error {
	switch {
	case errors.Is(err, emailsettings.ErrServerChanged):
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, emailsettings.FieldPassword, rpcerrors.FieldReasonSMTPPasswordServerChanged)
	case errors.Is(err, emailsettings.ErrUsernameWithoutEncryption):
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, emailsettings.FieldEncryption, rpcerrors.FieldReasonSMTPUsernameRequiresTLS)
	}
	return rpcerrors.FromFieldError(err)
}

func tenantSMTPTestPasswordError(err error) *connect.Error {
	if fieldErr := tenantSMTPFieldError(err); fieldErr != nil {
		return fieldErr
	}
	switch {
	case errors.Is(err, emailsettings.ErrSecretManagerUnavailable):
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, err, rpcerrors.ReasonSecretEncryptionUnavailable)
	case errors.Is(err, secretupdate.ErrInvalidMode):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, tenantsmtp.FieldPasswordUpdateMode)
	case errors.Is(err, emailsettings.ErrPasswordRequired):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, emailsettings.FieldPassword)
	default:
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, emailsettings.FieldPassword, rpcerrors.FieldReasonSMTPStoredPasswordUnavailable)
	}
}

func nullableString(value string) sql.NullString {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: trimmed, Valid: true}
}
