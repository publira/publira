"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { parseInstant, toInstantIsoString } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { listAllEpisodesForTenant } from "#lib/episode";
import {
  boundedIntFormSchema,
  isFormText,
  nonNegativeIntFormSchema,
  optionalRecordId,
  requiredRecordId,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  parseTenantPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import {
  createPromotionCode,
  deletePromotionCode,
  promotionCodesCacheTag,
  setPromotionCodePaused,
  updatePromotionCode,
} from "#lib/promotion-code";
import type { PromotionCodeLimitsInput } from "#lib/promotion-code";
import {
  PROMOTION_CODE_DISCOUNT_KINDS,
  PROMOTION_CODE_TARGET_KINDS,
} from "#lib/promotion-code-shared";
import type { ListPromotionCodeTargetOptionsResult } from "#lib/promotion-code-shared";
import { refusedField, refusedForm } from "#lib/refused-form";
import type { RefusedForm } from "#lib/refused-form";
import { readTenantTimeZone } from "#lib/tenant-timezone";
import { listVolumesForTenant } from "#lib/volume";

import { promotionCodeListQuery } from "./search-params";

/** A code the API takes: 1 to 32 ASCII letters and digits. */
const CODE_RE = /^[A-Za-z0-9]{1,32}$/u;

/** An instant the form posted, or a blank for no bound. */
const instantFormSchema = z.preprocess(
  (value) => (isFormText(value) ? value : ""),
  z.string()
);

/** A blank limit is no limit, which the API takes as `0`. */
const limitsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    endsAt: instantFormSchema,
    maxRedemptions: nonNegativeIntFormSchema(
      t("admin.promotion_codes.validation.limit_invalid")
    ),
    maxRedemptionsPerReader: nonNegativeIntFormSchema(
      t("admin.promotion_codes.validation.limit_invalid")
    ),
    startsAt: instantFormSchema,
  });
};

const limitsFormFields = {
  endsAt: { kind: "value", name: "ends_at" },
  maxRedemptions: { kind: "value", name: "max_redemptions" },
  maxRedemptionsPerReader: {
    kind: "value",
    name: "max_redemptions_per_reader",
  },
  startsAt: { kind: "value", name: "starts_at" },
} as const;

/**
 * The window a form posted, as the two instants the API takes, each blank for
 * no bound. Each field carries the instant the form resolved in the zone it
 * was rendered in; a leftover wall clock (no JS) is read in `timeZone`. An end
 * at or before the start is refused here as the API refuses it, so the
 * operator is answered beside the field.
 */
const toWindow = async (
  input: { endsAt: string; startsAt: string },
  timeZone: string,
  locale: Locale
): Promise<{ endsAt: string; ok: true; startsAt: string } | RefusedForm> => {
  const t = await getMessagesFor(locale);
  const startsAt = toInstantIsoString(input.startsAt, timeZone);
  const endsAt = toInstantIsoString(input.endsAt, timeZone);
  const start = parseInstant(startsAt);
  const end = parseInstant(endsAt);

  // A value that names no instant converts to "", which reads as no bound,
  // so it is told apart from a field left blank by what was posted.
  if (input.startsAt.trim() && !start) {
    return refusedField(
      "starts_at",
      t("admin.promotion_codes.validation.starts_at_invalid"),
      locale
    );
  }

  if (input.endsAt.trim() && !end) {
    return refusedField(
      "ends_at",
      t("admin.promotion_codes.validation.ends_at_invalid"),
      locale
    );
  }

  if (start && end && Temporal.Instant.compare(end, start) <= 0) {
    return refusedField(
      "ends_at",
      t("admin.promotion_codes.validation.ends_before_starts"),
      locale
    );
  }

  return { endsAt, startsAt, ok: true };
};

const createSchema = async (locale: Locale) => {
  const [t, limits] = await Promise.all([
    getMessagesFor(locale),
    limitsSchema(locale),
  ]);

  return limits.extend({
    code: z
      .string({ error: t("admin.promotion_codes.validation.code_invalid") })
      .trim()
      .regex(CODE_RE, t("admin.promotion_codes.validation.code_invalid"))
      .transform((value) => value.toUpperCase()),
    discountCurrency: z.string().trim().catch(""),
    discountKind: z.enum(PROMOTION_CODE_DISCOUNT_KINDS, {
      error: t("admin.promotion_codes.validation.discount_kind_required"),
    }),
    discountValue: rawPriceFormSchema,
    targetId: optionalRecordId(
      t("admin.promotion_codes.validation.target_missing")
    ),
    targetKind: z.enum(PROMOTION_CODE_TARGET_KINDS, {
      error: t("admin.promotion_codes.validation.target_kind_required"),
    }),
  });
};

