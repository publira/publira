import type * as ActionForm from "@publira/ui-components/action-form";

import type { TenantSmtpSettings } from "#lib/email-settings";

export type TenantEmailSettingsFormState =
  | (ActionForm.Result<{
      encryption?: string;
      password?: string;
      username?: string;
    }> &
      ({ ok: true; settings: TenantSmtpSettings } | { ok: false }))
  | null;

export type TenantSmtpTestFormState =
  | (ActionForm.Result & ({ ok: true; recipientEmail: string } | { ok: false }))
  | null;

/**
 * Keyed by the name each control posts as: `domain`, and `credential_<field
 * name>` for a credential the provider declares.
 */
export type TenantInboundEmailSettingsFieldErrors = Partial<
  Record<string, string>
>;

export type TenantInboundEmailSettingsFormState =
  ActionForm.State<TenantInboundEmailSettingsFieldErrors>;
