"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  toFormErrorMessage,
  toSubmittedFieldErrors,
} from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { toProviderCredentialUpdates } from "@publira/utils/provider-credential-form";
import { SECRET_UPDATE_MODE_REPLACE } from "@publira/utils/secret-update";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  checkboxOnFormSchema,
  flagOneFormSchema,
  isFormText,
  optionalAbsoluteUrlFormSchema,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  getPaymentProvider,
  removeTenantPaymentProvider,
  tenantPaymentSettingsCacheTag,
  upsertTenantPaymentProvider,
} from "#lib/payment-settings";
import { getTenantCurrency, tenantSiteCacheTag } from "#lib/public-api";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { refusedField, refusedForm } from "#lib/refused-form";
import {
  hasSecretKey,
  secretKeyFormInput,
  secretKeySchema,
  toSecretKeyUpdate,
} from "#lib/secret-key-form";
import {
  checkServiceAccountKey,
  MAX_SERVICE_ACCOUNT_KEY_BYTES,
} from "#lib/service-account-key";
import {
  tenantStorePaymentSettingsCacheTag,
  updateTenantStorePaymentSettings,
} from "#lib/store-payment-settings";
import { APP_PURCHASE_ROUTES } from "#lib/store-payment-settings-shared";
import { SURFACE_AVAILABILITIES } from "#lib/surface-availability";
import {
  tenantPurchaseSettingsCacheTag,
  updateTenantPurchaseSettings,
  updateTenantTipSettings,
} from "#lib/tenant-purchase-settings";
import {
  MAX_TIP_AMOUNTS,
  parseTipAmounts,
} from "#lib/tenant-tip-settings-shared";
import type { TipAmountsResult } from "#lib/tenant-tip-settings-shared";

import type {
  TenantPaymentSettingsFormState,
  TenantPurchaseSettingsFormState,
  TenantStorePaymentSettingsFormState,
  TenantTipSettingsFormState,
} from "../payment-types";

const optionalSecretSchema = z.preprocess(
  (value) => (isFormText(value) ? value : ""),
  z.string()
);

const tenantPaymentSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    // Absent while the select is locked, which keeps the stored currency.
    currency: z.preprocess(
      (value) => (isFormText(value) ? value.trim() : ""),
      z.string()
    ),
    enabled: checkboxOnFormSchema,
    provider: requiredTrimmedString(
      t("admin.settings.payment.validation.provider_invalid")
    ),
  });
};

/**
 * Reads a save of one provider's settings and checks it against the provider
 * the server registers under the id it names, then stores it as one of the
 * providers the tenant holds.
 */
const saveProviderSettings = async (
  formData: FormData,
  intent: "add" | "save"
): Promise<TenantPaymentSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantPaymentSettingsSchema(locale),
  ]);

  const formFields = {
    currency: "value",
    enabled: "value",
    provider: "value",
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, formFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, formFields, {
      hidden: ["provider"],
      locale,
    });
  }

  const declared = await withAdminSessionReauth(() =>
    getPaymentProvider(tenantId, parsed.data.provider, locale)
  );

  if (!declared.ok) {
    return { message: declared.message, ok: false };
  }

  const { currency } = parsed.data;

  if (currency && !declared.provider.currencies.includes(currency)) {
    return refusedField(
      "currency",
      t("admin.settings.payment.validation.currency_invalid"),
      locale
    );
  }

  const credentials = toProviderCredentialUpdates(
    formData,
    declared.provider.fields,
    {
      enabled: parsed.data.enabled,
      requiredMessage: t("admin.settings.payment.validation.field_required"),
    }
  );

  if (!credentials.ok) {
    return {
      fieldErrors: credentials.fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      upsertTenantPaymentProvider(
        {
          currency,
          tenantId,
          enabled: parsed.data.enabled,
          fields: credentials.fields,
          provider: declared.provider.id,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantPaymentSettingsCacheTag(tenantId));
  // The currency every price on the console is shown and entered in is read
  // from the public tenant read.
  updateTag(tenantSiteCacheTag(tenantId));

  const provider = declared.provider.displayName;

  return {
    message:
      intent === "add"
        ? t("admin.settings.payment.provider_added", { provider })
        : t("admin.settings.payment.provider_saved", { provider }),
    ok: true,
  };
};

/** Adds a provider beside the ones the tenant holds. */
export const addTenantPaymentProviderAction = async (
  _prevState: TenantPaymentSettingsFormState,
  formData: FormData
): Promise<TenantPaymentSettingsFormState> =>
  await saveProviderSettings(formData, "add");

/** Saves one of the providers the tenant holds, leaving the others alone. */
export const saveTenantPaymentProviderAction = async (
  _prevState: TenantPaymentSettingsFormState,
  formData: FormData
): Promise<TenantPaymentSettingsFormState> =>
  await saveProviderSettings(formData, "save");

const removePaymentProviderSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    provider: requiredTrimmedString(
      t("admin.settings.payment.validation.provider_invalid")
    ),
    // Whether the card asked to delete a provider removed before, which only
    // decides which sentence describes a provider that stays removed.
    retired: flagOneFormSchema,
  });
};

