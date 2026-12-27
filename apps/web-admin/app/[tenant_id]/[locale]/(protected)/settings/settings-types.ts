import type * as ActionForm from "@publira/ui-components/action-form";

import type { TenantCrawlerSettingsFieldErrors } from "#lib/tenant-crawler-settings";
import type { TenantSiteVerificationFieldErrors } from "#lib/tenant-site-verification";
import type { TenantTaxSettingsFieldErrors } from "#lib/tenant-tax-settings";

export type TenantEmailRejectionActionState = ActionForm.State<{
  entries?: string;
}>;

export type TenantCrawlerSettingsActionState =
  ActionForm.State<TenantCrawlerSettingsFieldErrors>;

export type TenantSiteVerificationActionState =
  ActionForm.State<TenantSiteVerificationFieldErrors>;

export type TenantSignUpSettingsActionState = ActionForm.State<{
  closedMessage?: string;
}>;

export type TenantTaxSettingsActionState =
  ActionForm.State<TenantTaxSettingsFieldErrors>;
