package adminapi

import (
	"errors"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/inboundemail"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

func TestTenantSettingsRefusalsNameTheField(t *testing.T) {
	tests := []struct {
		name   string
		err    error
		code   connect.Code
		field  string
		reason string
	}{
		{"payment provider", mapPaymentSettingsUpdateError(paymentsettings.ErrInvalidProvider), connect.CodeInvalidArgument, "provider", ""},
		{"payment unknown credential", mapPaymentSettingsUpdateError(paymentsettings.ErrUnknownField), connect.CodeInvalidArgument, "fields", ""},
		{"payment duplicate credential", mapPaymentSettingsUpdateError(paymentsettings.ErrDuplicateField), connect.CodeInvalidArgument, "fields", ""},
		{"payment credential update mode", mapPaymentSettingsUpdateError(secretupdate.ErrInvalidMode), connect.CodeInvalidArgument, "fields", ""},
		{"payment missing credentials", mapPaymentSettingsUpdateError(paymentsettings.ErrFieldsRequired), connect.CodeInvalidArgument, "fields", rpcerrors.FieldReasonCredentialRequired},
		{"payment blank replacement", mapPaymentSettingsUpdateError(paymentsettings.ErrSecretRequired), connect.CodeInvalidArgument, "fields", rpcerrors.FieldReasonCredentialRequired},
		{"payment unsupported currency", mapPaymentSettingsUpdateError(paymentsettings.ErrUnsupportedCurrency), connect.CodeInvalidArgument, "currency", ""},
		{"payment provider not held", mapPaymentSettingsUpdateError(paymentsettings.ErrProviderNotHeld), connect.CodeNotFound, "provider", ""},
		{"inbound email missing domain", mapInboundEmailSettingsUpdateError(inboundemail.ErrDomainRequired), connect.CodeInvalidArgument, "domain", ""},
		{"inbound email invalid domain", mapInboundEmailSettingsUpdateError(inboundemail.ErrInvalidDomain), connect.CodeInvalidArgument, "domain", ""},
		{"inbound email provider", mapInboundEmailSettingsUpdateError(inboundemail.ErrInvalidProvider), connect.CodeInvalidArgument, "provider", ""},
		{"inbound email unknown credential", mapInboundEmailSettingsUpdateError(inboundemail.ErrUnknownField), connect.CodeInvalidArgument, "fields", ""},
		{"inbound email duplicate credential", mapInboundEmailSettingsUpdateError(inboundemail.ErrDuplicateField), connect.CodeInvalidArgument, "fields", ""},
		{"inbound email credential update mode", mapInboundEmailSettingsUpdateError(secretupdate.ErrInvalidMode), connect.CodeInvalidArgument, "fields", ""},
		{"inbound email missing credentials", mapInboundEmailSettingsUpdateError(inboundemail.ErrFieldsRequired), connect.CodeInvalidArgument, "fields", rpcerrors.FieldReasonCredentialRequired},
		{"inbound email blank replacement", mapInboundEmailSettingsUpdateError(inboundemail.ErrSecretRequired), connect.CodeInvalidArgument, "fields", rpcerrors.FieldReasonCredentialRequired},
		{"inbound email credential too short", mapInboundEmailSettingsUpdateError(inboundemail.ErrValueTooShort), connect.CodeInvalidArgument, "fields", rpcerrors.FieldReasonCredentialTooShort},
		{"SMTP password update mode", tenantSMTPTestPasswordError(secretupdate.ErrInvalidMode), connect.CodeInvalidArgument, "password_update_mode", ""},
		{"SMTP missing replacement password", tenantSMTPTestPasswordError(emailsettings.ErrPasswordRequired), connect.CodeInvalidArgument, "password", ""},
		{"SMTP saved password belongs to another server", tenantSMTPTestPasswordError(emailsettings.ErrServerChanged), connect.CodeInvalidArgument, "password", rpcerrors.FieldReasonSMTPPasswordServerChanged},
		{"SMTP password could not be opened", tenantSMTPTestPasswordError(errors.New("stored password unavailable")), connect.CodeInvalidArgument, "password", rpcerrors.FieldReasonSMTPStoredPasswordUnavailable},
		{"SMTP username requires encrypted transport", tenantSMTPFieldError(emailsettings.ErrUsernameWithoutEncryption), connect.CodeInvalidArgument, "encryption", rpcerrors.FieldReasonSMTPUsernameRequiresTLS},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if code := connect.CodeOf(test.err); code != test.code {
				t.Fatalf("code = %v, want %v", code, test.code)
			}
			assertBadRequestField(t, test.err, test.field)
			if reason := badRequestReason(t, test.err); reason != test.reason {
				t.Fatalf("field reason = %q, want %q", reason, test.reason)
			}
		})
	}
}

func TestTenantSettingsRefusalsCarryReasons(t *testing.T) {
	server := &adminServer{}
	tests := []struct {
		name   string
		err    error
		code   connect.Code
		reason string
	}{
		{"tenant currency locked", mapPaymentSettingsUpdateError(paymentsettings.ErrCurrencyLocked), connect.CodeFailedPrecondition, rpcerrors.ReasonTenantCurrencyLocked},
		{"payment encryption unavailable", mapPaymentSettingsUpdateError(secretcrypto.ErrUnavailable), connect.CodeFailedPrecondition, rpcerrors.ReasonSecretEncryptionUnavailable},
		{"inbound email encryption unavailable", mapInboundEmailSettingsUpdateError(secretcrypto.ErrUnavailable), connect.CodeFailedPrecondition, rpcerrors.ReasonSecretEncryptionUnavailable},
		{"SMTP save encryption unavailable", server.tenantEmailSettingsSaveError(t.Context(), uuid.Nil, secretcrypto.ErrUnavailable), connect.CodeFailedPrecondition, rpcerrors.ReasonSecretEncryptionUnavailable},
		{"SMTP test encryption unavailable", tenantSMTPTestPasswordError(secretcrypto.ErrUnavailable), connect.CodeInvalidArgument, rpcerrors.ReasonSecretEncryptionUnavailable},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if code := connect.CodeOf(test.err); code != test.code {
				t.Fatalf("code = %v, want %v", code, test.code)
			}
			if !connectErrorHasReason(t, test.err, test.reason) {
				t.Fatalf("error = %v, want ErrorInfo reason %q", test.err, test.reason)
			}
		})
	}
}
