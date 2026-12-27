"use server";

import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredPublicId } from "#lib/form-schemas";
import { seriesImportCacheTags } from "#lib/series-import";

const importedSeriesSchema = z.object({
  seriesPublicId: requiredPublicId(),
});

/**
 * Expires what an import from a ZIP may have made stale and re-renders the
 * screen it was started from, once the dialog has read the import's result.
 *
 * The import's Route Handler expires the same tags, but a tag it revalidates
 * after it has started answering is carried out only once the answer has been
 * sent, which leaves a refresh asked for on reading the result free to be
 * served the screen from before the import. `updateTag` here is carried out
 * before this action answers, and its answer is the screen re-rendered.
 */
export const refreshAfterSeriesImportAction = async (input: {
  seriesPublicId: string;
  tenantId: string;
}): Promise<void> => {
  await assertSameOrigin();
  const { tenantId } = await getActionContext(input.tenantId);

  const parsed = importedSeriesSchema.safeParse(input);

  if (!parsed.success) {
    return;
  }

  const { seriesPublicId } = parsed.data;

  await verifyAdminSession(tenantId);

  for (const tag of seriesImportCacheTags(tenantId, seriesPublicId)) {
    updateTag(tag);
  }
};
