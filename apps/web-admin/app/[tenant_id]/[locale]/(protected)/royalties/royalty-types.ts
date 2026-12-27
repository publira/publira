import type * as ActionForm from "@publira/ui-components/action-form";

export type RoyaltyCloseSettingsFieldErrors = Partial<
  Record<"autoCloseDay" | "closeMode", string>
>;

export type RoyaltyCloseSettingsFormState =
  ActionForm.State<RoyaltyCloseSettingsFieldErrors>;