/**
 * Removes one of the providers the tenant holds, or deletes one it removed
 * before once nothing it sold in the last year can still be refunded.
 */
export const removeTenantPaymentProviderAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    removePaymentProviderSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      provider: "value",
      retired: "value",
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    removeTenantPaymentProvider(
      { provider: parsed.data.provider, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantPaymentSettingsCacheTag(tenantId));

  // The name is only the message's: a provider this build no longer
  // registers is still one the tenant can remove.
  const declared = await withAdminSessionReauth(() =>
    getPaymentProvider(tenantId, parsed.data.provider, locale)
  );

  const provider = declared.ok
    ? declared.provider.displayName
    : parsed.data.provider;

  if (!result.retired) {
    return {
      message: t("admin.settings.payment.provider_deleted", { provider }),
      ok: true,
    };
  }

  return {
    message: parsed.data.retired
      ? t("admin.settings.payment.provider_kept", { provider })
      : t("admin.settings.payment.provider_removed", { provider }),
    ok: true,
  };
};

const tenantPurchaseSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    appStoreUrl: optionalAbsoluteUrlFormSchema(
      ["https"],
      t("admin.settings.purchase.validation.app_store_url_invalid")
    ),
    googlePlayUrl: optionalAbsoluteUrlFormSchema(
      ["https"],
      t("admin.settings.purchase.validation.google_play_url_invalid")
    ),
    purchaseAvailability: z.enum(SURFACE_AVAILABILITIES, {
      error: t("admin.settings.purchase.validation.availability_invalid"),
    }),
  });
};

