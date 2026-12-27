"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  markAllNotificationsAsRead,
  markNotificationAsRead,
  notificationsCacheTag,
} from "#lib/notification";

export const markNotificationAsReadAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = z
    .object({ notificationId: requiredRecordId(t("errors.validation")) })
    .safeParse(
      toFormDataInput(formData, {
        notificationId: { kind: "value", name: "notification_id" },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    markNotificationAsRead({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(notificationsCacheTag(tenantId));

  // The control unmounts once the item is read, so a success message would
  // never reach the screen.
  return null;
};

export const markAllNotificationsAsReadAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const result = await withAdminSessionReauth(() =>
    markAllNotificationsAsRead(tenantId, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(notificationsCacheTag(tenantId));

  // The control unmounts once nothing is left unread, so a success message
  // would never reach the screen.
  return null;
};
