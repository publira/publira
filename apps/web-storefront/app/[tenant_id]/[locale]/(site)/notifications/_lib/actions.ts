"use server";

import { validationErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { tenantIdSchema } from "#lib/auth-input";
import { withPublicSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import {
  markAllNotificationsAsRead,
  markNotificationAsRead,
  notificationsCacheTag,
} from "#lib/notification";

const NOTIFICATIONS_RETURN_TO = "/notifications";

const markOneSchema = z.object({
  locale: localeFormSchema,
  notificationId: z.string().trim().pipe(z.uuid()),
  tenantId: tenantIdSchema,
});

const markAllSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * Success carries no copy: the mark-as-read control unmounts once the item (or
 * the unread set) is read, so a message returned here would never reach the
 * screen.
 */
type MarkNotificationActionState =
  | { message: string; ok: false }
  | { message: ""; ok: true }
  | null;

export const markNotificationAsReadAction = async (
  _prevState: MarkNotificationActionState,
  formData: FormData
): Promise<MarkNotificationActionState> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = markOneSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      notificationId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: validationErrorMessage(submittedLocale),
      ok: false,
    };
  }

  const { locale, tenantId, ...input } = parsed.data;

  const result = await withPublicSessionReauth(
    locale,
    NOTIFICATIONS_RETURN_TO,
    () => markNotificationAsRead({ locale, tenantId, ...input }),
    tenantId
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(notificationsCacheTag(parsed.data.tenantId));

  return { message: "", ok: true };
};

export const markAllNotificationsAsReadAction = async (
  _prevState: MarkNotificationActionState,
  formData: FormData
): Promise<MarkNotificationActionState> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = markAllSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: validationErrorMessage(submittedLocale),
      ok: false,
    };
  }

  const { locale, tenantId } = parsed.data;

  const result = await withPublicSessionReauth(
    locale,
    NOTIFICATIONS_RETURN_TO,
    () => markAllNotificationsAsRead(tenantId, locale),
    tenantId
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(notificationsCacheTag(parsed.data.tenantId));

  return { message: "", ok: true };
};
