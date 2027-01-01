"use server";

import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  toFormErrorMessage,
  toSubmittedFieldErrors,
} from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import {
  COIN_CONTACT_MAX_LENGTH,
  COIN_EXPIRY_DAYS_MAX,
  COIN_ISSUER_NAME_MAX_LENGTH,
  COIN_NAME_MAX_LENGTH,
  COIN_NOTICE_MAX_LENGTH,
  COIN_PACK_LIMIT,
  COIN_TERMS_URL_MAX_LENGTH,
  coinNameField,
  coinsCacheTag,
  createCoinPack,
  readCoinPacksForWrite,
  reorderCoinPacks,
  retireCoinPack,
  updateCoinPack,
  updateCoinSettings,
} from "#lib/coins";
import type { CoinName, CoinSettingsFieldErrors } from "#lib/coins";
import { assertSameOrigin } from "#lib/csrf";
import {
  checkboxOnFormSchema,
  isFormText,
  nonNegativeIntFormSchema,
  optionalAbsoluteUrlFormSchema,
  optionalTrimmedString,
  requiredRecordId,
} from "#lib/form-schemas";
import { MAX_INT32 } from "#lib/int32";
import { getMessagesFor } from "#lib/messages";
import {
  parseTenantPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import { refusedField, refusedForm } from "#lib/refused-form";
import type { RefusedForm } from "#lib/refused-form";
import { parseReorderForm } from "#lib/reorder-form";
import type { ReorderResult } from "#lib/reorder-form";
import type { SettingsRequestResult } from "#lib/settings-request";
import { findTenantLocales } from "#lib/tenant-locales";

/** A whole number of days, blank for none stated yet. */
const expiryDaysSchema = (message: string) =>
  z.preprocess(
    (value) => {
      const raw = isFormText(value) ? value.trim() : "";

      if (raw === "") {
        return 0;
      }

      return /^\d+$/u.test(raw) ? Number(raw) : undefined;
    },
    z
      .number({ error: message })
      .int(message)
      .min(0, message)
      .max(COIN_EXPIRY_DAYS_MAX, message)
  );

const coinSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    coinName: optionalTrimmedString(),
    coinUnitAmount: rawPriceFormSchema,
    contact: optionalTrimmedString(
      COIN_CONTACT_MAX_LENGTH,
      t("admin.coins.settings.validation.contact_invalid")
    ),
    currency: optionalTrimmedString(),
    enabled: checkboxOnFormSchema,
    expiryDays: expiryDaysSchema(
      t("admin.coins.settings.validation.expiry_days_invalid")
    ),
    issuerName: optionalTrimmedString(
      COIN_ISSUER_NAME_MAX_LENGTH,
      t("admin.coins.settings.validation.issuer_name_invalid")
    ),
    notice: optionalTrimmedString(
      COIN_NOTICE_MAX_LENGTH,
      t("admin.coins.settings.validation.notice_invalid")
    ),
    selling: checkboxOnFormSchema,
    termsUrl: optionalAbsoluteUrlFormSchema(
      ["https", "http"],
      t("admin.coins.settings.validation.terms_url_invalid"),
      COIN_TERMS_URL_MAX_LENGTH
    ),
  });
};

/** The names a settings form posted, and the fields that refused theirs. */
interface PostedCoinNames {
  fieldErrors: CoinSettingsFieldErrors;
  names: CoinName[];
}

/**
 * The names a settings form posted, one field per language the site offers.
 * The default language's is required whether or not coins are on, so the word
 * readers fall back to is never missing; the others may be left empty, which
 * removes that name.
 */
const parseCoinNames = async (
  formData: FormData,
  locales: { defaultLocale: Locale; supportedLocales: readonly Locale[] },
  locale: Locale
): Promise<PostedCoinNames> => {
  const t = await getMessagesFor(locale);
  const nameSchema = optionalTrimmedString(Number.MAX_SAFE_INTEGER);
  const names: CoinName[] = [];
  const fieldErrors: CoinSettingsFieldErrors = {};

  for (const code of locales.supportedLocales) {
    const parsed = nameSchema.safeParse(formData.get(coinNameField(code)));
    const name = parsed.success ? parsed.data : "";

    if (name === "") {
      if (code === locales.defaultLocale) {
        fieldErrors[coinNameField(code)] = t(
          "admin.coins.settings.validation.default_name_required",
          { language: getLocaleLabel(code) }
        );
      }

      continue;
    }

    if ([...name].length > COIN_NAME_MAX_LENGTH) {
      fieldErrors[coinNameField(code)] = t(
        "admin.coins.settings.validation.name_invalid",
        { count: COIN_NAME_MAX_LENGTH }
      );
      continue;
    }

    names.push({ locale: code, name });
  }

  return { fieldErrors, names };
};

