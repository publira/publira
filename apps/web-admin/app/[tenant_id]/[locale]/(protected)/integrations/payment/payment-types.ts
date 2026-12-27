import type * as ActionForm from "@publira/ui-components/action-form";

/** Keyed by `credential_<field name>`, the name each credential posts as. */
export type TenantPaymentSettingsFieldErrors = Partial<Record<string, string>>;

export type TenantPaymentSettingsFormState =
  ActionForm.State<TenantPaymentSettingsFieldErrors>;

/** Each state below is keyed by the name its controls post as. */
export type TenantPurchaseSettingsFormState = ActionForm.State;

export type TenantTipSettingsFormState = ActionForm.State;

export type TenantStorePaymentSettingsFormState = ActionForm.State;
