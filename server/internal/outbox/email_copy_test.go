package outbox

import (
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/locale"
)

const (
	copyExpiresAt   = "2030-01-15T12:00:00Z"
	copyReceivedAt  = "2030-01-15T12:00:00Z"
	copyPurchasedAt = "2030-01-15T12:00:00Z"
)

// emailCopyCase is one mail, with the subjects it has in the languages that
// state one.
type emailCopyCase struct {
	name     string
	subjects map[string]string
	request  emailrenderer.Request
}

// emailCopyCases is one request per template the worker sends, and one more for
// each template whose copy branches on a value the sender supplies.
var emailCopyCases = []emailCopyCase{
	{
		name:     "tenant_admin_invitation as a tenant_admin",
		subjects: map[string]string{"en": "Aoto Press admin invitation", "ja": "Aoto Press管理者招待"},
		request: emailrenderer.Request{
			Template: "tenant_admin_invitation",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"invite_url":  "https://admin.example.test/accept-invite?token=invite",
				"role":        "tenant_admin",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "tenant_admin_invitation as a tenant_editor",
		subjects: map[string]string{"en": "Aoto Press editor invitation", "ja": "Aoto Press編集担当への招待"},
		request: emailrenderer.Request{
			Template: "tenant_admin_invitation",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"invite_url":  "https://admin.example.test/accept-invite?token=invite",
				"role":        "tenant_editor",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "tenant_admin_invitation as a tenant_auditor",
		subjects: map[string]string{"en": "Aoto Press auditor invitation", "ja": "Aoto Press監査担当への招待"},
		request: emailrenderer.Request{
			Template: "tenant_admin_invitation",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"invite_url":  "https://admin.example.test/accept-invite?token=invite",
				"role":        "tenant_auditor",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "reader_email_verification",
		subjects: map[string]string{"en": "Aoto Press email address verification", "ja": "Aoto Pressメールアドレス確認"},
		request: emailrenderer.Request{
			Template: "reader_email_verification",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
				"verify_url":  "https://reader.example.test/verify?token=verify",
			},
		},
	},
	{
		name:     "reader_email_change_confirmation to the current address",
		subjects: map[string]string{"en": "Aoto Press email address change confirmation", "ja": "Aoto Pressメールアドレス変更確認"},
		request: emailrenderer.Request{
			Template: "reader_email_change_confirmation",
			Data: map[string]any{
				"confirm_url":    "https://reader.example.test/confirm-email?token=confirm",
				"current_email":  "old@example.com",
				"expires_at":     copyExpiresAt,
				"new_email":      "new@example.com",
				"recipient_kind": "current_email",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "reader_email_change_confirmation to the new address",
		subjects: map[string]string{"en": "Aoto Press email address change confirmation", "ja": "Aoto Pressメールアドレス変更確認"},
		request: emailrenderer.Request{
			Template: "reader_email_change_confirmation",
			Data: map[string]any{
				"confirm_url":    "https://reader.example.test/confirm-email?token=confirm",
				"current_email":  "old@example.com",
				"expires_at":     copyExpiresAt,
				"new_email":      "new@example.com",
				"recipient_kind": "new_email",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "reader_email_changed_notice",
		subjects: map[string]string{"en": "Aoto Press email address changed", "ja": "Aoto Pressメールアドレス変更完了"},
		request: emailrenderer.Request{
			Template: "reader_email_changed_notice",
			Data: map[string]any{
				"new_email":      "new@example.com",
				"previous_email": "old@example.com",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "reader_password_reset",
		subjects: map[string]string{"en": "Aoto Press password reset", "ja": "Aoto Pressパスワード再設定"},
		request: emailrenderer.Request{
			Template: "reader_password_reset",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"reset_url":   "https://reader.example.test/confirm-password?token=reset",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "reader_password_changed_notice",
		subjects: map[string]string{"en": "Aoto Press password changed", "ja": "Aoto Pressパスワード変更完了"},
		request: emailrenderer.Request{
			Template: "reader_password_changed_notice",
			Data: map[string]any{
				"email":       "reader@example.com",
				"reset_url":   "https://reader.example.test/reset-password",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "reader_sign_in_method_changed_notice for passkey_added",
		subjects: map[string]string{"en": "Aoto Press passkey added", "ja": "Aoto Pressパスキー追加"},
		request: emailrenderer.Request{
			Template: "reader_sign_in_method_changed_notice",
			Data: map[string]any{
				"change":        "passkey_added",
				"email":         "reader@example.com",
				"provider_name": "",
				"settings_url":  "https://reader.example.test/settings/security",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_sign_in_method_changed_notice for passkey_removed",
		subjects: map[string]string{"en": "Aoto Press passkey removed", "ja": "Aoto Pressパスキー削除"},
		request: emailrenderer.Request{
			Template: "reader_sign_in_method_changed_notice",
			Data: map[string]any{
				"change":        "passkey_removed",
				"email":         "reader@example.com",
				"provider_name": "",
				"settings_url":  "https://reader.example.test/settings/security",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_sign_in_method_changed_notice for identity_unlinked",
		subjects: map[string]string{"en": "Aoto Press Google account unlinked", "ja": "Aoto PressGoogle連携解除"},
		request: emailrenderer.Request{
			Template: "reader_sign_in_method_changed_notice",
			Data: map[string]any{
				"change":        "identity_unlinked",
				"email":         "reader@example.com",
				"provider_name": "Google",
				"settings_url":  "https://reader.example.test/settings/security",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_mfa_changed_notice for totp_enabled",
		subjects: map[string]string{"en": "Aoto Press multi-factor authentication turned on", "ja": "Aoto Press多要素認証の有効化"},
		request: emailrenderer.Request{
			Template: "reader_mfa_changed_notice",
			Data: map[string]any{
				"change":       "totp_enabled",
				"changed_at":   copyExpiresAt,
				"email":        "reader@example.com",
				"settings_url": "https://reader.example.test/settings/security",
				"tenant_name":  "Aoto Press",
			},
		},
	},
	{
		name:     "reader_mfa_changed_notice for totp_disabled",
		subjects: map[string]string{"en": "Aoto Press multi-factor authentication turned off", "ja": "Aoto Press多要素認証の無効化"},
		request: emailrenderer.Request{
			Template: "reader_mfa_changed_notice",
			Data: map[string]any{
				"change":       "totp_disabled",
				"changed_at":   copyExpiresAt,
				"email":        "reader@example.com",
				"settings_url": "https://reader.example.test/settings/security",
				"tenant_name":  "Aoto Press",
			},
		},
	},
	{
		name:     "reader_mfa_changed_notice for recovery_codes_regenerated",
		subjects: map[string]string{"en": "Aoto Press recovery codes regenerated", "ja": "Aoto Pressリカバリーコード再発行"},
		request: emailrenderer.Request{
			Template: "reader_mfa_changed_notice",
			Data: map[string]any{
				"change":       "recovery_codes_regenerated",
				"changed_at":   copyExpiresAt,
				"email":        "reader@example.com",
				"settings_url": "https://reader.example.test/settings/security",
				"tenant_name":  "Aoto Press",
			},
		},
	},
	{
		name:     "reader_mfa_changed_notice for removed_by_staff",
		subjects: map[string]string{"en": "Aoto Press multi-factor authentication removed", "ja": "Aoto Press多要素認証の解除"},
		request: emailrenderer.Request{
			Template: "reader_mfa_changed_notice",
			Data: map[string]any{
				"change":       "removed_by_staff",
				"changed_at":   copyExpiresAt,
				"email":        "reader@example.com",
				"settings_url": "https://reader.example.test/settings/security",
				"tenant_name":  "Aoto Press",
			},
		},
	},
	{
		name:     "reader_signup_attempt_notice for a confirmed account",
		subjects: map[string]string{"en": "Aoto Press sign-up attempt", "ja": "Aoto Pressアカウント登録の試行"},
		request: emailrenderer.Request{
			Template: "reader_signup_attempt_notice",
			Data: map[string]any{
				"account_state": "confirmed",
				"action_url":    "https://reader.example.test/reset-password",
				"email":         "reader@example.com",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_signup_attempt_notice for an unconfirmed account",
		subjects: map[string]string{"en": "Aoto Press sign-up attempt", "ja": "Aoto Pressアカウント登録の試行"},
		request: emailrenderer.Request{
			Template: "reader_signup_attempt_notice",
			Data: map[string]any{
				"account_state": "unconfirmed",
				"action_url":    "https://reader.example.test/resend-verification",
				"email":         "reader@example.com",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_email_change_confirmation",
		subjects: map[string]string{"en": "Aoto Press admin console email address change confirmation", "ja": "Aoto Press管理画面メールアドレス変更確認"},
		request: emailrenderer.Request{
			Template: "admin_console_email_change_confirmation",
			Data: map[string]any{
				"confirm_url":    "https://admin.example.test/confirm-email?token=confirm",
				"current_email":  "old@example.com",
				"expires_at":     copyExpiresAt,
				"new_email":      "new@example.com",
				"recipient_kind": "current_email",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_email_changed_notice",
		subjects: map[string]string{"en": "Aoto Press admin console email address changed", "ja": "Aoto Press管理画面メールアドレス変更完了"},
		request: emailrenderer.Request{
			Template: "admin_console_email_changed_notice",
			Data: map[string]any{
				"new_email":      "new@example.com",
				"previous_email": "old@example.com",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for totp_enabled",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "totp_enabled",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for totp_disabled",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "totp_disabled",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for passkey_registered",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "passkey_registered",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for passkey_removed",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "passkey_removed",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for recovery_codes_regenerated",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "recovery_codes_regenerated",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_password_changed_notice",
		subjects: map[string]string{"en": "Aoto Press admin console password changed", "ja": "Aoto Press管理画面パスワード変更完了"},
		request: emailrenderer.Request{
			Template: "admin_console_password_changed_notice",
			Data: map[string]any{
				"email":       "staff@example.com",
				"reset_url":   "https://admin.example.test/forgot-password",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "admin_console_password_reset",
		subjects: map[string]string{"en": "Aoto Press admin console password reset", "ja": "Aoto Press管理画面パスワード再設定"},
		request: emailrenderer.Request{
			Template: "admin_console_password_reset",
			Data: map[string]any{
				"expires_at":  copyExpiresAt,
				"reset_url":   "https://admin.example.test/confirm-password?token=reset",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "platform_console_email_change_confirmation",
		subjects: map[string]string{"en": "Publira Platform Console email address change confirmation", "ja": "Publiraプラットフォーム管理画面メールアドレス変更確認"},
		request: emailrenderer.Request{
			Template: "platform_console_email_change_confirmation",
			Data: map[string]any{
				"console_name":   "",
				"confirm_url":    "https://platform.example.test/confirm-email?token=confirm",
				"current_email":  "old@example.com",
				"expires_at":     copyExpiresAt,
				"new_email":      "new@example.com",
				"recipient_kind": "new_email",
			},
		},
	},
	{
		name:     "platform_console_email_changed_notice",
		subjects: map[string]string{"en": "Publira Platform Console email address changed", "ja": "Publiraプラットフォーム管理画面メールアドレス変更完了"},
		request: emailrenderer.Request{
			Template: "platform_console_email_changed_notice",
			Data: map[string]any{
				"console_name":   "",
				"new_email":      "new@example.com",
				"previous_email": "old@example.com",
			},
		},
	},
	{
		name:     "admin_console_mfa_changed_notice for removed_by_staff",
		subjects: map[string]string{"en": "Aoto Press admin console multi-factor authentication changed", "ja": "Aoto Press管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "admin_console_mfa_changed_notice",
			Data: map[string]any{
				"change":      "removed_by_staff",
				"changed_at":  copyExpiresAt,
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "platform_console_mfa_changed_notice for totp_enabled",
		subjects: map[string]string{"en": "Publira Platform Console multi-factor authentication changed", "ja": "Publiraプラットフォーム管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "platform_console_mfa_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"change":       "totp_enabled",
				"changed_at":   copyExpiresAt,
			},
		},
	},
	{
		name:     "platform_console_mfa_changed_notice for totp_disabled",
		subjects: map[string]string{"en": "Publira Platform Console multi-factor authentication changed", "ja": "Publiraプラットフォーム管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "platform_console_mfa_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"change":       "totp_disabled",
				"changed_at":   copyExpiresAt,
			},
		},
	},
	{
		name:     "platform_console_mfa_changed_notice for passkey_registered",
		subjects: map[string]string{"en": "Publira Platform Console multi-factor authentication changed", "ja": "Publiraプラットフォーム管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "platform_console_mfa_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"change":       "passkey_registered",
				"changed_at":   copyExpiresAt,
			},
		},
	},
	{
		name:     "platform_console_mfa_changed_notice for passkey_removed",
		subjects: map[string]string{"en": "Publira Platform Console multi-factor authentication changed", "ja": "Publiraプラットフォーム管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "platform_console_mfa_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"change":       "passkey_removed",
				"changed_at":   copyExpiresAt,
			},
		},
	},
	{
		name:     "platform_console_mfa_changed_notice for recovery_codes_regenerated",
		subjects: map[string]string{"en": "Publira Platform Console multi-factor authentication changed", "ja": "Publiraプラットフォーム管理画面多要素認証の変更"},
		request: emailrenderer.Request{
			Template: "platform_console_mfa_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"change":       "recovery_codes_regenerated",
				"changed_at":   copyExpiresAt,
			},
		},
	},
	{
		name:     "platform_console_operator_added",
		subjects: map[string]string{"en": "Your Publira Platform Console account", "ja": "Publiraプラットフォーム管理画面アカウントのご案内"},
		request: emailrenderer.Request{
			Template: "platform_console_operator_added",
			Data: map[string]any{
				"console_name":     "",
				"expires_at":       copyExpiresAt,
				"set_password_url": "https://platform.example.test/confirm-password?token=first",
			},
		},
	},
	{
		name:     "platform_console_operator_role_granted",
		subjects: map[string]string{"en": "Publira Platform Console access", "ja": "Publiraプラットフォーム管理画面ログインのご案内"},
		request: emailrenderer.Request{
			Template: "platform_console_operator_role_granted",
			Data: map[string]any{
				"console_name": "",
				"sign_in_url":  "https://platform.example.test/login",
			},
		},
	},
	{
		name:     "platform_console_password_changed_notice",
		subjects: map[string]string{"en": "Publira Platform Console password changed", "ja": "Publiraプラットフォーム管理画面パスワード変更完了"},
		request: emailrenderer.Request{
			Template: "platform_console_password_changed_notice",
			Data: map[string]any{
				"console_name": "",
				"email":        "operator@example.com",
				"reset_url":    "https://platform.example.test/reset-password",
			},
		},
	},
	{
		name:     "platform_console_password_reset",
		subjects: map[string]string{"en": "Publira Platform Console password reset", "ja": "Publiraプラットフォーム管理画面パスワード再設定"},
		request: emailrenderer.Request{
			Template: "platform_console_password_reset",
			Data: map[string]any{
				"console_name": "",
				"expires_at":   copyExpiresAt,
				"reset_url":    "https://platform.example.test/confirm-password?token=reset",
			},
		},
	},
	{
		name:     "staff_contact_message_notice from a signed-in reader",
		subjects: map[string]string{"en": "Aoto Press contact message", "ja": "Aoto Pressお問い合わせ"},
		request: emailrenderer.Request{
			Template: "staff_contact_message_notice",
			Data: map[string]any{
				"body":           "The date of birth on my account is wrong.",
				"received_at":    copyReceivedAt,
				"reply_to_email": "reader@example.com",
				"sender_name":    "Rin Amagai",
				"subject":        "Wrong date of birth",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "staff_contact_message_notice from a guest who titled nothing",
		subjects: map[string]string{"en": "Aoto Press contact message", "ja": "Aoto Pressお問い合わせ"},
		request: emailrenderer.Request{
			Template: "staff_contact_message_notice",
			Data: map[string]any{
				"body":           "Which episodes can I read without an account?",
				"received_at":    copyReceivedAt,
				"reply_to_email": "guest@example.com",
				"sender_name":    "",
				"subject":        "",
				"tenant_name":    "Aoto Press",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase with a reading period",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(500),
				"currency":                    "JPY",
				"episode_title":               "Episode 1",
				"expires_at":                  "2030-01-17T12:00:00Z",
				"is_test":                     false,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_receipt for a tip",
		subjects: map[string]string{"en": "Aoto Press tip receipt", "ja": "Aoto Pressチップ受付完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(300),
				"currency":                    "JPY",
				"episode_title":               "Episode 1",
				"expires_at":                  "",
				"is_test":                     false,
				"is_tip":                      true,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase with tax and the invoice details",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(550),
				"currency":                    "JPY",
				"episode_title":               "Episode 1",
				"expires_at":                  "",
				"is_test":                     false,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(1000),
				"tax_amount":                  int64(50),
				"invoice_legal_name":          "Aoto Press Ltd.",
				"invoice_registration_number": "T1234567890123",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase with no reading period",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(499),
				"currency":                    "USD",
				"episode_title":               "Episode 1",
				"expires_at":                  "",
				"is_test":                     false,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase in the provider's test mode",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(100),
				"currency":                    "JPY",
				"episode_title":               "Episode 1",
				"expires_at":                  "",
				"is_test":                     true,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase of a volume",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(1500),
				"currency":                    "JPY",
				"episode_title":               "",
				"expires_at":                  "",
				"is_test":                     false,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "Volume 1",
				"series_bundle_episode_count": int64(0),
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_receipt for a purchase of the rest of a series",
		subjects: map[string]string{"en": "Aoto Press purchase receipt", "ja": "Aoto Press購入完了"},
		request: emailrenderer.Request{
			Template: "purchase_receipt",
			Data: map[string]any{
				"amount":                      int64(2700),
				"currency":                    "JPY",
				"episode_title":               "",
				"expires_at":                  "",
				"is_test":                     false,
				"is_tip":                      false,
				"library_url":                 "https://reader.example.test/my/library",
				"purchased_at":                copyPurchasedAt,
				"series_title":                "The Lighthouse Keeper",
				"tenant_name":                 "Aoto Press",
				"volume_title":                "",
				"series_bundle_episode_count": int64(2),
				"series_bundle_episodes": []any{
					map[string]any{"number": int64(2), "title": "The Storm"},
					map[string]any{"number": int64(3), "title": "The Lamp\nGoes Out"},
				},
				"coin_pack_coins":             int64(0),
				"coin_pack_bonus_coins":       int64(0),
				"coin_name":                   "",
				"coins_expire_at":             "",
				"tax_rate_bps":                int64(0),
				"tax_amount":                  int64(0),
				"invoice_legal_name":          "",
				"invoice_registration_number": "",
			},
		},
	},
	{
		name:     "purchase_refund_notice for a full refund of an episode",
		subjects: map[string]string{"en": "Aoto Press refund", "ja": "Aoto Press返金のお知らせ"},
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data:     refundNoticeData(nil),
		},
	},
	{
		name: "purchase_refund_notice for a refund in part of a volume",
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data: refundNoticeData(map[string]any{
				"amount":         int64(100),
				"refunded_total": int64(300),
				"closed":         false,
				"episode_title":  "",
				"volume_title":   "Volume One",
			}),
		},
	},
	{
		name: "purchase_refund_notice for a pack in the provider's test mode",
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data: refundNoticeData(map[string]any{
				"coin_name":             "Points",
				"coin_pack_bonus_coins": int64(100),
				"coin_pack_coins":       int64(1000),
				"episode_title":         "",
				"is_test":               true,
				"series_title":          "",
			}),
		},
	},
	{
		name: "purchase_refund_notice for a refund of the rest of a series",
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data: refundNoticeData(map[string]any{
				"episode_title":               "",
				"series_bundle_episode_count": int64(2),
				"series_bundle_episodes": []any{
					map[string]any{"number": int64(2), "title": "The Storm"},
					map[string]any{"number": int64(3), "title": "The Lamp\nGoes Out"},
				},
			}),
		},
	},
	{
		name: "purchase_refund_notice for a refund in part of a pack",
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data: refundNoticeData(map[string]any{
				"amount":          int64(200),
				"refunded_total":  int64(200),
				"closed":          false,
				"coin_name":       "Points",
				"coin_pack_coins": int64(500),
				"episode_title":   "",
				"series_title":    "",
			}),
		},
	},
	{
		name: "purchase_refund_notice for a tip",
		request: emailrenderer.Request{
			Template: "purchase_refund_notice",
			Data:     refundNoticeData(map[string]any{"is_tip": true}),
		},
	},
	{
		name:     "subscription_started",
		subjects: map[string]string{"en": "Aoto Press subscription started", "ja": "Aoto Pressプランのお申し込み完了"},
		request: emailrenderer.Request{
			Template: "subscription_started",
			Data:     subscriptionStartedData(nil),
		},
	},
	{
		name: "subscription_started in the provider's test mode",
		request: emailrenderer.Request{
			Template: "subscription_started",
			Data:     subscriptionStartedData(map[string]any{"is_test": true}),
		},
	},
	{
		name:     "subscription_renewed",
		subjects: map[string]string{"en": "Aoto Press subscription renewed", "ja": "Aoto Pressプランの更新完了"},
		request: emailrenderer.Request{
			Template: "subscription_renewed",
			Data:     subscriptionRenewedData(nil),
		},
	},
	{
		name: "subscription_renewed in the provider's test mode",
		request: emailrenderer.Request{
			Template: "subscription_renewed",
			Data:     subscriptionRenewedData(map[string]any{"is_test": true}),
		},
	},
	{
		name:     "subscription_payment_failed",
		subjects: map[string]string{"en": "Aoto Press subscription payment failed", "ja": "Aoto Pressプランのお支払いが未完了です"},
		request: emailrenderer.Request{
			Template: "subscription_payment_failed",
			Data:     subscriptionPaymentFailedData(nil),
		},
	},
	{
		name: "subscription_payment_failed with no next attempt",
		request: emailrenderer.Request{
			Template: "subscription_payment_failed",
			Data:     subscriptionPaymentFailedData(map[string]any{"next_attempt": ""}),
		},
	},
	{
		name: "subscription_payment_failed in the provider's test mode",
		request: emailrenderer.Request{
			Template: "subscription_payment_failed",
			Data:     subscriptionPaymentFailedData(map[string]any{"is_test": true}),
		},
	},
	{
		name:     "subscription_ended",
		subjects: map[string]string{"en": "Aoto Press subscription ended", "ja": "Aoto Pressプランのご利用終了"},
		request: emailrenderer.Request{
			Template: "subscription_ended",
			Data:     subscriptionEndedData(),
		},
	},
	{
		name:     "reader_episode_published",
		subjects: map[string]string{"en": "New episode of The Lighthouse Keeper", "ja": "The Lighthouse Keeperの新しいエピソード"},
		request: emailrenderer.Request{
			Template: "reader_episode_published",
			Data: map[string]any{
				"episode_title": "The First Night",
				"episode_url":   "https://reader.example.test/series/SERIES000001/episodes/EPISODE00001",
				"series_title":  "The Lighthouse Keeper",
				"settings_url":  "https://reader.example.test/settings/notifications",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_announcement_posted to the readers who chose it",
		subjects: map[string]string{"en": "Aoto Press announcement: Scheduled maintenance", "ja": "Aoto Pressからのお知らせ「Scheduled maintenance」"},
		request: emailrenderer.Request{
			Template: "reader_announcement_posted",
			Data: map[string]any{
				"announcement_title": "Scheduled maintenance",
				"announcements_url":  "https://reader.example.test/announcements",
				"sent_to_everyone":   false,
				"settings_url":       "https://reader.example.test/settings/notifications",
				"tenant_name":        "Aoto Press",
			},
		},
	},
	{
		name:     "reader_announcement_posted to everyone",
		subjects: map[string]string{"en": "Aoto Press announcement: New terms of use", "ja": "Aoto Pressからのお知らせ「New terms of use」"},
		request: emailrenderer.Request{
			Template: "reader_announcement_posted",
			Data: map[string]any{
				"announcement_title": "New terms of use",
				"announcements_url":  "https://reader.example.test/announcements",
				"sent_to_everyone":   true,
				"tenant_name":        "Aoto Press",
			},
		},
	},
	{
		name:     "reader_comment_approved",
		subjects: map[string]string{"en": "Your comment on Aoto Press is now public", "ja": "Aoto Pressでのコメントが公開されました"},
		request: emailrenderer.Request{
			Template: "reader_comment_approved",
			Data: map[string]any{
				"episode_title": "The First Night",
				"episode_url":   "https://reader.example.test/series/SERIES000001/episodes/EPISODE00001",
				"series_title":  "The Lighthouse Keeper",
				"settings_url":  "https://reader.example.test/settings/notifications",
				"tenant_name":   "Aoto Press",
			},
		},
	},
	{
		name:     "reader_data_export_ready",
		subjects: map[string]string{"en": "Your data from Aoto Press is ready to download", "ja": "Aoto Pressのデータをダウンロードできるようになりました"},
		request: emailrenderer.Request{
			Template: "reader_data_export_ready",
			Data: map[string]any{
				"expires_at":   "2026-11-09T06:00:00Z",
				"settings_url": "https://reader.example.test/settings",
				"tenant_name":  "Aoto Press",
			},
		},
	},
	{
		name:     "staff_contact_reply to a titled message",
		subjects: map[string]string{"en": "Re: Wrong date of birth", "ja": "Re: Wrong date of birth"},
		request: emailrenderer.Request{
			Template: "staff_contact_reply",
			Data: map[string]any{
				"body":                 "We have corrected the date of birth on your account.",
				"original_body":        "The date of birth on my account is wrong.",
				"original_received_at": copyReceivedAt,
				"original_subject":     "Wrong date of birth",
				"reference":            "7K3MA-9QXTB",
				"tenant_name":          "Aoto Press",
			},
		},
	},
	{
		name:     "staff_contact_reply to an untitled message",
		subjects: map[string]string{"en": "Re: Your message to Aoto Press", "ja": "Re: Aoto Pressへのお問い合わせ"},
		request: emailrenderer.Request{
			Template: "staff_contact_reply",
			Data: map[string]any{
				"body":                 "Every episode marked free can be read without an account.",
				"original_body":        "Which episodes can I read without an account?",
				"original_received_at": copyReceivedAt,
				"original_subject":     "",
				"reference":            "",
				"tenant_name":          "Aoto Press",
			},
		},
	},
	{
		name:     "reader_contact_message_received that quotes the message",
		subjects: map[string]string{"en": "Aoto Press received your message", "ja": "Aoto Pressへのお問い合わせを受け付けました"},
		request: emailrenderer.Request{
			Template: "reader_contact_message_received",
			Data: map[string]any{
				"body":        "The date of birth on my account is wrong.",
				"received_at": copyReceivedAt,
				"reference":   "7K3MA-9QXTB",
				"subject":     "Wrong date of birth",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "reader_contact_message_received that quotes nothing",
		subjects: map[string]string{"en": "Aoto Press received your message", "ja": "Aoto Pressへのお問い合わせを受け付けました"},
		request: emailrenderer.Request{
			Template: "reader_contact_message_received",
			Data: map[string]any{
				"body":        "",
				"received_at": copyReceivedAt,
				"reference":   "7K3MA-9QXTB",
				"subject":     "",
				"tenant_name": "Aoto Press",
			},
		},
	},
	{
		name:     "staff_episode_review_returned",
		subjects: map[string]string{"en": "Returned for changes: The First Night", "ja": "差し戻し: The First Night"},
		request: emailrenderer.Request{
			Template: "staff_episode_review_returned",
			Data: map[string]any{
				"comment":       "The speech bubble on page 4 is cut off.",
				"episode_title": "The First Night",
				"episode_url":   "https://admin.example.test/series/SERIES000001/episodes/EPISODE00001",
				"series_title":  "The Lighthouse Keeper",
				"tenant_name":   "Aoto Press",
			},
		},
	},
}

func TestEmailCopyWritesTheWholeMail(t *testing.T) {
	for _, testCase := range []struct {
		locale      string
		wantSubject string
		wantText    string
	}{
		{
			locale:      "en",
			wantSubject: "Aoto Press password reset",
			wantText: "Aoto Press\n\nReset your password\n\n" +
				"We received a request to reset your password.\n\n" +
				"Open the button below to set a new password.\n\n" +
				"Reset password https://reader.example.test/confirm-password?token=reset\n\n" +
				"This link expires at Jan 15, 2030, 12:00 PM.\n\n" +
				"If you were not expecting this email, you can ignore it.\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/confirm-password?token=reset\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			locale:      "ja",
			wantSubject: "Aoto Pressパスワード再設定",
			wantText: "Aoto Press\n\nパスワードの再設定\n\n" +
				"パスワード再設定のリクエストを受け付けました。\n\n" +
				"以下のボタンから新しいパスワードを設定してください。\n\n" +
				"パスワードを再設定 https://reader.example.test/confirm-password?token=reset\n\n" +
				"このリンクの有効期限は2030/01/15 12:00です。\n\n" +
				"心当たりがない場合、このメールは破棄してください。\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/confirm-password?token=reset\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.locale, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "reader_password_reset",
				Locale:   testCase.locale,
				Data: map[string]any{
					"expires_at":  copyExpiresAt,
					"reset_url":   "https://reader.example.test/confirm-password?token=reset",
					"tenant_name": "Aoto Press",
				},
				TimeZone: "UTC",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Subject != testCase.wantSubject {
				t.Errorf("subject = %q, want %q", email.Subject, testCase.wantSubject)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

// An answer opens with what staff wrote and quotes the reader's message under
// it, line by line, the way a reply from a mail client does.
func TestEmailCopyQuotesTheMessageAStaffReplyAnswers(t *testing.T) {
	email, err := emailCopy(emailrenderer.Request{
		Template: "staff_contact_reply",
		Locale:   "en",
		Data: map[string]any{
			"body":                 "We have corrected it.\nSorry for the trouble.",
			"original_body":        "The date of birth on my account is wrong.\n\nCould you correct it?",
			"original_received_at": copyReceivedAt,
			"original_subject":     "Wrong date of birth",
			"reference":            "7K3MA-9QXTB",
			"tenant_name":          "Aoto Press",
		},
		TimeZone: "UTC",
	})
	if err != nil {
		t.Fatalf("emailCopy: %v", err)
	}
	want := "Aoto Press\n\nWe have corrected it.\nSorry for the trouble.\n\n" +
		"On Jan 15, 2030, 12:00 PM, you wrote:\n\n" +
		"> The date of birth on my account is wrong.\n>\n> Could you correct it?\n\n" +
		"Reference: 7K3MA-9QXTB\n\n" +
		"To answer, reply to this email.\n\n" +
		"This email was sent by Aoto Press."
	if email.Text != want {
		t.Errorf("text =\n%q\nwant\n%q", email.Text, want)
	}
}

// A receipt states the purchase in the tenant's language and zone: the price
// as the locale writes the currency, with its code beside the symbol, the end
// of the reading period only for a purchase that has one, and that no money was
// taken for a purchase in the provider's test mode.
func TestEmailCopyWritesAPurchaseReceipt(t *testing.T) {
	for _, testCase := range []struct {
		name         string
		locale       string
		amount       int64
		currency     string
		expiresAt    string
		isTest       bool
		isTip        bool
		episodeTitle string
		volumeTitle  string
		bundleCount  int64
		// bundleEpisodes is the episodes of the rest of a series.
		bundleEpisodes []any
		// coins, bonusCoins, coinName, and coinsExpireAt describe a pack.
		coins         int64
		bonusCoins    int64
		coinName      string
		coinsExpireAt string
		// taxRateBps, taxAmount, legalName, and registrationNumber describe
		// the tax the purchase recorded and the tenant's invoice details.
		taxRateBps         int64
		taxAmount          int64
		legalName          string
		registrationNumber string
		wantText           string
	}{
		{
			name:               "in English with tax and the invoice details",
			locale:             "en",
			amount:             550,
			currency:           "JPY",
			episodeTitle:       "Episode 1",
			taxRateBps:         1000,
			taxAmount:          50,
			legalName:          "Aoto Press Ltd.",
			registrationNumber: "T1234567890123",
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: Episode 1\n\n" +
				"Price paid: ¥550 (JPY)\n\n" +
				"Tax included (10%): ¥50\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Issued by: Aoto Press Ltd.\n\n" +
				"Registration number: T1234567890123\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:         "in Japanese with tax at a rate with a fraction",
			locale:       "ja",
			amount:       108,
			currency:     "JPY",
			episodeTitle: "Episode 1",
			taxRateBps:   850,
			taxAmount:    9,
			wantText: "Aoto Press\n\nご購入ありがとうございます\n\n" +
				"Aoto Pressでのご購入内容をお知らせします。\n\n" +
				"シリーズ「The Lighthouse Keeper」\n\nエピソード「Episode 1」\n\n" +
				"購入価格は￥108 (JPY) です。\n\n" +
				"うち消費税 (8.5%) は￥9です。\n\n" +
				"購入日時は2030/01/15 21:00です。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
		{
			name:         "in English with a reading period",
			locale:       "en",
			amount:       500,
			currency:     "JPY",
			expiresAt:    "2030-01-17T12:00:00Z",
			episodeTitle: "Episode 1",
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: Episode 1\n\n" +
				"Price paid: ¥500 (JPY)\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Readable until: Jan 17, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:         "in Japanese with no reading period",
			locale:       "ja",
			amount:       499,
			currency:     "USD",
			episodeTitle: "Episode 1",
			wantText: "Aoto Press\n\nご購入ありがとうございます\n\n" +
				"Aoto Pressでのご購入内容をお知らせします。\n\n" +
				"シリーズ「The Lighthouse Keeper」\n\nエピソード「Episode 1」\n\n" +
				"購入価格は$4.99 (USD) です。\n\n" +
				"購入日時は2030/01/15 21:00です。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
		{
			name:         "in English for a test-mode purchase",
			locale:       "en",
			amount:       100,
			currency:     "JPY",
			isTest:       true,
			episodeTitle: "Episode 1",
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"This was a purchase in the payment provider's test mode. No money was charged.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: Episode 1\n\n" +
				"Price paid: ¥100 (JPY)\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:         "in English for a tip",
			locale:       "en",
			amount:       300,
			currency:     "JPY",
			isTip:        true,
			episodeTitle: "Episode 1",
			wantText: "Aoto Press\n\nThank you for your tip\n\n" +
				"Here is the receipt for your tip on Aoto Press.\n\n" +
				"Series: The Lighthouse Keeper\n\nTip for the Authors of: Episode 1\n\n" +
				"Amount given: ¥300 (JPY)\n\n" +
				"Given: Jan 15, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:         "in Japanese for a tip",
			locale:       "ja",
			amount:       300,
			currency:     "JPY",
			isTip:        true,
			episodeTitle: "Episode 1",
			wantText: "Aoto Press\n\nチップをありがとうございます\n\n" +
				"Aoto Pressで贈られたチップの内容をお知らせします。\n\n" +
				"シリーズ「The Lighthouse Keeper」\n\n著者にチップを贈ったエピソード「Episode 1」\n\n" +
				"チップの金額は￥300 (JPY) です。\n\n" +
				"贈った日時は2030/01/15 21:00です。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
		{
			name:        "in English for a volume",
			locale:      "en",
			amount:      1500,
			currency:    "JPY",
			volumeTitle: "Volume 1",
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"Series: The Lighthouse Keeper\n\nVolume: Volume 1\n\n" +
				"Price paid: ¥1,500 (JPY)\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:        "in English for the rest of a series",
			locale:      "en",
			amount:      2700,
			currency:    "JPY",
			bundleCount: 2,
			bundleEpisodes: []any{
				map[string]any{"number": int64(2), "title": "The Storm"},
				map[string]any{"number": int64(3), "title": "The Lamp\nGoes Out"},
			},
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"Series: The Lighthouse Keeper\n\nRemaining episodes: 2 episodes\n" +
				"Episode 2: The Storm\nEpisode 3: The Lamp Goes Out\n\n" +
				"Price paid: ¥2,700 (JPY)\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:        "in Japanese for the rest of a series",
			locale:      "ja",
			amount:      2700,
			currency:    "JPY",
			bundleCount: 2,
			bundleEpisodes: []any{
				map[string]any{"number": int64(2), "title": "The Storm"},
				map[string]any{"number": int64(3), "title": "The Lamp\nGoes Out"},
			},
			wantText: "Aoto Press\n\nご購入ありがとうございます\n\n" +
				"Aoto Pressでのご購入内容をお知らせします。\n\n" +
				"シリーズ「The Lighthouse Keeper」\n\n残りのエピソード2話\n" +
				"第2話「The Storm」\n第3話「The Lamp Goes Out」\n\n" +
				"購入価格は￥2,700 (JPY) です。\n\n" +
				"購入日時は2030/01/15 21:00です。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
		{
			name:          "in English for a pack with bonus coins",
			locale:        "en",
			amount:        1000,
			currency:      "JPY",
			coins:         1000,
			bonusCoins:    100,
			coinName:      "Points",
			coinsExpireAt: "2030-07-14T12:00:00Z",
			wantText: "Aoto Press\n\nThank you for your purchase\n\n" +
				"Here is the receipt for your purchase on Aoto Press.\n\n" +
				"Points: 1,100 (including 100 bonus)\n\n" +
				"Price paid: ¥1,000 (JPY)\n\n" +
				"Purchased: Jan 15, 2030, 9:00 PM\n\n" +
				"Spendable until: Jul 14, 2030, 9:00 PM\n\n" +
				"Open your purchases https://reader.example.test/my/library\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:          "in Japanese for a pack",
			locale:        "ja",
			amount:        500,
			currency:      "JPY",
			coins:         500,
			coinName:      "ポイント",
			coinsExpireAt: "2030-07-14T12:00:00Z",
			wantText: "Aoto Press\n\nご購入ありがとうございます\n\n" +
				"Aoto Pressでのご購入内容をお知らせします。\n\n" +
				"500ポイント\n\n" +
				"購入価格は￥500 (JPY) です。\n\n" +
				"購入日時は2030/01/15 21:00です。\n\n" +
				"利用期限は2030/07/14 21:00です。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "purchase_receipt",
				Locale:   testCase.locale,
				Data: map[string]any{
					"amount":                      testCase.amount,
					"currency":                    testCase.currency,
					"episode_title":               testCase.episodeTitle,
					"expires_at":                  testCase.expiresAt,
					"is_test":                     testCase.isTest,
					"is_tip":                      testCase.isTip,
					"library_url":                 "https://reader.example.test/my/library",
					"purchased_at":                copyPurchasedAt,
					"series_title":                "The Lighthouse Keeper",
					"tenant_name":                 "Aoto Press",
					"volume_title":                testCase.volumeTitle,
					"series_bundle_episode_count": testCase.bundleCount,
					"series_bundle_episodes":      testCase.bundleEpisodes,
					"coin_pack_coins":             testCase.coins,
					"coin_pack_bonus_coins":       testCase.bonusCoins,
					"coin_name":                   testCase.coinName,
					"coins_expire_at":             testCase.coinsExpireAt,
					"tax_rate_bps":                testCase.taxRateBps,
					"tax_amount":                  testCase.taxAmount,
					"invoice_legal_name":          testCase.legalName,
					"invoice_registration_number": testCase.registrationNumber,
				},
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

// refundNoticeData is the data of the mail of a ¥500 episode refunded in full
// at once, with overrides in place of its values.
func refundNoticeData(overrides map[string]any) map[string]any {
	data := map[string]any{
		"amount":                      int64(500),
		"refunded_total":              int64(500),
		"price":                       int64(500),
		"currency":                    "JPY",
		"closed":                      true,
		"episode_title":               "Episode 1",
		"volume_title":                "",
		"series_bundle_episode_count": int64(0),
		"coin_pack_coins":             int64(0),
		"coin_pack_bonus_coins":       int64(0),
		"coin_name":                   "",
		"is_test":                     false,
		"is_tip":                      false,
		"library_url":                 "https://reader.example.test/my/library",
		"series_title":                "The Lighthouse Keeper",
		"tenant_name":                 "Aoto Press",
	}
	for name, value := range overrides {
		data[name] = value
	}
	return data
}

// The mail of a refund names what was bought, what this refund returned, and
// what is left open: everything for a refund of part of the price, nothing a
// purchase refunded in full opened, and of a pack's coins none of those left.
// The total stands beside the price once an earlier refund makes it differ
// from this one, and a tip says nothing of reading.
func TestEmailCopyWritesAPurchaseRefundNotice(t *testing.T) {
	const links = "Open your purchases https://reader.example.test/my/library\n\n" +
		"If the button does not work, paste this URL into your browser. https://reader.example.test/my/library\n\n" +
		"This email was sent by Aoto Press."
	for _, testCase := range []struct {
		name      string
		locale    string
		overrides map[string]any
		wantText  string
	}{
		{
			name:   "in English for an episode refunded in full",
			locale: "en",
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: Episode 1\n\n" +
				"Amount refunded: ¥500 (JPY)\n\n" +
				"The purchase is refunded in full, so the episodes it opened are closed to you. You can buy them again on the site.\n\n" +
				links,
		},
		{
			name:   "in English for a second refund in part",
			locale: "en",
			overrides: map[string]any{
				"amount":         int64(100),
				"refunded_total": int64(300),
				"closed":         false,
			},
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: Episode 1\n\n" +
				"Amount refunded: ¥100 (JPY)\n\n" +
				"Refunded in total: ¥300 of the ¥500 paid\n\n" +
				"Only part of the price was refunded, so this refund does not close the episodes you bought.\n\n" +
				links,
		},
		{
			name:   "in English for a pack refunded in full in test mode",
			locale: "en",
			overrides: map[string]any{
				"coin_name":             "Points",
				"coin_pack_bonus_coins": int64(100),
				"coin_pack_coins":       int64(1000),
				"episode_title":         "",
				"is_test":               true,
				"series_title":          "",
			},
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"This was a purchase in the payment provider's test mode. No money was refunded.\n\n" +
				"Points: 1,100 (including 100 bonus)\n\n" +
				"Amount refunded: ¥500 (JPY)\n\n" +
				"The purchase is refunded in full, so the Points it gave you that are left have been taken back.\n\n" +
				links,
		},
		{
			name:   "in English for the rest of a series refunded in full",
			locale: "en",
			overrides: map[string]any{
				"amount":                      int64(2700),
				"refunded_total":              int64(2700),
				"price":                       int64(2700),
				"episode_title":               "",
				"series_bundle_episode_count": int64(2),
				"series_bundle_episodes": []any{
					map[string]any{"number": int64(2), "title": "The Storm"},
					map[string]any{"number": int64(3), "title": "The Lamp\nGoes Out"},
				},
			},
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"Series: The Lighthouse Keeper\n\nRemaining episodes: 2 episodes\n" +
				"Episode 2: The Storm\nEpisode 3: The Lamp Goes Out\n\n" +
				"Amount refunded: ¥2,700 (JPY)\n\n" +
				"The purchase is refunded in full, so the episodes it opened are closed to you. You can buy them again on the site.\n\n" +
				links,
		},
		{
			name:   "in English for a pack refunded in part",
			locale: "en",
			overrides: map[string]any{
				"amount":          int64(200),
				"refunded_total":  int64(200),
				"closed":          false,
				"coin_name":       "Points",
				"coin_pack_coins": int64(500),
				"episode_title":   "",
				"series_title":    "",
			},
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"Points: 500\n\n" +
				"Amount refunded: ¥200 (JPY)\n\n" +
				"Only part of the price was refunded, so none of the Points it gave you are taken back.\n\n" +
				links,
		},
		{
			name:      "in English for a tip",
			locale:    "en",
			overrides: map[string]any{"is_tip": true, "amount": int64(300), "refunded_total": int64(300), "price": int64(300)},
			wantText: "Aoto Press\n\nYour payment was refunded\n\n" +
				"Aoto Press has refunded a payment you made.\n\n" +
				"Series: The Lighthouse Keeper\n\nTip for the Authors of: Episode 1\n\n" +
				"Amount refunded: ¥300 (JPY)\n\n" +
				links,
		},
		{
			name:   "in Japanese for a refund in part",
			locale: "ja",
			overrides: map[string]any{
				"amount":         int64(200),
				"refunded_total": int64(200),
				"closed":         false,
			},
			wantText: "Aoto Press\n\n返金のお知らせ\n\n" +
				"Aoto Pressでお支払いいただいた代金を返金しました。\n\n" +
				"シリーズ「The Lighthouse Keeper」\n\nエピソード「Episode 1」\n\n" +
				"返金額は￥200 (JPY) です。\n\n" +
				"返金は代金の一部のため、この返金で購入したエピソードが読めなくなることはありません。\n\n" +
				"購入済み一覧を開く https://reader.example.test/my/library\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my/library\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "purchase_refund_notice",
				Locale:   testCase.locale,
				Data:     refundNoticeData(testCase.overrides),
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

func subscriptionStartedData(overrides map[string]any) map[string]any {
	data := map[string]any{
		"amount":       int64(980),
		"currency":     "JPY",
		"is_test":      false,
		"my_page_url":  "https://reader.example.test/my",
		"period_end":   "2026-04-02T00:00:00Z",
		"period_start": "2026-03-02T00:00:00Z",
		"plan_name":    "All you can read",
		"tenant_name":  "Aoto Press",
	}
	for name, value := range overrides {
		data[name] = value
	}
	return data
}

// The mail of a subscription's start names the plan, the price paid, and the
// period it covers, whose end is when the plan's episodes stay open until and
// the plan renews, and sends the reader to My Page to manage it. One started in
// the provider's test mode says no money was charged.
func TestEmailCopyWritesASubscriptionStarted(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		locale    string
		overrides map[string]any
		wantText  string
	}{
		{
			name:   "in English",
			locale: "en",
			wantText: "Aoto Press\n\nYour subscription has started\n\n" +
				"Thank you for subscribing on Aoto Press. Here is what your first payment covers.\n\n" +
				"Plan: All you can read\n\n" +
				"Price paid: ¥980 (JPY)\n\n" +
				"Period paid for: Mar 2, 2026, 9:00 AM to Apr 2, 2026, 9:00 AM\n\n" +
				"You can read the episodes the plan covers until Apr 2, 2026, 9:00 AM. The plan then renews automatically unless you cancel it.\n\n" +
				"To update your card, read your invoices, or cancel, choose Manage billing on My Page.\n\n" +
				"Open My Page https://reader.example.test/my\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:      "in Japanese in test mode",
			locale:    "ja",
			overrides: map[string]any{"is_test": true},
			wantText: "Aoto Press\n\nプランのご利用が始まりました\n\n" +
				"Aoto Pressのプランにお申し込みいただきありがとうございます。初回のお支払いの内容をお知らせします。\n\n" +
				"これは決済サービスのテストモードでのお申し込みです。料金は請求されていません。\n\n" +
				"プラン「All you can read」\n\n" +
				"お支払い金額は￥980 (JPY) です。\n\n" +
				"お支払いの対象期間は2026/03/02 9:00から2026/04/02 9:00までです。\n\n" +
				"2026/04/02 9:00まで、このプランの対象のエピソードを読めます。解約しない限り、その時点でプランは自動で更新されます。\n\n" +
				"カードの変更、請求書の確認、解約は、マイページの「支払いの管理」から行えます。\n\n" +
				"マイページを開く https://reader.example.test/my\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "subscription_started",
				Locale:   testCase.locale,
				Data:     subscriptionStartedData(testCase.overrides),
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

// subscriptionRenewedData is the second month of the plan whose first month
// subscriptionStartedData paid for.
func subscriptionRenewedData(overrides map[string]any) map[string]any {
	data := subscriptionStartedData(map[string]any{
		"period_end":   "2026-05-02T00:00:00Z",
		"period_start": "2026-04-02T00:00:00Z",
	})
	for name, value := range overrides {
		data[name] = value
	}
	return data
}

// The mail of a renewal names the plan, the price paid, and the new period it
// covers, whose end is when the plan's episodes now stay open until and the
// plan renews again, and sends the reader to My Page to manage it. One paid in
// the provider's test mode says no money was charged.
func TestEmailCopyWritesASubscriptionRenewed(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		locale    string
		overrides map[string]any
		wantText  string
	}{
		{
			name:   "in English",
			locale: "en",
			wantText: "Aoto Press\n\nYour subscription has been renewed\n\n" +
				"Thank you for staying subscribed on Aoto Press. Here is what your latest payment covers.\n\n" +
				"Plan: All you can read\n\n" +
				"Price paid: ¥980 (JPY)\n\n" +
				"Period paid for: Apr 2, 2026, 9:00 AM to May 2, 2026, 9:00 AM\n\n" +
				"You can now read the episodes the plan covers until May 2, 2026, 9:00 AM. The plan then renews again automatically unless you cancel it.\n\n" +
				"To update your card, read your invoices, or cancel, choose Manage billing on My Page.\n\n" +
				"Open My Page https://reader.example.test/my\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:      "in Japanese in test mode",
			locale:    "ja",
			overrides: map[string]any{"is_test": true},
			wantText: "Aoto Press\n\nプランが更新されました\n\n" +
				"Aoto Pressのプランを引き続きご利用いただきありがとうございます。今回のお支払いの内容をお知らせします。\n\n" +
				"これは決済サービスのテストモードでの更新です。料金は請求されていません。\n\n" +
				"プラン「All you can read」\n\n" +
				"お支払い金額は￥980 (JPY) です。\n\n" +
				"お支払いの対象期間は2026/04/02 9:00から2026/05/02 9:00までです。\n\n" +
				"2026/05/02 9:00まで、このプランの対象のエピソードを読めます。解約しない限り、その時点でプランは再び自動で更新されます。\n\n" +
				"カードの変更、請求書の確認、解約は、マイページの「支払いの管理」から行えます。\n\n" +
				"マイページを開く https://reader.example.test/my\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "subscription_renewed",
				Locale:   testCase.locale,
				Data:     subscriptionRenewedData(testCase.overrides),
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

// A notification mail names what it is about, links to it, and ends on where
// the reader chooses which mails they receive — except an announcement sent to
// every reader, which says so instead, since no setting could have stopped it.
// A title written over several lines is one line in the subject, which the
// SMTP client would otherwise refuse on every attempt.
func TestEmailCopyKeepsATitleOverSeveralLinesOnTheSubjectLine(t *testing.T) {
	for _, testCase := range []struct {
		name        string
		request     emailrenderer.Request
		wantSubject string
	}{
		{
			name: "an announcement title",
			request: emailrenderer.Request{
				Template: "reader_announcement_posted",
				Locale:   "en",
				Data: map[string]any{
					"announcement_title": "New terms \r\nof use",
					"announcements_url":  "https://reader.example.test/announcements",
					"sent_to_everyone":   true,
					"tenant_name":        "Aoto Press",
				},
			},
			wantSubject: "New terms of use",
		},
		{
			name: "a series title",
			request: emailrenderer.Request{
				Template: "reader_episode_published",
				Locale:   "en",
				Data: map[string]any{
					"episode_title": "The First Night",
					"episode_url":   "https://reader.example.test/series/S1/episodes/E1",
					"series_title":  "The Lighthouse\nKeeper",
					"settings_url":  "https://reader.example.test/settings/notifications",
					"tenant_name":   "Aoto Press",
				},
			},
			wantSubject: "The Lighthouse Keeper",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(testCase.request)
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if strings.ContainsAny(email.Subject, "\r\n") || !strings.Contains(email.Subject, testCase.wantSubject) {
				t.Fatalf("subject = %q, want one line naming %q", email.Subject, testCase.wantSubject)
			}
		})
	}
}

func TestEmailCopyWritesANotificationMail(t *testing.T) {
	for _, testCase := range []struct {
		name     string
		request  emailrenderer.Request
		wantText string
	}{
		{
			name: "an episode in English",
			request: emailrenderer.Request{
				Template: "reader_episode_published",
				Locale:   "en",
				Data: map[string]any{
					"episode_title": "The First Night",
					"episode_url":   "https://reader.example.test/series/S1/episodes/E1",
					"series_title":  "The Lighthouse Keeper",
					"settings_url":  "https://reader.example.test/settings/notifications",
					"tenant_name":   "Aoto Press",
				},
			},
			wantText: "Aoto Press\n\nA new episode has been published\n\n" +
				"Aoto Press published a new episode of a series or by an author you follow.\n\n" +
				"Series: The Lighthouse Keeper\n\nEpisode: The First Night\n\n" +
				"Read the episode https://reader.example.test/series/S1/episodes/E1\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/series/S1/episodes/E1\n\n" +
				"To choose which emails you receive, open your notification settings. https://reader.example.test/settings/notifications\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name: "an announcement to everyone in Japanese",
			request: emailrenderer.Request{
				Template: "reader_announcement_posted",
				Locale:   "ja",
				Data: map[string]any{
					"announcement_title": "New terms of use",
					"announcements_url":  "https://reader.example.test/announcements",
					"sent_to_everyone":   true,
					"tenant_name":        "Aoto Press",
				},
			},
			wantText: "Aoto Press\n\n新しいお知らせ\n\n" +
				"Aoto Pressからお知らせが届きました。\n\n" +
				"タイトルは「New terms of use」です。\n\n" +
				"お知らせを読む https://reader.example.test/announcements\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/announcements\n\n" +
				"このお知らせは、通知設定にかかわらずAoto Pressのすべての読者に送信されています。\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			request := testCase.request
			request.TimeZone = "UTC"
			email, err := emailCopy(request)
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
		})
	}
}

// A mail whose copy is the platform's own names the platform rather than a
// tenant, above the card and again in the footer.
func TestEmailCopyBrandsAPlatformMailWithThePlatform(t *testing.T) {
	email, err := emailCopy(emailrenderer.Request{
		Template: "platform_console_email_changed_notice",
		Locale:   "en",
		Data:     map[string]any{"console_name": "", "new_email": "new@example.com", "previous_email": "old@example.com"},
		TimeZone: "UTC",
	})
	if err != nil {
		t.Fatalf("emailCopy: %v", err)
	}
	want := "Publira\n\nYour Platform Console email address was changed\n\n" +
		"The email address on your Platform Console account was changed.\n\n" +
		"Before: old@example.com\n\nAfter: new@example.com\n\n" +
		"If you did not make this change, reset your password right away.\n\n" +
		"This email was sent by Publira."
	if email.Text != want {
		t.Errorf("text =\n%q\nwant\n%q", email.Text, want)
	}
}

// platformConsoleCopyCases are the cases of emailCopyCases mailed to an
// operator.
func platformConsoleCopyCases() []emailCopyCase {
	return slices.DeleteFunc(slices.Clone(emailCopyCases), func(testCase emailCopyCase) bool {
		return !strings.HasPrefix(testCase.request.Template, "platform_console_")
	})
}

// platformConsoleTerms are the names the catalogs give the Platform Console,
// which a mail under a name of its own no longer uses.
var platformConsoleTerms = map[string]string{
	"en":      "Platform Console",
	"ja":      "プラットフォーム管理画面",
	"ko":      "플랫폼 콘솔",
	"zh-Hans": "平台控制台",
	"zh-Hant": "平台主控台",
}

// Every mail to an operator calls the console by the saved name throughout, in
// every language, and by the catalog's own name while none is saved.
func TestEmailCopyNamesThePlatformConsole(t *testing.T) {
	const name = "Aoto Backstage"
	for _, testCase := range platformConsoleCopyCases() {
		for _, code := range locale.Supported {
			t.Run(testCase.name+" in "+code, func(t *testing.T) {
				term := platformConsoleTerms[code]
				request := testCase.request
				request.Locale = code
				request.TimeZone = "UTC"
				unnamed, err := emailCopy(request)
				if err != nil {
					t.Fatalf("emailCopy without a name: %v", err)
				}
				if !strings.Contains(unnamed.Subject, "Publira") || !strings.Contains(unnamed.Subject, term) {
					t.Errorf("subject without a name = %q, want it to name Publira and %q", unnamed.Subject, term)
				}
				if lines := strings.Split(unnamed.Text, "\n\n"); lines[0] != "Publira" || !strings.Contains(lines[1], term) || !strings.Contains(lines[len(lines)-1], "Publira") {
					t.Errorf("text without a name = %q, want it from Publira with %q in the heading", unnamed.Text, term)
				}

				request.Data = maps.Clone(request.Data)
				request.Data["console_name"] = name
				named, err := emailCopy(request)
				if err != nil {
					t.Fatalf("emailCopy with a name: %v", err)
				}
				if !strings.Contains(named.Subject, name) {
					t.Errorf("subject = %q, want it to name %q", named.Subject, name)
				}
				if lines := strings.Split(named.Text, "\n\n"); lines[0] != name || !strings.Contains(lines[1], name) || !strings.Contains(lines[2], name) || !strings.Contains(lines[len(lines)-1], name) {
					t.Errorf("text = %q, want %q as the sender, in the heading, the body, and the footer", named.Text, name)
				}
				for _, replaced := range []string{"Publira", term} {
					if strings.Contains(named.Subject+named.Text, replaced) {
						t.Errorf("the named mail still says %q: %q %q", replaced, named.Subject, named.Text)
					}
				}
			})
		}
	}
}

// A second factor notice says which factor changed and when, in the zone the
// mail is written for.
func TestEmailCopyWritesAnMfaChangedNotice(t *testing.T) {
	email, err := emailCopy(emailrenderer.Request{
		Template: "admin_console_mfa_changed_notice",
		Locale:   "en",
		Data: map[string]any{
			"change":      "passkey_removed",
			"changed_at":  "2030-01-15T12:00:00Z",
			"tenant_name": "Aoto Press",
		},
		TimeZone: "Asia/Tokyo",
	})
	if err != nil {
		t.Fatalf("emailCopy: %v", err)
	}
	want := "Aoto Press\n\nYour admin console multi-factor authentication was changed\n\n" +
		"A passkey was removed from your admin console account.\n\n" +
		"Changed at: Jan 15, 2030, 9:00 PM\n\n" +
		"If you did not make or request this change, reset your password right away and review your multi-factor authentication settings.\n\n" +
		"This email was sent by Aoto Press."
	if email.Text != want {
		t.Errorf("text =\n%q\nwant\n%q", email.Text, want)
	}
}

// A reader's second factor notice names who removed it, when, and whom to turn
// to when an authenticator they do not hold keeps them out.
func TestEmailCopyWritesAReaderMfaChangedNotice(t *testing.T) {
	email, err := emailCopy(emailrenderer.Request{
		Template: "reader_mfa_changed_notice",
		Locale:   "en",
		Data: map[string]any{
			"change":       "removed_by_staff",
			"changed_at":   "2030-01-15T12:00:00Z",
			"email":        "reader@example.com",
			"settings_url": "https://reader.example.test/settings/security",
			"tenant_name":  "Aoto Press",
		},
		TimeZone: "Asia/Tokyo",
	})
	if err != nil {
		t.Fatalf("emailCopy: %v", err)
	}
	want := "Aoto Press\n\nMulti-factor authentication was removed\n\n" +
		"The staff of Aoto Press removed multi-factor authentication from your account. Signing in no longer asks for a code.\n\n" +
		"Email address: reader@example.com\n\n" +
		"Changed at: Jan 15, 2030, 9:00 PM\n\n" +
		"If you did not make or request this change, reset your password right away and check multi-factor authentication under Security. If you cannot sign in, contact Aoto Press.\n\n" +
		"Open Security settings https://reader.example.test/settings/security\n\n" +
		"If the button does not work, paste this URL into your browser. https://reader.example.test/settings/security\n\n" +
		"This email was sent by Aoto Press."
	if email.Text != want {
		t.Errorf("text =\n%q\nwant\n%q", email.Text, want)
	}
}

// Every template in every language the platform serves: a key one catalog is
// missing would otherwise only surface as an unsent mail in that language.
func TestEmailCopyCoversEveryTemplateInEveryLocale(t *testing.T) {
	covered := map[string]bool{}
	for _, testCase := range emailCopyCases {
		covered[testCase.request.Template] = true
	}
	for template := range emailTemplates {
		if !covered[template] {
			t.Errorf("no case renders %s", template)
		}
	}

	for _, testCase := range emailCopyCases {
		for _, code := range locale.Supported {
			t.Run(testCase.name+" in "+code, func(t *testing.T) {
				request := testCase.request
				request.Locale = code
				request.TimeZone = "UTC"

				email, err := emailCopy(request)
				if err != nil {
					t.Fatalf("emailCopy: %v", err)
				}
				if strings.TrimSpace(email.Subject) == "" {
					t.Error("the mail has no subject")
				}
				if want, ok := testCase.subjects[code]; ok && email.Subject != want {
					t.Errorf("subject = %q, want %q", email.Subject, want)
				}
				if strings.Contains(email.Text, "\n\n\n") {
					t.Errorf("the mail has an empty line: %q", email.Text)
				}
				for name, value := range request.Data {
					if strings.HasSuffix(name, "_url") && !strings.Contains(email.Text, value.(string)) {
						t.Errorf("the mail does not carry %s", name)
					}
				}
			})
		}
	}
}

func TestEmailCopyRefusesAMailItCannotWord(t *testing.T) {
	if _, err := emailCopy(emailrenderer.Request{Template: "welcome_back", Locale: "en"}); err == nil {
		t.Error("emailCopy accepted a template it has no copy for")
	}
	if _, err := emailCopy(emailrenderer.Request{
		Template: "reader_password_reset",
		Locale:   "en",
		Data:     map[string]any{"reset_url": "https://reader.example.test/confirm-password?token=reset"},
		TimeZone: "UTC",
	}); err == nil {
		t.Error("emailCopy accepted a request with no tenant_name")
	}
	if _, err := emailCopy(emailrenderer.Request{
		Template: "reader_password_reset",
		Locale:   "en",
		Data: map[string]any{
			"expires_at":  "the fifteenth",
			"reset_url":   "https://reader.example.test/confirm-password?token=reset",
			"tenant_name": "Aoto Press",
		},
		TimeZone: "UTC",
	}); err == nil {
		t.Error("emailCopy accepted an expiry that is not a timestamp")
	}
	if _, err := emailCopy(emailrenderer.Request{
		Template: "purchase_receipt",
		Locale:   "en",
		Data: map[string]any{
			"amount":        int64(500),
			"currency":      "XYZ",
			"episode_title": "Episode 1",
			"expires_at":    "",
			"is_test":       false,
			"is_tip":        false,
			"library_url":   "https://reader.example.test/my/library",
			"purchased_at":  copyPurchasedAt,
			"series_title":  "The Lighthouse Keeper",
			"tenant_name":   "Aoto Press",
		},
		TimeZone: "UTC",
	}); err == nil {
		t.Error("emailCopy accepted a price in a currency it cannot write")
	}
}

func subscriptionPaymentFailedData(overrides map[string]any) map[string]any {
	data := map[string]any{
		"amount":       int64(980),
		"currency":     "JPY",
		"is_test":      false,
		"my_page_url":  "https://reader.example.test/my",
		"next_attempt": "2026-04-05T03:00:00Z",
		"period_end":   "2026-05-02T00:00:00Z",
		"plan_name":    "All you can read",
		"tenant_name":  "Aoto Press",
	}
	for name, value := range overrides {
		data[name] = value
	}
	return data
}

// The mail of a failed attempt names the plan and what the invoice asks for,
// when it is tried again where the provider said, and until when the plan's
// episodes stay open at the latest, and sends the reader to My Page to change
// the card. One attempted in the provider's test mode says no money is owed.
func TestEmailCopyWritesASubscriptionPaymentFailed(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		locale    string
		overrides map[string]any
		wantText  string
	}{
		{
			name:   "in English, tried again",
			locale: "en",
			wantText: "Aoto Press\n\nYour payment did not go through\n\n" +
				"We could not collect the payment that renews your subscription on Aoto Press.\n\n" +
				"Plan: All you can read\n\n" +
				"Amount due: ¥980 (JPY)\n\n" +
				"The payment will be tried again on Apr 5, 2026, 12:00 PM.\n\n" +
				"Until a payment goes through, you can read the episodes the plan covers until May 2, 2026, 9:00 AM at the latest. They close sooner if the subscription ends before then.\n\n" +
				"To keep reading, update your payment method under Manage billing on My Page.\n\n" +
				"Open My Page https://reader.example.test/my\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/my\n\n" +
				"This email was sent by Aoto Press.",
		},
		{
			name:      "in Japanese in test mode, naming no next attempt",
			locale:    "ja",
			overrides: map[string]any{"is_test": true, "next_attempt": ""},
			wantText: "Aoto Press\n\nお支払いが完了しませんでした\n\n" +
				"Aoto Pressのプランを更新するためのお支払いを受け付けられませんでした。\n\n" +
				"これは決済サービスのテストモードでのお支払いです。料金は請求されていません。\n\n" +
				"プラン「All you can read」\n\n" +
				"未払いの金額は￥980 (JPY) です。\n\n" +
				"お支払いが完了するまでは、遅くとも2026/05/02 9:00まで、このプランの対象のエピソードを読めます。それより前にプランが終了した場合は、その時点で読めなくなります。\n\n" +
				"引き続き読むには、マイページの「支払いの管理」から支払い方法を更新してください。\n\n" +
				"マイページを開く https://reader.example.test/my\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/my\n\n" +
				"このメールはAoto Pressから送信されています。",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "subscription_payment_failed",
				Locale:   testCase.locale,
				Data:     subscriptionPaymentFailedData(testCase.overrides),
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
			wantSubject := map[string]string{"en": "Aoto Press subscription payment failed", "ja": "Aoto Pressプランのお支払いが未完了です"}[testCase.locale]
			if email.Subject != wantSubject {
				t.Errorf("subject = %q, want %q", email.Subject, wantSubject)
			}
		})
	}
}

func subscriptionEndedData() map[string]any {
	return map[string]any{
		"ended_at":    "2026-05-02T00:00:00Z",
		"plan_name":   "All you can read",
		"plans_url":   "https://reader.example.test/plans",
		"tenant_name": "Aoto Press",
	}
}

// The mail of an ended subscription names the plan and when it ended, and sends the reader to the site's plans to subscribe again.
func TestEmailCopyWritesASubscriptionEnded(t *testing.T) {
	for _, testCase := range []struct {
		locale      string
		wantText    string
		wantSubject string
	}{
		{
			locale: "en",
			wantText: "Aoto Press\n\nYour subscription has ended\n\n" +
				"Your subscription on Aoto Press is over, and you will not be charged for it again.\n\n" +
				"Plan: All you can read\n\n" +
				"The subscription ended on May 2, 2026, 9:00 AM, and the episodes the plan covers are no longer open to you.\n\n" +
				"To read them again, choose a plan on the subscription plans page.\n\n" +
				"See plans https://reader.example.test/plans\n\n" +
				"If the button does not work, paste this URL into your browser. https://reader.example.test/plans\n\n" +
				"This email was sent by Aoto Press.",
			wantSubject: "Aoto Press subscription ended",
		},
		{
			locale: "ja",
			wantText: "Aoto Press\n\nプランのご利用が終了しました\n\n" +
				"Aoto Pressのプランのご利用が終了しました。今後このプランの料金が請求されることはありません。\n\n" +
				"プラン「All you can read」\n\n" +
				"ご利用は2026/05/02 9:00に終了し、このプランの対象のエピソードは読めなくなりました。\n\n" +
				"もう一度読むには、サブスクリプションプランのページからプランをお申し込みください。\n\n" +
				"プランを見る https://reader.example.test/plans\n\n" +
				"ボタンが使えない場合は、次のURLをブラウザーに貼り付けてください。 https://reader.example.test/plans\n\n" +
				"このメールはAoto Pressから送信されています。",
			wantSubject: "Aoto Pressプランのご利用終了",
		},
	} {
		t.Run(testCase.locale, func(t *testing.T) {
			email, err := emailCopy(emailrenderer.Request{
				Template: "subscription_ended",
				Locale:   testCase.locale,
				Data:     subscriptionEndedData(),
				TimeZone: "Asia/Tokyo",
			})
			if err != nil {
				t.Fatalf("emailCopy: %v", err)
			}
			if email.Text != testCase.wantText {
				t.Errorf("text =\n%q\nwant\n%q", email.Text, testCase.wantText)
			}
			if email.Subject != testCase.wantSubject {
				t.Errorf("subject = %q, want %q", email.Subject, testCase.wantSubject)
			}
		})
	}
}
