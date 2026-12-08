import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

export const defaultNotificationsPageSize = 20;

interface ParseNotificationsSearchParamsInput {
  token?: string | string[];
}

export interface NotificationsSearchParams {
  /** Empty on the first page. */
  token: string;
}

const notificationsSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

export const parseNotificationsSearchParams = (
  input: ParseNotificationsSearchParamsInput
): NotificationsSearchParams => notificationsSearchParamsSchema.parse(input);

export const notificationsListHref = (token: string): string =>
  cursorPageHref("/notifications", token);
