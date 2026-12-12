import type { SearchParamValue } from "@publira/utils/search-params";

import { getMessages } from "#lib/get-messages";
import {
  settingsNoticeMessage,
  settingsNoticeTone,
} from "#lib/settings-notice";

import { parseSettingsNoticeSearchParams } from "../_lib/search-params";

/**
 * What the Action or the sign-in that redirected to a settings screen said
 * happened. The query names it by code, and the sentence is the catalog's in
 * the screen's own locale, so a link cannot put words of its own here.
 *
 * Each settings page renders it above its sections, inside a `<Suspense>`: a
 * layout is not handed `searchParams`, and reading the query is what makes it
 * wait for the request.
 */
export const SettingsFlash = async ({
  searchParams,
}: {
  searchParams: Promise<{
    notice?: SearchParamValue;
    provider?: SearchParamValue;
  }>;
}) => {
  const { notice, provider } = parseSettingsNoticeSearchParams(
    await searchParams
  );

  if (!notice) {
    return null;
  }

  const t = await getMessages();
  const message = settingsNoticeMessage(t, notice, provider);

  if (!message) {
    return null;
  }

  const success = settingsNoticeTone(notice) === "success";

  return (
    <p
      className={`rounded-md border px-4 py-3 text-sm ${
        success
          ? "border-success/30 bg-success/10 text-success"
          : "border-destructive/30 bg-destructive/10 text-destructive"
      }`}
      role={success ? "status" : "alert"}
    >
      {message}
    </p>
  );
};
