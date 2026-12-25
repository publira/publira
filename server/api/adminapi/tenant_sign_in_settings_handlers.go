package adminapi

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
)

// tenantSignInRevalidateTags names the public tenant read, which answers the
// providers a reader can sign in with.
func tenantSignInRevalidateTags(tenantID string) []string {
	return []string{fmt.Sprintf("tenant:%s:site", strings.TrimSpace(tenantID))}
}

func tenantSignInSettingsToProto(cfg signin.Config) *publiraadminv1.TenantSignInSettings {
	return &publiraadminv1.TenantSignInSettings{
		Apple: &publiraadminv1.TenantAppleSignInSettings{
			Enabled:              cfg.Apple.Enabled,
			ServicesId:           cfg.Apple.ServicesID,
			TeamId:               cfg.Apple.TeamID,
			KeyId:                cfg.Apple.KeyID,
			PrivateKeyConfigured: cfg.Apple.PrivateKeyConfigured,
			PrivateKeyHint:       cfg.Apple.PrivateKeyHint,
			BundleIdentifier:     cfg.Apple.BundleIdentifier,
			Ready:                cfg.Apple.Ready,
		},
		Google: &publiraadminv1.TenantGoogleSignInSettings{
			Enabled:     cfg.Google.Enabled,
			WebClientId: cfg.Google.WebClientID,
			IosClientId: cfg.Google.IOSClientID,
			Ready:       cfg.Google.Ready,
		},
		Microsoft: &publiraadminv1.TenantMicrosoftSignInSettings{
			Enabled:                cfg.Microsoft.Enabled,
			ClientId:               cfg.Microsoft.ClientID,
			ClientSecretConfigured: cfg.Microsoft.ClientSecretConfigured,
			ClientSecretHint:       cfg.Microsoft.ClientSecretHint,
			Ready:                  cfg.Microsoft.Ready,
		},
	}
}

func mapSignInSettingsUpdateError(err error) error {
	switch {
	case errors.Is(err, signin.ErrInvalidServicesID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "apple.services_id")
	case errors.Is(err, signin.ErrInvalidTeamID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "apple.team_id")
	case errors.Is(err, signin.ErrInvalidKeyID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "apple.key_id")
	case errors.Is(err, signin.ErrInvalidPrivateKey), errors.Is(err, signin.ErrPrivateKeyRequired):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "apple.private_key")
	case errors.Is(err, secretupdate.ErrInvalidMode):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "apple.private_key_update_mode")
	case errors.Is(err, signin.ErrInvalidGoogleClientID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "google")
	case errors.Is(err, signin.ErrInvalidMicrosoftClientID), errors.Is(err, signin.ErrMicrosoftClientRequired):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "microsoft.client_id")
	case errors.Is(err, signin.ErrClientSecretRequired):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "microsoft.client_secret")
	case errors.Is(err, signin.ErrInvalidClientSecretMode):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "microsoft.client_secret_update_mode")
	case errors.Is(err, signin.ErrAppleCredentialsRequired),
		errors.Is(err, signin.ErrGoogleClientRequired):
		return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	default:
		return nil
	}
}

func (s *adminServer) GetTenantSignInSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantSignInSettingsRequest,
) (*publiraadminv1.GetTenantSignInSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	cfg, err := signin.NewSettings(s.queriesFor(ctx), s.encryptor).Get(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantSignInSettingsResponse{Settings: tenantSignInSettingsToProto(cfg)}, nil
}

func (s *adminServer) UpdateTenantSignInSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantSignInSettingsRequest,
) (*publiraadminv1.UpdateTenantSignInSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	apple := req.GetApple()
	google := req.GetGoogle()
	input := signin.UpdateInput{
		Apple: signin.AppleUpdate{
			Enabled:              apple.GetEnabled(),
			ServicesID:           apple.GetServicesId(),
			TeamID:               apple.GetTeamId(),
			KeyID:                apple.GetKeyId(),
			PrivateKey:           apple.GetPrivateKey(),
			PrivateKeyUpdateMode: secretupdate.Mode(apple.GetPrivateKeyUpdateMode()),
		},
		Google: signin.GoogleUpdate{
			Enabled:     google.GetEnabled(),
			WebClientID: google.GetWebClientId(),
			IOSClientID: google.GetIosClientId(),
		},
	}
	if microsoft := req.GetMicrosoft(); microsoft != nil {
		input.Microsoft = &signin.MicrosoftUpdate{
			Enabled:                microsoft.GetEnabled(),
			ClientID:               microsoft.GetClientId(),
			ClientSecret:           microsoft.GetClientSecret(),
			ClientSecretUpdateMode: secretupdate.Mode(microsoft.GetClientSecretUpdateMode()),
		}
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant sign-in settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The console signs staff in with these clients too, so the save may not
	// take the last one from a console that takes no password.
	if err := consolesignin.Lock(ctx, txq, tenant.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock the console sign-in for the tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	cfg, changed, err := signin.NewSettings(txq, s.encryptor).Update(ctx, tenant.ID, input)
	if err != nil {
		if mapped := mapSignInSettingsUpdateError(err); mapped != nil {
			return nil, mapped
		}
		return nil, s.internalDBError(ctx, "failed to update tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	if !changed {
		return &publiraadminv1.UpdateTenantSignInSettingsResponse{Settings: tenantSignInSettingsToProto(cfg)}, nil
	}
	if err := consolesignin.KeepAClient(ctx, txq, tenant.ID); err != nil {
		if errors.Is(err, consolesignin.ErrClientRequired) {
			return nil, signInClientRequiredError(err)
		}
		return nil, s.internalDBError(ctx, "failed to check the clients the console signs in with", err, "tenant_id", tenant.ID.String())
	}
	if err := auditlog.WriteTenant(ctx, txq, s.logger, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: session.User.ID,
		ActorRole:   session.Role,
		Action:      signin.ActionSettingsUpdated,
		TargetType:  "tenant_sign_in_settings",
		TargetID:    tenant.PublicID,
		Outcome:     auditlog.OutcomeSuccess,
		Reason:      signInSettingsAuditReason(input),
		ClientIP:    clientip.FromContext(ctx),
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to audit tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	owed, err := s.reval.Record(ctx, txq, tenant.ID, tenantSignInRevalidateTags(tenant.ID.String()))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	s.reval.Send(ctx, owed)
	return &publiraadminv1.UpdateTenantSignInSettingsResponse{Settings: tenantSignInSettingsToProto(cfg)}, nil
}

// signInSettingsAuditReason names what the update left enabled and what it did
// to each secret, and never a value.
func signInSettingsAuditReason(input signin.UpdateInput) string {
	parts := []string{
		fmt.Sprintf("apple.enabled=%t", input.Apple.Enabled),
		fmt.Sprintf("google.enabled=%t", input.Google.Enabled),
	}
	switch input.Apple.PrivateKeyUpdateMode {
	case secretupdate.Replace:
		parts = append(parts, "apple.private_key=replaced")
	case secretupdate.Clear:
		parts = append(parts, "apple.private_key=cleared")
	}
	if input.Microsoft != nil {
		parts = append(parts, fmt.Sprintf("microsoft.enabled=%t", input.Microsoft.Enabled))
		switch input.Microsoft.ClientSecretUpdateMode {
		case secretupdate.Replace:
			parts = append(parts, "microsoft.client_secret=replaced")
		case secretupdate.Clear:
			parts = append(parts, "microsoft.client_secret=cleared")
		}
	}
	return strings.Join(parts, ", ")
}
