package platformapi

import (
	"context"
	"database/sql"
	"regexp"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformstorage"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func TestPlatformSettingsRefusalsCarryStableReasons(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	ctx := context.Background()

	tests := []struct {
		name   string
		call   func() error
		reason string
	}{
		{
			name: "locked default currency",
			call: func() error {
				return server.platformSettingsError(ctx, platformconfig.ErrDefaultCurrencyLocked)
			},
			reason: rpcerrors.ReasonDefaultCurrencyLocked,
		},
		{
			name: "SMTP secret encryption unavailable",
			call: func() error {
				return server.emailSettingsError(ctx, emailsettings.ErrSecretManagerUnavailable)
			},
			reason: rpcerrors.ReasonSecretEncryptionUnavailable,
		},
		{
			name: "storage secret decryption unavailable",
			call: func() error {
				return server.storageSettingsError(ctx, platformstorage.ErrSecretManagerUnavailable)
			},
			reason: rpcerrors.ReasonSecretEncryptionUnavailable,
		},
		{
			name: "search secret encryption unavailable",
			call: func() error {
				return server.searchSettingsError(ctx, &fielderr.Invalid{
					Field: platformsearch.FieldPassword,
					Err:   platformsearch.ErrSecretManagerUnavailable,
				})
			},
			reason: rpcerrors.ReasonSecretEncryptionUnavailable,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := test.call()
			if connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("error code = %v, want failed_precondition (error = %v)", connect.CodeOf(err), err)
			}
			if reason := mfaErrorReason(t, err); reason != test.reason {
				t.Fatalf("ErrorInfo reason = %q, want %q", reason, test.reason)
			}
		})
	}

	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformStorageSettingsReportsUnavailableSecretEncryption(t *testing.T) {
	gcsRequest, _ := cloudStorageUpdateRequest(t, 0)
	tests := []struct {
		name    string
		request *publirasplatformv1.UpdatePlatformStorageSettingsRequest
	}{
		{name: "S3 access key", request: storageUpdateRequest(0)},
		{name: "GCS service account key", request: gcsRequest},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			ctx := newOperatorActorContext(uuid.New())
			mock.ExpectBegin()
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformStorageConfig)).WillReturnError(sql.ErrNoRows)
			mock.ExpectRollback()

			_, err := server.UpdatePlatformStorageSettings(ctx, test.request)
			if code := connect.CodeOf(err); code != connect.CodeFailedPrecondition {
				t.Fatalf("UpdatePlatformStorageSettings code = %v, want failed_precondition (err=%v)", code, err)
			}
			if reason := mfaErrorReason(t, err); reason != rpcerrors.ReasonSecretEncryptionUnavailable {
				t.Fatalf("ErrorInfo reason = %q, want %q", reason, rpcerrors.ReasonSecretEncryptionUnavailable)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}
