package platformapi

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformstorage"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/storagesettings"
)

var storageOperationProto = map[storagesettings.Operation]publiraplatformv1.PlatformStorageOperation{
	storagesettings.OperationPutObject:    publiraplatformv1.PlatformStorageOperation_PLATFORM_STORAGE_OPERATION_PUT_OBJECT,
	storagesettings.OperationGetObject:    publiraplatformv1.PlatformStorageOperation_PLATFORM_STORAGE_OPERATION_GET_OBJECT,
	storagesettings.OperationListObjects:  publiraplatformv1.PlatformStorageOperation_PLATFORM_STORAGE_OPERATION_LIST_OBJECTS,
	storagesettings.OperationDeleteObject: publiraplatformv1.PlatformStorageOperation_PLATFORM_STORAGE_OPERATION_DELETE_OBJECT,
}

var storageBackendProto = map[storagesettings.Backend]publiraplatformv1.PlatformStorageBackend{
	storagesettings.BackendS3:  publiraplatformv1.PlatformStorageBackend_PLATFORM_STORAGE_BACKEND_S3,
	storagesettings.BackendGCS: publiraplatformv1.PlatformStorageBackend_PLATFORM_STORAGE_BACKEND_GCS,
}

// storageBackendFromProto reads UNSPECIFIED as S3, which is what a client that
// predates the choice means, and a value it has no name for as itself, which
// storagesettings.Validate refuses.
func storageBackendFromProto(backend publiraplatformv1.PlatformStorageBackend) storagesettings.Backend {
	switch backend {
	case publiraplatformv1.PlatformStorageBackend_PLATFORM_STORAGE_BACKEND_UNSPECIFIED,
		publiraplatformv1.PlatformStorageBackend_PLATFORM_STORAGE_BACKEND_S3:
		return storagesettings.BackendS3
	case publiraplatformv1.PlatformStorageBackend_PLATFORM_STORAGE_BACKEND_GCS:
		return storagesettings.BackendGCS
	default:
		return storagesettings.Backend(backend.String())
	}
}

func platformStorageSettingsToProto(config dbmodels.PlatformStorageConfig) *publiraplatformv1.PlatformStorageSettings {
	stored := storagesettings.FromConfig(config)
	return &publiraplatformv1.PlatformStorageSettings{
		Backend:              storageBackendProto[stored.Settings.Backend],
		Bucket:               stored.Settings.Bucket,
		Region:               stored.Settings.Region,
		Endpoint:             stored.Settings.Endpoint,
		ForcePathStyle:       stored.Settings.ForcePathStyle,
		PublicBaseUrl:        stored.Settings.PublicBaseURL,
		AccessKeyId:          stored.AccessKeyID,
		HasSecretAccessKey:   stored.HasSecretAccessKey,
		HasServiceAccountKey: stored.HasServiceAccountKey,
		Revision:             stored.Revision,
	}
}

func platformStorageChecksToProto(checks []storagesettings.Check) []*publiraplatformv1.PlatformStorageCheck {
	converted := make([]*publiraplatformv1.PlatformStorageCheck, 0, len(checks))
	for _, check := range checks {
		converted = append(converted, &publiraplatformv1.PlatformStorageCheck{
			Operation: storageOperationProto[check.Operation],
			Succeeded: check.Succeeded(),
			Reason:    check.Reason,
		})
	}
	return converted
}

// storageRequest is what a save and a test state alike. The two carry the same
// fields, which is what lets an operator test exactly what the form would save.
type storageRequest interface {
	GetBackend() publiraplatformv1.PlatformStorageBackend
	GetBucket() string
	GetRegion() string
	GetEndpoint() string
	GetForcePathStyle() bool
	GetPublicBaseUrl() string
	GetAccessKeyId() string
	GetSecretAccessKeyUpdateMode() publiratypesv1.SecretUpdateMode
	GetSecretAccessKey() string
	GetServiceAccountKeyUpdateMode() publiratypesv1.SecretUpdateMode
	GetServiceAccountKey() string
}

