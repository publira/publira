package adminapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
)

func tenantConsoleSignInSettingsToProto(config dbmodels.TenantConsoleSignInConfig) *publiraadminv1.TenantConsoleSignInSettings {
	return &publiraadminv1.TenantConsoleSignInSettings{
		Google: &publiraadminv1.TenantConsoleGoogleSignInClient{
			ClientId:               config.GoogleClientID.String,
			ClientSecretConfigured: config.GoogleClientSecretEncrypted.Valid,
			ClientSecretHint:       config.GoogleClientSecretHint.String,
		},
		Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClient{
			ClientId:               config.MicrosoftClientID.String,
			DirectoryId:            config.MicrosoftDirectoryID.String,
			ClientSecretConfigured: config.MicrosoftClientSecretEncrypted.Valid,
			ClientSecretHint:       config.MicrosoftClientSecretHint.String,
		},
		Revision:               config.Revision,
		PasswordSignInDisabled: config.PasswordSignInDisabled,
		ProviderMfaAccepted:    config.ProviderMfaAccepted,
	}
}

func signInClientRequiredError(err error) error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSignInClientRequired)
}

func (s *adminServer) GetTenantConsoleSignInSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantConsoleSignInSettingsRequest,
) (*publiraadminv1.GetTenantConsoleSignInSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	config, err := consolesignin.Get(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant console sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantConsoleSignInSettingsResponse{Settings: tenantConsoleSignInSettingsToProto(config)}, nil
}

func (s *adminServer) UpdateTenantConsoleSignInSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantConsoleSignInSettingsRequest,
) (*publiraadminv1.UpdateTenantConsoleSignInSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	params := consolesignin.SaveParams{
		TenantID:            tenant.ID,
		PasswordDisabled:    req.PasswordSignInDisabled,
		ProviderMfaAccepted: req.ProviderMfaAccepted,
		ExpectedRevision:    req.GetExpectedRevision(),
	}
	if google := req.GetGoogle(); google != nil {
		params.Google = &signin.ConsoleGoogleClient{
			ClientID:         google.GetClientId(),
			ClientSecretMode: secretupdate.Mode(google.GetClientSecretUpdateMode()),
			ClientSecret:     google.GetClientSecret(),
		}
	}
	if microsoft := req.GetMicrosoft(); microsoft != nil {
		params.Microsoft = &signin.ConsoleMicrosoftClient{
			ClientID:         microsoft.GetClientId(),
			DirectoryID:      microsoft.GetDirectoryId(),
			ClientSecretMode: secretupdate.Mode(microsoft.GetClientSecretUpdateMode()),
			ClientSecret:     microsoft.GetClientSecret(),
		}
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant console sign-in settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	saved, changes, err := consolesignin.Save(ctx, txq, s.encryptor, params)
	if err != nil {
		if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
			return nil, connectErr
		}
		switch {
		case errors.Is(err, consolesignin.ErrConflict):
			return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
		case errors.Is(err, consolesignin.ErrClientRequired):
			return nil, signInClientRequiredError(err)
		case errors.Is(err, consolesignin.ErrOwnClientRequired):
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonProviderMfaClientRequired)
		case errors.Is(err, secretcrypto.ErrUnavailable):
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSecretEncryptionUnavailable)
		}
		return nil, s.internalDBError(ctx, "failed to update tenant console sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	resp := &publiraadminv1.UpdateTenantConsoleSignInSettingsResponse{Settings: tenantConsoleSignInSettingsToProto(saved)}
	if len(changes) == 0 {
		return resp, nil
	}
	for _, change := range changes {
		if err := s.writeChangeAudit(ctx, txq, auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: session.User.ID,
			ActorRole:   session.Role,
			Action:      change.Action,
			TargetType:  "tenant_console_sign_in_settings",
			TargetID:    tenant.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			Reason:      change.Reason,
			ClientIP:    clientip.FromContext(ctx),
		}); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant console sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	return resp, nil
}
