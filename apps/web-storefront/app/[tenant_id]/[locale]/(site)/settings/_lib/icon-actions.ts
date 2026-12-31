"use server";

import type { Locale } from "@publira/i18n";
import { sharedRpcErrorMessage } from "@publira/i18n/catalog";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { checkAccountIconFile } from "#lib/account-icon";
import type { AccountIconFileProblem } from "#lib/account-icon";
import {
  accountCacheTag,
  deleteMyIcon,
  selectMyIcon,
  uploadMyIcon,
} from "#lib/auth";
import type { IconChangeOutcome } from "#lib/auth";
import { tenantIdFormSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import type { StorefrontMessageAccessor } from "#lib/messages";
import { SETTINGS_RETURN_TO } from "#lib/settings-paths";

/** What the settings screen shows: the outcome in the reader's language. */
export interface IconActionResult {
  message: string;
  ok: boolean;
}

const fileProblemMessage = (
  problem: AccountIconFileProblem,
  t: StorefrontMessageAccessor
): string => {
  switch (problem) {
    case "too-large": {
      return t("storefront.settings.validation.icon_too_large");
    }

    case "too-small": {
      return t("storefront.settings.validation.icon_too_small");
    }

    case "unsupported": {
      return t("storefront.settings.validation.icon_unsupported");
    }

    default: {
      return problem satisfies never;
    }
  }
};

const iconFormSchema = async (locale: Locale) =>
  z.object({
    locale: localeFormSchema,
    tenantId: await tenantIdFormSchema(locale),
  });

/**
 * The outcome of a change the API was asked for. A change it made refreshes
 * the private account read, so the site header redraws the icon along with
 * the screen the Action was called from.
 */
const settle = async (
  outcome: IconChangeOutcome,
  { locale, tenantId }: { locale: Locale; tenantId: string },
  messages: { done: string; failed: string }
): Promise<IconActionResult> => {
  const t = await getMessagesFor(locale);

  if (outcome.ok) {
    updateTag(accountCacheTag(tenantId));

    return { message: messages.done, ok: true };
  }

  switch (outcome.refusal) {
    case "animated-image": {
      return {
        message: t("storefront.settings.errors.icon_animated"),
        ok: false,
      };
    }

    case "image": {
      return {
        message: t("storefront.settings.errors.icon_refused"),
        ok: false,
      };
    }

    case "not-allowed": {
      return {
        message: t("storefront.settings.errors.icon_not_allowed"),
        ok: false,
      };
    }

    case "storage-not-configured": {
      return {
        message: t("storefront.settings.errors.icon_storage_unavailable"),
        ok: false,
      };
    }

    default: {
      return {
        message:
          sharedRpcErrorMessage(outcome.refusal, locale) ?? messages.failed,
        ok: false,
      };
    }
  }
};

/** Sets the signed-in reader's icon from the `icon` file of the form. */
export const uploadIconAction = async (
  formData: FormData
): Promise<IconActionResult> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    iconFormSchema(submittedLocale),
  ]);

  const parsed = schema.extend({ icon: z.instanceof(File) }).safeParse(
    toFormDataInput(formData, {
      icon: "file",
      locale: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: t("storefront.settings.validation.icon_unsupported"),
      ok: false,
    };
  }

  const { icon, locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  // The screen has already checked the file, so this answers a submission that
  // did not come from it, before the bytes are sent on to the API.
  const problem = checkAccountIconFile(icon);

  if (problem) {
    return { message: fileProblemMessage(problem, t), ok: false };
  }

  const upload = {
    contentType: icon.type,
    data: new Uint8Array(await icon.arrayBuffer()),
  };

  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => uploadMyIcon(tenantId, upload, accessToken),
    tenantId
  );

  return settle(
    outcome,
    { locale, tenantId },
    {
      done: t("storefront.settings.icon_uploaded"),
      failed: t("storefront.settings.icon_upload_failed"),
    }
  );
};

/** Shows the tenant preset the form's `presetId` names as the reader's icon. */
export const selectIconAction = async (
  formData: FormData
): Promise<IconActionResult> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    iconFormSchema(submittedLocale),
  ]);

  const parsed = schema
    .extend({ presetId: z.string().trim().min(1) })
    .safeParse(
      toFormDataInput(formData, {
        locale: "value",
        presetId: "value",
        tenantId: "value",
      })
    );

  if (!parsed.success) {
    return { message: t("storefront.settings.icon_select_failed"), ok: false };
  }

  const { locale, presetId, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => selectMyIcon(tenantId, presetId, accessToken),
    tenantId
  );

  // The preset was deleted after the screen listed it.
  if (!outcome.ok && outcome.refusal === "not-found") {
    return {
      message: t("storefront.settings.errors.icon_preset_unavailable"),
      ok: false,
    };
  }

  return settle(
    outcome,
    { locale, tenantId },
    {
      done: t("storefront.settings.icon_selected"),
      failed: t("storefront.settings.icon_select_failed"),
    }
  );
};

/** Leaves the signed-in reader's account with no icon. */
export const removeIconAction = async (
  formData: FormData
): Promise<IconActionResult> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    iconFormSchema(submittedLocale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, { locale: "value", tenantId: "value" })
  );

  if (!parsed.success) {
    return { message: t("storefront.settings.icon_remove_failed"), ok: false };
  }

  const { locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => deleteMyIcon(tenantId, accessToken),
    tenantId
  );

  return settle(
    outcome,
    { locale, tenantId },
    {
      done: t("storefront.settings.icon_removed"),
      failed: t("storefront.settings.icon_remove_failed"),
    }
  );
};
