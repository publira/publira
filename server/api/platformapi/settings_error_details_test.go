package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformstorage"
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
				return server.storageSettingsError(ctx, &fielderr.Invalid{
					Field: "secret_access_key",
					Err:   platformstorage.ErrSecretManagerUnavailable,
				})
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