export const updateTenantPurchaseSettingsAction = async (
  _prevState: TenantPurchaseSettingsFormState,
  formData: FormData
): Promise<TenantPurchaseSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantPurchaseSettingsSchema(locale),
  ]);

  const fields = {
    appStoreUrl: { kind: "value", name: "app_store_url" },
    googlePlayUrl: { kind: "value", name: "google_play_url" },
    purchaseAvailability: { kind: "value", name: "purchase_availability" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantPurchaseSettings({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The settings screen and the series and episode forms that name the default
  // read it through a shared cache. The storefront's copies are dropped by the
  // API as the update lands.
  updateTag(tenantPurchaseSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.purchase.saved"),
    ok: true,
  };
};

const tenantTipSettingsSchema = z.object({
  // Read once the tenant's currency is known.
  amounts: z.array(z.string()),
  // The currency the form showed the amounts in.
  amountsCurrency: z.preprocess(
    (value) => (isFormText(value) ? value.trim() : ""),
    z.string()
  ),
  enabled: checkboxOnFormSchema,
});

/** What the card says of amounts {@link parseTipAmounts} refused. */
const tipAmountsMessage = async (
  result: Extract<TipAmountsResult, { ok: false }>,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (result.reason) {
    case "amount_invalid": {
      return t("admin.settings.tips.validation.amount_invalid", {
        amount: result.amount,
      });
    }

    case "duplicate": {
      return t("admin.settings.tips.validation.amount_duplicate", {
        amount: result.amount,
      });
    }

    case "too_many": {
      return t("admin.settings.tips.validation.too_many", {
        max: MAX_TIP_AMOUNTS,
      });
    }

    default: {
      return t("admin.settings.tips.validation.amounts_required");
    }
  }
};

export const updateTenantTipSettingsAction = async (
  _prevState: TenantTipSettingsFormState,
  formData: FormData
): Promise<TenantTipSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const fields = {
    amounts: { kind: "values", name: "tip_amounts" },
    amountsCurrency: { kind: "value", name: "tip_amounts_currency" },
    enabled: { kind: "value", name: "tips_enabled" },
  } as const;

  const parsed = tenantTipSettingsSchema.safeParse(
    toFormDataInput(formData, fields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { amountsCurrency, enabled } = parsed.data;
  // Read in the currency the tenant sells in now, never one the form claims.
  // A form opened before it changed was typed in the old one.
  const currency = await getTenantCurrency(tenantId);

  if (!currency) {
    return {
      message: t("admin.settings.tips.currency_unavailable"),
      ok: false,
    };
  }

  if (amountsCurrency !== currency) {
    return {
      message: t("admin.settings.tips.errors.currency_changed"),
      ok: false,
    };
  }

  const amounts = parseTipAmounts(parsed.data.amounts, currency, enabled);

  if (!amounts.ok) {
    return refusedField(
      "tip_amounts",
      await tipAmountsMessage(amounts, locale),
      locale
    );
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantTipSettings(
      { tenantId, tips: { amounts: amounts.amounts, enabled } },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors: result.tipAmountsError
        ? { tip_amounts: result.tipAmountsError }
        : undefined,
      message: result.message,
      ok: false,
    };
  }

  // The tips are read with the rest of the purchase settings, under their tag.
  // Store products are read uncached, and the storefront's copies are dropped
  // by the API as the update lands.
  updateTag(tenantPurchaseSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.tips.saved"),
    ok: true,
  };
};

const tenantStorePaymentSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const keyTooLarge = t(
    "admin.settings.store_payment.validation.key_too_large"
  );

  return z
    .object({
      appPurchaseRoute: z.enum(APP_PURCHASE_ROUTES, {
        error: t("admin.settings.store_payment.validation.route_invalid"),
      }),
      appStoreEnabled: checkboxOnFormSchema,
      googlePlayEnabled: checkboxOnFormSchema,
      issuerId: optionalSecretSchema.transform((value) => value.trim()),
      keyId: optionalSecretSchema.transform((value) => value.trim()),
      privateKey: secretKeySchema(keyTooLarge),
      serviceAccountKey: secretKeySchema(
        t("admin.settings.service_account_key.validation.too_large"),
        MAX_SERVICE_ACCOUNT_KEY_BYTES
      ),
    })
    .superRefine((value, ctx) => {
      if (value.appStoreEnabled) {
        if (value.issuerId === "") {
          ctx.addIssue({
            code: "custom",
            message: t(
              "admin.settings.store_payment.validation.issuer_id_required"
            ),
            path: ["issuerId"],
          });
        }

        if (value.keyId === "") {
          ctx.addIssue({
            code: "custom",
            message: t(
              "admin.settings.store_payment.validation.key_id_required"
            ),
            path: ["keyId"],
          });
        }

        if (!hasSecretKey(value.privateKey)) {
          ctx.addIssue({
            code: "custom",
            message: t(
              "admin.settings.store_payment.validation.private_key_required"
            ),
            path: ["privateKey"],
          });
        }
      }

      if (value.googlePlayEnabled && !hasSecretKey(value.serviceAccountKey)) {
        ctx.addIssue({
          code: "custom",
          message: t(
            "admin.settings.store_payment.validation.service_account_key_required"
          ),
          path: ["serviceAccountKey"],
        });
      }
    });
};

export const updateTenantStorePaymentSettingsAction = async (
  _prevState: TenantStorePaymentSettingsFormState,
  formData: FormData
): Promise<TenantStorePaymentSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantStorePaymentSettingsSchema(locale),
  ]);

  const fields = {
    appPurchaseRoute: { kind: "value", name: "app_purchase_route" },
    appStoreEnabled: { kind: "value", name: "app_store_enabled" },
    googlePlayEnabled: { kind: "value", name: "google_play_enabled" },
    issuerId: { kind: "value", name: "issuer_id" },
    keyId: { kind: "value", name: "key_id" },
    privateKey: { kind: "value", name: "private_key" },
    serviceAccountKey: { kind: "value", name: "service_account_key" },
  } as const;

  const parsed = schema.safeParse({
    ...toFormDataInput(formData, fields),
    privateKey: secretKeyFormInput(formData, fields.privateKey.name),
    serviceAccountKey: secretKeyFormInput(
      formData,
      fields.serviceAccountKey.name
    ),
  });

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const [privateKey, serviceAccountKey] = await Promise.all([
    toSecretKeyUpdate(parsed.data.privateKey),
    toSecretKeyUpdate(parsed.data.serviceAccountKey),
  ]);

  if (serviceAccountKey.mode === SECRET_UPDATE_MODE_REPLACE) {
    const key = await checkServiceAccountKey(serviceAccountKey.value, locale);

    if (!key.ok) {
      return refusedField(fields.serviceAccountKey.name, key.message, locale);
    }
  }

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      updateTenantStorePaymentSettings(
        {
          appPurchaseRoute: parsed.data.appPurchaseRoute,
          appStore: {
            enabled: parsed.data.appStoreEnabled,
            issuerId: parsed.data.issuerId,
            keyId: parsed.data.keyId,
            privateKey,
          },
          googlePlay: {
            enabled: parsed.data.googlePlayEnabled,
            serviceAccountKey,
          },
          tenantId,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, fields),
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantStorePaymentSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.store_payment.saved"),
    ok: true,
  };
};
