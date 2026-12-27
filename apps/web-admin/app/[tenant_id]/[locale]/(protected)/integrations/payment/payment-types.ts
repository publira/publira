import type * as ActionForm from "@publira/ui-components/action-form";

import type { StorePaymentSettingsFieldErrors } from "#lib/store-payment-settings";

/** Keyed by `credential_<field name>`, the name each credential posts as. */
export type TenantPaymentSettingsFieldErrors = Partial<Record<string, string>>;

export type TenantPaymentSettingsFormState =
  ActionForm.State<TenantPaymentSettingsFieldErrors>;

export type TenantPurchaseSettingsFieldErrors = Partial<
  Record<"appStoreUrl" | "googlePlayUrl" | "purchaseAvailability", string>
>;

export type TenantPurchaseSettingsFormState =
  ActionForm.State<TenantPurchaseSettingsFieldErrors>;

export type TenantTipSettingsFormState = ActionForm.State<{
  tipAmounts?: string;
}>;

export type TenantStorePaymentSettingsFormState =
  ActionForm.State<StorePaymentSettingsFieldErrors>;
