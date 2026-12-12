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
	"github.com/publira/publira/server/internal/fielderr"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

func tenantEmailSettingsToProto(config dbmodels.TenantSmtpConfig) *publiraadminv1.TenantEmailSettings {
	settings := &publiraadminv1.TenantEmailSettings{
		SmtpOverrideEnabled: config.SmtpOverrideEnabled,
		HasPassword:         config.PasswordEncrypted.Valid && strings.TrimSpace(config.PasswordEncrypted.String) != "",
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

func tenantEmailSettingsFromUpdateRequest(req *publiraadminv1.UpdateTenantEmailSettingsRequest) emailsettings.SMTPSettings {
	return emailsettings.SMTPSettings{
		Host:        req.Host,
		Port:        req.Port,
		Username:    req.Username,
		Encryption:  req.Encryption,
		FromName:    req.FromName,
		FromAddress: req.FromAddress,
		ReplyTo:     req.ReplyTo,
	}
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

func mergeTenantSettingsWithExisting(settings emailsettings.SMTPSettings, config dbmodels.TenantSmtpConfig, found bool) emailsettings.SMTPSettings {
	if !found {
		return settings
	}
	if strings.TrimSpace(settings.Host) == "" && config.Host.Valid {
		settings.Host = config.Host.String
	}
	if settings.Port == 0 && config.Port.Valid {
		settings.Port = config.Port.Int32
	}
	if strings.TrimSpace(settings.Username) == "" && config.Username.Valid {
		settings.Username = config.Username.String
	}
	if strings.TrimSpace(settings.Encryption) == "" && config.Encryption.Valid {
		settings.Encryption = config.Encryption.String
	}
	if strings.TrimSpace(settings.FromName) == "" && config.FromName.Valid {
		settings.FromName = config.FromName.String
	}
	if strings.TrimSpace(settings.FromAddress) == "" && config.FromAddress.Valid {
		settings.FromAddress = config.FromAddress.String
	}
	if strings.TrimSpace(settings.ReplyTo) == "" && config.ReplyTo.Valid {
		settings.ReplyTo = config.ReplyTo.String
	}
	return settings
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

	existing, found, err := s.loadTenantSMTPConfigByID(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}
	settings := tenantEmailSettingsFromUpdateRequest(req)
	if req.SmtpOverrideEnabled {
		if err := emailsettings.Validate(settings, false); err != nil {
			return nil, tenantEmailSettingsError(err)
		}
	} else {
		settings = mergeTenantSettingsWithExisting(settings, existing, found)
	}
	// The stored password is kept beside the settings the row ends up holding,
	// so it stays with the server it was saved for whether or not the override
	// is on: one kept beside another host while the override is off would be
	// sent there once it is turned on.
	encryptedPassword, hasPassword, err := emailsettings.EncryptUpdatedPassword(settings, savedTenantSMTPSettings(existing), existing.PasswordEncrypted.String, secretupdate.Mode(req.PasswordUpdateMode), req.Password, s.encryptor, secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposeTenantSMTPPassword))
	if err != nil {
		return nil, tenantEmailSettingsError(err)
	}
	if req.SmtpOverrideEnabled {
		if err := requireCredentialsTogether(settings, hasPassword); err != nil {
			return nil, tenantEmailSettingsError(err)
		}
	} else {
		if emailsettings.HasAnyValue(settings, hasPassword) {
			if err := emailsettings.ValidateOptional(settings, hasPassword); err != nil {
				return nil, tenantEmailSettingsError(err)
			}
		}
	}

	normalized := emailsettings.Normalize(settings)
	updated, err := s.queriesFor(ctx).UpsertTenantSMTPConfig(ctx, dbmodels.UpsertTenantSMTPConfigParams{
		TenantID:            tenant.ID,
		SmtpOverrideEnabled: req.SmtpOverrideEnabled,
		Host:                nullableString(normalized.Host),
		Port:                nullableInt32(normalized.Port),
		Username:            nullableString(normalized.Username),
		PasswordEncrypted:   nullableString(encryptedPassword),
		Encryption:          nullableString(normalized.Encryption),
		FromName:            nullableString(normalized.FromName),
		FromAddress:         nullableString(normalized.FromAddress),
		ReplyTo:             nullableString(normalized.ReplyTo),
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to upsert tenant email settings", err, "tenant_id", tenant.ID.String())
	}

	s.recorderFor(ctx).RecordTenant(ctx, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "tenant_email_settings_updated",
		TargetType:  "smtp_config",
		TargetID:    tenant.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	})

	return &publiraadminv1.UpdateTenantEmailSettingsResponse{
		Settings: tenantEmailSettingsToProto(updated),
	}, nil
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
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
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
		return emailsettings.SMTPSettings{}, connect.NewError(
			connect.CodeFailedPrecondition,
			"the smtp connection test needs this tenant's own smtp settings",
		)
	}

	existing, _, err := s.loadTenantSMTPConfigByID(ctx, tenant.ID)
	if err != nil {
		return emailsettings.SMTPSettings{}, err
	}
	stated := tenantEmailSettingsFromTestRequest(req, "")
	password, err := emailsettings.ResolvePasswordForTest(stated, savedTenantSMTPSettings(existing), existing.PasswordEncrypted.String, secretupdate.Mode(req.PasswordUpdateMode), req.Password, s.encryptor, secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposeTenantSMTPPassword))
	if err != nil {
		return emailsettings.SMTPSettings{}, tenantEmailSettingsError(err)
	}
	stated.Password = password
	settings := emailsettings.WithTenantFromName(stated, tenant.Name)
	if err := emailsettings.Validate(settings, true); err != nil {
		return emailsettings.SMTPSettings{}, tenantEmailSettingsError(err)
	}
	return settings, nil
}

// savedTenantSMTPSettings names the server the password stored in config was
// saved for, and none when nothing is saved.
func savedTenantSMTPSettings(config dbmodels.TenantSmtpConfig) emailsettings.SMTPSettings {
	return emailsettings.SMTPSettings{
		Host:       config.Host.String,
		Port:       config.Port.Int32,
		Username:   config.Username.String,
		Encryption: config.Encryption.String,
	}
}

// requireCredentialsTogether refuses an override whose username and the
// password the row ends up holding, given or kept, do not come as a pair: an
// empty username is a relay that takes no credentials, and the sender
// authenticates exactly when one is saved.
func requireCredentialsTogether(settings emailsettings.SMTPSettings, hasPassword bool) error {
	username := emailsettings.Normalize(settings).Username
	switch {
	case username == "" && hasPassword:
		return &fielderr.Invalid{Field: emailsettings.FieldUsername, Err: emailsettings.ErrPasswordWithoutUsername}
	case username != "" && !hasPassword:
		return &fielderr.Invalid{Field: emailsettings.FieldPassword, Err: emailsettings.ErrPasswordRequired}
	}
	return nil
}

// tenantEmailSettingsError reports a refusal of the settings as
// invalid_argument, naming the field at fault when err names one.
func tenantEmailSettingsError(err error) error {
	if fieldErr := rpcerrors.FromFieldError(err); fieldErr != nil {
		return fieldErr
	}
	return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
}

func nullableInt32(value int32) sql.NullInt32 {
	if value == 0 {
		return sql.NullInt32{}
	}
	return sql.NullInt32{Int32: value, Valid: true}
}

func nullableString(value string) sql.NullString {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: trimmed, Valid: true}
}
