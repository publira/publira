import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

export const defaultNotificationsPageSize = 20;

interface ParseNotificationsSearchParamsInput {
  token?: SearchParamValue;
}

export interface NotificationsSearchParams {
  token: string;
}

const notificationsSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

export const parseNotificationsSearchParams = (
  input: ParseNotificationsSearchParamsInput
): NotificationsSearchParams => notificationsSearchParamsSchema.parse(input);

export const buildNotificationsPath = ({
  token,
}: NotificationsSearchParams): string =>
  cursorPageHref("/notifications", token);