/**
 * The discount the form posted: a whole percentage from 1 to 100, or an
 * amount of at least the currency's smallest unit, read in the currency the
 * tenant sells in now as every price is.
 */
const toDiscountValue = async (
  input: {
    discountCurrency: string;
    discountKind: "amount" | "percent";
    discountValue: string;
    tenantId: string;
  },
  locale: Locale
): Promise<
  | { currency: string; ok: true; value: number }
  | RefusedForm
  | { message: string; ok: false }
> => {
  const t = await getMessagesFor(locale);

  if (input.discountKind === "percent") {
    const percent = boundedIntFormSchema(
      t("admin.promotion_codes.validation.percent_invalid"),
      { max: 100, min: 1 }
    ).safeParse(input.discountValue);

    return percent.success
      ? { currency: "", ok: true, value: percent.data }
      : refusedField(
          "discount_value",
          t("admin.promotion_codes.validation.percent_invalid"),
          locale
        );
  }

  const price = await parseTenantPrice(
    input.discountValue,
    input.discountCurrency,
    input.tenantId,
    locale,
    t("admin.promotion_codes.validation.amount_invalid")
  );

  if (!price.ok) {
    return refusedPrice(price, "discount_value", locale);
  }

  if (price.value <= 0) {
    return refusedField(
      "discount_value",
      t("admin.promotion_codes.validation.amount_invalid"),
      locale
    );
  }

  return { currency: price.currency, ok: true, value: price.value };
};

/** Creates the code the new screen submitted and opens it in the drawer. */
export const createPromotionCodeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const fields = {
    ...limitsFormFields,
    code: "value",
    discountCurrency: { kind: "value", name: "discount_currency" },
    discountKind: { kind: "value", name: "discount_kind" },
    discountValue: { kind: "value", name: "discount_value" },
    targetId: { kind: "value", name: "target_id" },
    targetKind: { kind: "value", name: "target_kind" },
  } as const;

  const schema = await createSchema(locale);

  const parsed = schema
    .superRefine((value, context) => {
      if (value.targetKind !== "catalog" && value.targetId === "") {
        context.addIssue({
          code: "custom",
          message: t("admin.promotion_codes.validation.target_missing"),
          path: ["targetId"],
        });
      }
    })
    .safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const [discount, timeZone] = await Promise.all([
    toDiscountValue({ ...parsed.data, tenantId }, locale),
    readTenantTimeZone(tenantId),
  ]);

  if (!discount.ok) {
    return discount;
  }

  if (!timeZone) {
    return { message: t("admin.common.time_zone_unavailable.save"), ok: false };
  }

  const window = await toWindow(parsed.data, timeZone, locale);

  if (!window.ok) {
    return window;
  }

  const limits: PromotionCodeLimitsInput = {
    endsAt: window.endsAt,
    maxRedemptions: parsed.data.maxRedemptions,
    maxRedemptionsPerReader: parsed.data.maxRedemptionsPerReader,
    startsAt: window.startsAt,
  };

  const result = await withAdminSessionReauth(() =>
    createPromotionCode(
      {
        code: parsed.data.code,
        currency: discount.currency,
        discountKind: parsed.data.discountKind,
        discountValue: discount.value,
        targetId: parsed.data.targetId,
        targetKind: parsed.data.targetKind,
        limits,
        tenantId,
      },
      locale
    )
  );

  // A code in use, a discount out of range, or a window the API refused
  // comes back as the error on its field.
  if (!result.ok) {
    return result;
  }

  updateTag(promotionCodesCacheTag(tenantId));

  // The code exists, so staying on this form would only invite a second one.
  redirect(
    `/promotion-codes${promotionCodeListQuery({ code: result.code.id })}&created=1`
  );
};

const codeIdSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("admin.promotion_codes.validation.code_missing"));
};

/**
 * Saves the window and the limits the drawer's edit form submitted, and goes
 * back to the code's terms on the page of the list it was opened from.
 */