func storageSettingsFromRequest(req storageRequest) storagesettings.Settings {
	return storagesettings.Normalize(storagesettings.Settings{
		Backend:        storageBackendFromProto(req.GetBackend()),
		Bucket:         req.GetBucket(),
		Region:         req.GetRegion(),
		Endpoint:       req.GetEndpoint(),
		ForcePathStyle: req.GetForcePathStyle(),
		PublicBaseURL:  req.GetPublicBaseUrl(),
	})
}

// storageSettingsError maps what platformstorage refuses to this API's codes,
// naming the request field when the refusal has one.
func (s *platformServer) storageSettingsError(ctx context.Context, err error) error {
	if errors.Is(err, platformstorage.ErrSecretManagerUnavailable) ||
		errors.Is(err, secretcrypto.ErrUnavailable) {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSecretEncryptionUnavailable)
	}
	if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
		return connectErr
	}
	if errors.Is(err, platformstorage.ErrConflict) {
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}
	return s.internalDBError(ctx, "failed to access platform storage config", err)
}

func (s *platformServer) GetPlatformStorageSettings(
	ctx context.Context,
	_ *publiraplatformv1.GetPlatformStorageSettingsRequest,
) (*publiraplatformv1.GetPlatformStorageSettingsResponse, error) {
	config, found, err := platformstorage.Get(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get platform storage config", err)
	}
	// Nothing saved is answered as the empty configuration at revision zero,
	// which is what a save states when it expects to create the row.
	settings := &publiraplatformv1.PlatformStorageSettings{}
	if found {
		settings = platformStorageSettingsToProto(config)
	}
	return &publiraplatformv1.GetPlatformStorageSettingsResponse{Settings: settings}, nil
}

func (s *platformServer) UpdatePlatformStorageSettings(
	ctx context.Context,
	req *publiraplatformv1.UpdatePlatformStorageSettingsRequest,
) (*publiraplatformv1.UpdatePlatformStorageSettingsResponse, error) {
	expectedRevision := req.GetExpectedRevision()
	params := platformstorage.SaveParams{
		Settings:              storageSettingsFromRequest(req),
		AccessKeyID:           req.GetAccessKeyId(),
		SecretMode:            secretupdate.Mode(req.GetSecretAccessKeyUpdateMode()),
		SecretAccessKey:       req.GetSecretAccessKey(),
		ServiceAccountKeyMode: secretupdate.Mode(req.GetServiceAccountKeyUpdateMode()),
		ServiceAccountKey:     req.GetServiceAccountKey(),
		ExpectedRevision:      &expectedRevision,
	}
	if err := params.Validate(); err != nil {
		return nil, s.storageSettingsError(ctx, err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	saved, err := platformstorage.Save(ctx, s.db, s.logger, s.encryptor, actor, params)
	if err != nil {
		return nil, s.storageSettingsError(ctx, err)
	}
	return &publiraplatformv1.UpdatePlatformStorageSettingsResponse{
		Settings: platformStorageSettingsToProto(saved),
	}, nil
}

func (s *platformServer) TestPlatformStorageConnection(
	ctx context.Context,
	req *publiraplatformv1.TestPlatformStorageConnectionRequest,
) (*publiraplatformv1.TestPlatformStorageConnectionResponse, error) {
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}
	if s.storageTester == nil {
		return nil, connect.NewError(connect.CodeInternal, "storage connection tester is unavailable")
	}

	tester := platformstorage.Tester{Encryptor: s.encryptor, Store: s.storageTester, Recorder: s.recorder}
	checks, err := tester.Test(ctx, s.queriesFor(ctx), actor, platformstorage.TestParams{
		Settings:              storageSettingsFromRequest(req),
		AccessKeyID:           req.GetAccessKeyId(),
		SecretMode:            secretupdate.Mode(req.GetSecretAccessKeyUpdateMode()),
		SecretAccessKey:       req.GetSecretAccessKey(),
		ServiceAccountKeyMode: secretupdate.Mode(req.GetServiceAccountKeyUpdateMode()),
		ServiceAccountKey:     req.GetServiceAccountKey(),
	})
	if err != nil {
		return nil, s.storageSettingsError(ctx, err)
	}
	return &publiraplatformv1.TestPlatformStorageConnectionResponse{
		Checks: platformStorageChecksToProto(checks),
	}, nil
}
