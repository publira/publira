import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

const announcementsListSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

interface ParseAnnouncementsListSearchParamsInput {
  token?: string | string[];
}

export interface AnnouncementsListSearchParams {
  /** Empty on the first page. */
  token: string;
}

export const parseAnnouncementsListSearchParams = (
  input: ParseAnnouncementsListSearchParamsInput
): AnnouncementsListSearchParams =>
  announcementsListSearchParamsSchema.parse(input);

export const announcementsListHref = (token: string): string =>
  cursorPageHref("/announcements", token);
