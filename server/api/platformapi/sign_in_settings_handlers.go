package platformapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformsignin"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
)

func platformSignInSettingsToProto(config dbmodels.PlatformSignInConfig) *publiraplatformv1.PlatformSignInSettings {
	return &publiraplatformv1.PlatformSignInSettings{
		Google: &publiraplatformv1.PlatformGoogleSignInClient{
			ClientId:         config.GoogleClientID.String,
			HasClientSecret:  config.GoogleClientSecretEncrypted.Valid,
			ClientSecretHint: config.GoogleClientSecretHint.String,
		},
		Microsoft: &publiraplatformv1.PlatformMicrosoftSignInClient{
			ClientId:         config.MicrosoftClientID.String,
			DirectoryId:      config.MicrosoftDirectoryID.String,
			HasClientSecret:  config.MicrosoftClientSecretEncrypted.Valid,
			ClientSecretHint: config.MicrosoftClientSecretHint.String,
		},
		Revision:               config.Revision,
		PasswordSignInDisabled: config.PasswordSignInDisabled,
		ProviderMfaAccepted:    config.ProviderMfaAccepted,
	}
}

func (s *platformServer) signInSettingsError(ctx context.Context, err error) error {
	if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
		return connectErr
	}
	switch {
	case errors.Is(err, platformsignin.ErrConflict):
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case errors.Is(err, platformsignin.ErrClientRequired):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSignInClientRequired)
	case errors.Is(err, platformsignin.ErrMfaClientRequired):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonProviderMfaClientRequired)
	case errors.Is(err, secretcrypto.ErrUnavailable):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSecretEncryptionUnavailable)
	}
	return s.internalDBError(ctx, "failed to access the platform sign-in settings", err)
}

func (s *platformServer) GetPlatformSignInSettings(
	ctx context.Context,
	_ *publiraplatformv1.GetPlatformSignInSettingsRequest,
) (*publiraplatformv1.GetPlatformSignInSettingsResponse, error) {
	config, err := platformsignin.Get(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, s.signInSettingsError(ctx, err)
	}
	return &publiraplatformv1.GetPlatformSignInSettingsResponse{Settings: platformSignInSettingsToProto(config)}, nil
}

func (s *platformServer) UpdatePlatformSignInSettings(
	ctx context.Context,
	req *publiraplatformv1.UpdatePlatformSignInSettingsRequest,
) (*publiraplatformv1.UpdatePlatformSignInSettingsResponse, error) {
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}
	params := platformsignin.SaveParams{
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
	saved, err := platformsignin.Save(ctx, s.db, s.logger, s.encryptor, actor, params)
	if err != nil {
		return nil, s.signInSettingsError(ctx, err)
	}
	return &publiraplatformv1.UpdatePlatformSignInSettingsResponse{Settings: platformSignInSettingsToProto(saved)}, nil
}