export const updatePromotionCodeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, limits, codeId] = await Promise.all([
    getMessagesFor(locale),
    limitsSchema(locale),
    codeIdSchema(locale),
  ]);

  const fields = {
    ...limitsFormFields,
    id: { kind: "value", name: "promotion_code_id" },
    listToken: { kind: "value", name: "list_token" },
  } as const;

  const parsed = limits
    .extend({
      id: codeId,
      listToken: z.string().trim().catch(""),
    })
    .safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["id"], locale });
  }

  const { id, listToken } = parsed.data;

  const timeZone = await readTenantTimeZone(tenantId);

  if (!timeZone) {
    return { message: t("admin.common.time_zone_unavailable.save"), ok: false };
  }

  const window = await toWindow(parsed.data, timeZone, locale);

  if (!window.ok) {
    return window;
  }

  const result = await withAdminSessionReauth(() =>
    updatePromotionCode(
      {
        id,
        tenantId,
        limits: {
          endsAt: window.endsAt,
          maxRedemptions: parsed.data.maxRedemptions,
          maxRedemptionsPerReader: parsed.data.maxRedemptionsPerReader,
          startsAt: window.startsAt,
        },
      },
      locale
    )
  );

  if (!result.ok) {
    return result;
  }

  updateTag(promotionCodesCacheTag(tenantId));

  redirect(
    `/promotion-codes${promotionCodeListQuery({ code: id, token: listToken })}&saved=1`
  );
};

/**
 * Pauses the code the drawer shows, or resumes it, as the button posted. The
 * drawer is re-rendered from the cleared reads, so it shows the code as it
 * now stands, and success is a toast.
 */
export const setPromotionCodePausedAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, codeId] = await Promise.all([
    getMessagesFor(locale),
    codeIdSchema(locale),
  ]);

  const parsed = z
    .object({
      id: codeId,
      paused: z.enum(["0", "1"]).transform((value) => value === "1"),
    })
    .safeParse(
      toFormDataInput(formData, {
        id: { kind: "value", name: "promotion_code_id" },
        paused: "value",
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    setPromotionCodePaused({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return result;
  }

  updateTag(promotionCodesCacheTag(tenantId));

  return {
    message: parsed.data.paused
      ? t("admin.promotion_codes.paused", { code: result.code.code })
      : t("admin.promotion_codes.resumed", { code: result.code.code }),
    ok: true,
  };
};

/** Deletes the code the drawer shows, and closes the drawer on the list. */
export const deletePromotionCodeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const codeId = await codeIdSchema(locale);

  const parsed = z
    .object({
      id: codeId,
      listToken: z.string().trim().catch(""),
    })
    .safeParse(
      toFormDataInput(formData, {
        id: { kind: "value", name: "promotion_code_id" },
        listToken: { kind: "value", name: "list_token" },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deletePromotionCode({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return result;
  }

  updateTag(promotionCodesCacheTag(tenantId));

  const query = promotionCodeListQuery({ token: parsed.data.listToken });
  const separator = query === "?" ? "" : "&";

  redirect(`/promotion-codes${query}${separator}deleted=1`);
};

const targetOptionsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    kind: z.enum(["episode", "volume"]),
    seriesId: requiredRecordId(
      t("admin.promotion_codes.validation.series_missing")
    ),
  });
};

/**
 * The episodes or the volumes of the series the target picker chose, for the
 * picker beside it. This Server Action only reads them; the same-origin check
 * applies to mutations.
 */
export const listPromotionCodeTargetOptionsAction = async (input: {
  kind: string;
  seriesId: string;
  tenantId: string;
}): Promise<ListPromotionCodeTargetOptionsResult> => {
  const { locale, tenantId } = await getActionContext(input.tenantId);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    targetOptionsSchema(locale),
  ]);

  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
      options: [],
    };
  }

  // The tenant comes from the client, and the volumes and episodes are read
  // with the service credential, which answers for any tenant.
  await verifyAdminSession(tenantId);

  if (parsed.data.kind === "volume") {
    const result = await listVolumesForTenant(
      { seriesId: parsed.data.seriesId, tenantId },
      locale
    );

    return result.ok
      ? {
          ok: true,
          options: result.volumes.map((volume) => ({
            id: volume.id,
            label: volume.title || volume.publicId,
          })),
        }
      : { message: result.message, ok: false, options: [] };
  }

  const result = await listAllEpisodesForTenant(
    { seriesId: parsed.data.seriesId, tenantId },
    locale
  );

  return result.ok
    ? {
        ok: true,
        options: result.episodes.map((episode) => ({
          id: episode.id,
          label: t("admin.promotion_codes.form.target_option", {
            id: episode.publicId,
            title: episode.title,
          }),
        })),
      }
    : { message: result.message, ok: false, options: [] };
};
