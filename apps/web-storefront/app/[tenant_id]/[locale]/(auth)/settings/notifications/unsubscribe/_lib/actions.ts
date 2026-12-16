"use server";

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import {
  unsubscribeNotificationEmail,
  unsubscribeTokenFormSchema,
} from "#lib/email-unsubscribe";
import type { UnsubscribedCategory } from "#lib/email-unsubscribe";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import type { UnsubscribeStatus } from "./search-params";

const UNSUBSCRIBE_PATH = "/settings/notifications/unsubscribe";

const unsubscribeFormSchema = async (locale: Locale) =>
  z.object({
    locale: localeFormSchema,
    tenantId: await tenantIdFormSchema(locale),
  });

type OutcomeQuery = Record<string, string> & {
  category?: UnsubscribedCategory;
  status: UnsubscribeStatus;
};

/** The page again, with the outcome in place of the token. */
const outcomePath = async (
  tenantId: string,
  locale: Locale,
  query: OutcomeQuery
): Promise<string> => {
  const path = await tenantLocalePath(tenantId, locale, UNSUBSCRIBE_PATH);

  return `${path}?${new URLSearchParams(query).toString()}`;
};

/**
 * Turns off the mail the link's token names. Opening the link only offers
 * this, so a client that fetches the link without the reader — a mail
 * scanner, a previewer — turns nothing off.
 *
 * An outcome that holds whatever happens next replaces the token in the
 * address, so reloading the page shows it instead of offering the button
 * again. One that waiting can change keeps the reader on the button.
 */
export const unsubscribeNotificationEmailAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));
  const schema = await unsubscribeFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, { locale: "value", tenantId: "value" })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale: submittedLocale }),
      ok: false,
    };
  }

  const { locale, tenantId } = parsed.data;
  const token = unsubscribeTokenFormSchema.safeParse(formData.get("token"));

  if (!token.success) {
    redirect(await outcomePath(tenantId, locale, { status: "invalid_link" }));
  }

  const result = await unsubscribeNotificationEmail(tenantId, token.data);

  if (result.ok) {
    const query: OutcomeQuery = { status: "unsubscribed" };

    if (result.category) {
      query.category = result.category;
    }

    redirect(await outcomePath(tenantId, locale, query));
  }

  if ("cause" in result) {
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(
        result.cause,
        t("storefront.unsubscribe.failed"),
        { locale }
      ),
      ok: false,
    };
  }

  redirect(await outcomePath(tenantId, locale, { status: result.reason }));
};
