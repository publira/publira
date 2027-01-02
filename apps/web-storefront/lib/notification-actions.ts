"use server";

import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { updateTag } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { tenantIdSchema } from "./auth-input";
import { assertSameOrigin } from "./csrf";
import { localeFormSchema } from "./locale-form";
import { markNotificationAsRead, notificationsCacheTag } from "./notification";

const openedNotificationSchema = z.object({
  locale: localeFormSchema,
  notificationId: z.string().trim().pipe(z.uuid()),
  tenantId: tenantIdSchema,
});

type OpenedNotificationInput = z.input<typeof openedNotificationSchema>;

/**
 * Mark the notification whose link the reader followed as read.
 *
 * The reader is on their way to the link's destination, so a failure is
 * answered with nothing: no message has a screen to appear on, and a redirect
 * to sign in would replace the page they asked for.
 */
export const markOpenedNotificationAsReadAction = async (
  tenantId: OpenedNotificationInput["tenantId"],
  locale: OpenedNotificationInput["locale"],
  notificationId: OpenedNotificationInput["notificationId"]
): Promise<void> => {
  await assertSameOrigin();

  const parsed = openedNotificationSchema.safeParse({
    locale,
    notificationId,
    tenantId,
  });

  if (!parsed.success) {
    return;
  }

  try {
    const result = await markNotificationAsRead(parsed.data);

    if (!result.ok) {
      after(() => {
        console.warn(
          "[web-storefront] markNotificationAsRead failed",
          result.message
        );
      });

      return;
    }
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return;
    }

    throw error;
  }

  updateTag(notificationsCacheTag(parsed.data.tenantId));
};
