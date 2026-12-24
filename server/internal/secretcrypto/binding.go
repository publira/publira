package secretcrypto

import (
	"encoding/binary"

	"github.com/google/uuid"
)

// Purpose names what a value is sealed for, as the table and column it was
// sealed to be stored in. A copy of a value keeps the purpose of the column it
// was copied from, so a purpose names where a value was sealed for rather than
// where it sits now.
type Purpose string

// The purposes of every column a value is sealed for.
const (
	PurposePlatformSMTPPassword             Purpose = "platform_smtp_config.password_encrypted"
	PurposePlatformStorageSecretKey         Purpose = "platform_storage_config.secret_access_key_encrypted"
	PurposePlatformStorageServiceAccountKey Purpose = "platform_storage_config.service_account_key_encrypted"
	PurposePlatformWebPushPrivateKey        Purpose = "platform_webpush_config.vapid_private_key_encrypted"
	PurposePlatformGoogleClientSecret       Purpose = "platform_sign_in_config.google_client_secret_encrypted"
	PurposePlatformMicrosoftClientSecret    Purpose = "platform_sign_in_config.microsoft_client_secret_encrypted"
	PurposePlatformOperatorTOTP             Purpose = "platform_user_mfa_totp.secret_encrypted"
	PurposeTenantSMTPPassword               Purpose = "tenant_smtp_config.password_encrypted"
	PurposeAppStorePrivateKey               Purpose = "tenant_app_store_config.private_key_encrypted"
	PurposeAppleSignInPrivateKey            Purpose = "tenant_apple_sign_in_config.private_key_encrypted"
	PurposeMicrosoftSignInClientSecret      Purpose = "tenant_microsoft_sign_in_config.client_secret_encrypted"
	PurposeConsoleGoogleClientSecret        Purpose = "tenant_console_sign_in_config.google_client_secret_encrypted"
	PurposeConsoleMicrosoftClientSecret     Purpose = "tenant_console_sign_in_config.microsoft_client_secret_encrypted"
	PurposeFCMServiceAccount                Purpose = "tenant_fcm_config.service_account_json_encrypted"
	PurposeGooglePlayServiceAccountKey      Purpose = "tenant_google_play_config.service_account_key_encrypted"
	PurposeWebhookSecret                    Purpose = "tenant_webhook_endpoints.secret_encrypted"
	PurposeAppleRefreshToken                Purpose = "user_identities.refresh_token_encrypted"
	PurposeTOTP                             Purpose = "user_mfa_totp.secret_encrypted"

	// PurposePlatformSearchPassword is sealed for password_encrypted, and
	// serving_password_encrypted holds a copy of it.
	PurposePlatformSearchPassword Purpose = "platform_search_config.password_encrypted"

	// These are documents of fields, each sealed for [Purpose.Field].
	// tenant_payment_config holds a copy of the fields of a
	// tenant_payment_providers row.
	PurposeInboundEmailCredentials      Purpose = "tenant_inbound_email_config.credentials_encrypted"
	PurposePaymentCredentials           Purpose = "tenant_payment_providers.credentials_encrypted"
	PurposeTenantMailEventCredentials   Purpose = "tenant_mail_event_config.credentials_encrypted"
	PurposePlatformMailEventCredentials Purpose = "platform_mail_event_config.credentials_encrypted"

	// PurposeAppleSignInCode is the authorization code an outbox event carries
	// to the worker, sealed for that event alone.
	PurposeAppleSignInCode Purpose = "outbox_events.apple_sign_in_code_exchange.code_encrypted"
)

// Field is the purpose of the field of provider in a document of p, so that a
// value sealed for one field does not open in another, of the same provider or
// of a different one.
func (p Purpose) Field(provider, field string) Purpose {
	return p + "." + Purpose(provider) + "." + Purpose(field)
}

// Binding is what a value is sealed for: the tenant that holds it and the
// purpose it is stored for. A value sealed for one binding does not open for
// another, so a value copied into another tenant's row, or into another
// column, does not open there.
type Binding struct {
	// Tenant is the tenant the value belongs to, and [uuid.Nil] for one the
	// platform holds.
	Tenant  uuid.UUID
	Purpose Purpose
}

// ForPlatform binds a value the platform holds to purpose.
func ForPlatform(purpose Purpose) Binding {
	return Binding{Purpose: purpose}
}

// ForTenant binds a value tenant holds to purpose.
func ForTenant(tenant uuid.UUID, purpose Purpose) Binding {
	return Binding{Tenant: tenant, Purpose: purpose}
}

// additionalData is what a v2 envelope authenticates beside its ciphertext:
// the envelope's version and key ID, and the binding. Each part is
// length-prefixed, so no two different sets of parts encode alike.
func (b Binding) additionalData(keyID string) []byte {
	tenant := ""
	if b.Tenant != uuid.Nil {
		tenant = b.Tenant.String()
	}
	var out []byte
	for _, part := range []string{envelopePrefix, envelopeV2, keyID, tenant, string(b.Purpose)} {
		out = binary.AppendUvarint(out, uint64(len(part)))
		out = append(out, part...)
	}
	return out
}
