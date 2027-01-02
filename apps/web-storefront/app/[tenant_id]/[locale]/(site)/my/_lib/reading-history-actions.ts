"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { validationErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { refresh } from "next/cache";
import { z } from "zod";

import { returnToFormSchema, tenantIdSchema } from "#lib/auth-input";
import { withPublicSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import {
  clearMyReadingHistory,
  deleteMyReadingHistoryEntry,
} from "#lib/reading-history";
import { recordIdSchema } from "#lib/record-id";

const clearHistorySchema = z.object({
  locale: localeFormSchema,
  returnTo: returnToFormSchema,
  tenantId: tenantIdSchema,
});

const removeFromHistorySchema = clearHistorySchema.extend({
  episodeId: recordIdSchema,
});

/** Take one episode out of the reader's history. */
export const removeFromHistoryAction = async (
  _previousState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = removeFromHistorySchema.safeParse(
    toFormDataInput(formData, {
      episodeId: "value",
      locale: "value",
      returnTo: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return { message: validationErrorMessage(submittedLocale), ok: false };
  }

  const { episodeId, locale, returnTo, tenantId } = parsed.data;

  const result = await withPublicSessionReauth(
    locale,
    returnTo,
    () => deleteMyReadingHistoryEntry({ episodeId, locale, tenantId }),
    tenantId
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // Every read of the history is uncached, so there is no tag to clear. The
  // row leaving the list is what reports the removal.
  refresh();

  return { message: "", ok: true };
};

/** Take every episode out of the reader's history. */
export const clearHistoryAction = async (
  _previousState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = clearHistorySchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      returnTo: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return { message: validationErrorMessage(submittedLocale), ok: false };
  }

  const { locale, returnTo, tenantId } = parsed.data;

  const result = await withPublicSessionReauth(
    locale,
    returnTo,
    () => clearMyReadingHistory({ locale, tenantId }),
    tenantId
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The section's empty state is what reports it.
  refresh();

  return { message: "", ok: true };
};