export const updateCoinSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    coinSettingsSchema(locale),
  ]);

  const fields = {
    coinName: { kind: "value", name: "coin_name" },
    coinUnitAmount: { kind: "value", name: "coin_unit_amount" },
    contact: "value",
    currency: "value",
    enabled: "value",
    expiryDays: { kind: "value", name: "expiry_days" },
    issuerName: { kind: "value", name: "issuer_name" },
    notice: "value",
    selling: "value",
    termsUrl: { kind: "value", name: "terms_url" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const input = parsed.data;

  const locales = await findTenantLocales(tenantId);

  if (!locales) {
    return {
      message: t("admin.coins.settings.locales_unavailable"),
      ok: false,
    };
  }

  const [{ fieldErrors, names }, coinUnitAmount] = await Promise.all([
    parseCoinNames(formData, locales, locale),
    parseTenantPrice(
      input.coinUnitAmount,
      input.currency,
      tenantId,
      locale,
      t("admin.coins.settings.validation.unit_amount_invalid")
    ),
  ]);

  if (!coinUnitAmount.ok) {
    fieldErrors.coin_unit_amount = coinUnitAmount.message;
  }

  // The API names only the first of these it finds missing, so the form
  // names every one of them at once.
  if (input.enabled) {
    const required = [
      [
        coinUnitAmount.ok && coinUnitAmount.value === 0,
        "coin_unit_amount",
        t("admin.coins.settings.validation.unit_amount_required"),
      ],
      [
        input.expiryDays === 0,
        "expiry_days",
        t("admin.coins.settings.validation.expiry_days_required"),
      ],
      [
        input.issuerName === "",
        "issuer_name",
        t("admin.coins.settings.validation.issuer_name_required"),
      ],
      [
        input.termsUrl === "",
        "terms_url",
        t("admin.coins.settings.validation.terms_url_required"),
      ],
      [
        input.contact === "",
        "contact",
        t("admin.coins.settings.validation.contact_required"),
      ],
      [
        input.notice === "",
        "notice",
        t("admin.coins.settings.validation.notice_required"),
      ],
    ] as const;

    for (const [missing, field, message] of required) {
      if (missing && !fieldErrors[field]) {
        fieldErrors[field] = message;
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0 || !coinUnitAmount.ok) {
    return { fieldErrors, message: t("errors.validation"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateCoinSettings(
      {
        coinName: input.coinName || t("admin.coins.fallback_name"),
        currency: coinUnitAmount.currency,
        defaultLocale: locales.defaultLocale,
        settings: {
          names,
          coinUnitAmount: coinUnitAmount.value,
          contact: input.contact,
          enabled: input.enabled,
          expiryDays: input.expiryDays,
          issuerName: input.issuerName,
          notice: input.notice,
          selling: input.selling,
          termsUrl: input.termsUrl,
        },
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, fields),
      message: result.message,
      ok: false,
    };
  }

  updateTag(coinsCacheTag(tenantId));

  return { message: t("admin.coins.settings.saved"), ok: true };
};

const packFieldsSchema = async (coinName: string, locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    bonusCoins: nonNegativeIntFormSchema(
      t("admin.coins.packs.validation.bonus_coins_invalid", {
        coin_name: coinName,
      })
    ),
    coins: z.preprocess(
      (value) => {
        const raw = isFormText(value) ? value.trim() : "";

        return /^\d+$/u.test(raw) ? Number(raw) : undefined;
      },
      z
        .number({
          error: t("admin.coins.packs.validation.coins_invalid", {
            coin_name: coinName,
          }),
        })
        .int()
        .min(
          1,
          t("admin.coins.packs.validation.coins_invalid", {
            coin_name: coinName,
          })
        )
        .max(
          MAX_INT32,
          t("admin.coins.packs.validation.coins_invalid", {
            coin_name: coinName,
          })
        )
    ),
    onSale: checkboxOnFormSchema,
    price: rawPriceFormSchema,
    priceCurrency: optionalTrimmedString(),
  });
};

const packFormFields = {
  bonusCoins: { kind: "value", name: "bonus_coins" },
  coins: "value",
  onSale: { kind: "value", name: "on_sale" },
  price: "value",
  priceCurrency: { kind: "value", name: "price_currency" },
} as const;

const rowFormFields = {
  coinName: { kind: "value", name: "coin_name" },
  id: { kind: "value", name: "coin_pack_id" },
} as const;

/**
 * The coins, the bonus, and the price a pack form posted, with the price read
 * in the tenant's currency. A pack is never free, and the API refuses one
 * whose coins and bonus together pass what it counts in.
 */
const parsePackFields = async (
  formData: FormData,
  tenantId: string,
  coinName: string,
  locale: Locale
): Promise<
  | {
      ok: true;
      pack: {
        bonusCoins: number;
        coins: number;
        currency: string;
        onSale: boolean;
        price: number;
      };
    }
  | RefusedForm
  | { ok: false; message: string }
> => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    packFieldsSchema(coinName, locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, packFormFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, packFormFields, { locale });
  }

  const { bonusCoins, coins, onSale } = parsed.data;

  if (coins + bonusCoins > MAX_INT32) {
    return refusedField(
      "coins",
      t("admin.coins.packs.validation.total_too_large", {
        coin_name: coinName,
      }),
      locale
    );
  }

  const price = await parseTenantPrice(
    parsed.data.price,
    parsed.data.priceCurrency,
    tenantId,
    locale,
    t("admin.coins.packs.validation.price_invalid")
  );

  if (!price.ok) {
    return refusedPrice(price, "price", locale);
  }

  if (price.value <= 0) {
    return refusedField(
      "price",
      t("admin.coins.packs.validation.price_invalid"),
      locale
    );
  }

  return {
    ok: true,
    pack: {
      bonusCoins,
      coins,
      onSale,
      currency: price.currency,
      price: price.value,
    },
  };
};

/** Adds a pack after the tenant's other packs. */
export const createCoinPackAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = z
    .object({
      coinName: optionalTrimmedString(),
    })
    .safeParse(
      toFormDataInput(formData, {
        coinName: rowFormFields.coinName,
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const coinName = parsed.data.coinName || t("admin.coins.fallback_name");

  const fields = await parsePackFields(formData, tenantId, coinName, locale);

  if (!fields.ok) {
    return fields;
  }

  const result = await withAdminSessionReauth(async () => {
    const current = await readCoinPacksForWrite(tenantId, locale);

    if (!current.ok) {
      return current;
    }

    if (current.packs.length >= COIN_PACK_LIMIT) {
      return {
        message: t("admin.coins.packs.validation.limit", {
          count: COIN_PACK_LIMIT,
        }),
        ok: false as const,
      };
    }

    const sortOrder =
      Math.max(-1, ...current.packs.map((pack) => pack.sortOrder)) + 1;

    return createCoinPack(
      { coinName, tenantId, pack: { ...fields.pack, sortOrder } },
      locale
    );
  });

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(coinsCacheTag(tenantId));

  return { message: t("admin.coins.packs.created"), ok: true };
};

type UpdatePackResult = SettingsRequestResult<
  object,
  Pick<RefusedForm, "fieldErrors">
>;

/**
 * Saves a pack's row. A pack that has been sold keeps the coins, the bonus,
 * and the price a purchase of it bought, so only whether it is on sale is read
 * from its form; every pack keeps the place it holds in the list.
 */
export const updateCoinPackAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = z
    .object({
      coinName: optionalTrimmedString(),
      id: requiredRecordId(t("admin.coins.packs.validation.not_found")),
      onSale: checkboxOnFormSchema,
    })
    .safeParse(
      toFormDataInput(formData, {
        ...rowFormFields,
        onSale: packFormFields.onSale,
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, onSale } = parsed.data;
  const coinName = parsed.data.coinName || t("admin.coins.fallback_name");

  const result = await withAdminSessionReauth<UpdatePackResult>(async () => {
    const current = await readCoinPacksForWrite(tenantId, locale);

    if (!current.ok) {
      return current;
    }

    const stored = current.packs.find((pack) => pack.id === id);

    if (!stored) {
      return {
        message: t("admin.coins.packs.validation.not_found"),
        ok: false as const,
      };
    }

    if (stored.sold) {
      return updateCoinPack(
        {
          coinName,
          id,
          tenantId,
          pack: { ...stored, currency: "", onSale },
        },
        locale
      );
    }

    const fields = await parsePackFields(formData, tenantId, coinName, locale);

    if (!fields.ok) {
      return fields;
    }

    return updateCoinPack(
      {
        coinName,
        id,
        tenantId,
        pack: { ...fields.pack, sortOrder: stored.sortOrder },
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  updateTag(coinsCacheTag(tenantId));

  return { message: t("admin.coins.packs.updated"), ok: true };
};

export const retireCoinPackAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = z
    .object({
      id: requiredRecordId(t("admin.coins.packs.validation.not_found")),
    })
    .safeParse(
      toFormDataInput(formData, {
        id: rowFormFields.id,
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    retireCoinPack({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(coinsCacheTag(tenantId));

  return { message: t("admin.coins.packs.retired"), ok: true };
};

export const reorderCoinPacksAction = async (
  formData: FormData
): Promise<ReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = parseReorderForm(
    formData,
    t("admin.coins.packs.reorder_failed")
  );

  if (!parsed.ok) {
    return parsed;
  }

  const result = await withAdminSessionReauth(() =>
    reorderCoinPacks({ ...parsed.value, tenantId }, locale)
  );

  // Dropped on a refusal too: a refused order was composed from a list that
  // has changed since.
  updateTag(coinsCacheTag(tenantId));

  return result.ok ? { ok: true } : { message: result.message, ok: false };
};
