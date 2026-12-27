import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { verifyAdminSession } from "#lib/auth-session";
import { getEpisodeForTenant } from "#lib/episode";
import { requiredPublicId, requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

export const hiddenParamsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    episodePublicId: requiredPublicId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    seriesPublicId: requiredPublicId(
      t("admin.series.episodes.validation.series_missing")
    ),
  });
};

export const hiddenFormFields = {
  episodeId: { kind: "value", name: "episode_id" },
  episodePublicId: { kind: "value", name: "episode_public_id" },
  seriesPublicId: { kind: "value", name: "series_public_id" },
} as const;

/**
 * Refuses a save whose URL-named episode is not the one its internal ID
 * addresses: the save acts on the ID and redirects to the URL, so a mismatched
 * pair would change one episode and show another.
 */
export const confirmEpisodeTarget = async (
  target: {
    episodeId: string;
    episodePublicId: string;
    seriesPublicId: string;
    tenantId: string;
  },
  locale: Locale
): Promise<string | undefined> => {
  await verifyAdminSession(target.tenantId);

  const result = await getEpisodeForTenant(
    {
      publicId: target.episodePublicId,
      seriesPublicId: target.seriesPublicId,
      tenantId: target.tenantId,
    },
    locale
  );

  if (result.ok && result.episode.id === target.episodeId) {
    return;
  }

  if (!result.ok && "message" in result && result.message) {
    return result.message;
  }

  const t = await getMessagesFor(locale);

  return t("admin.series.episodes.validation.episode_missing");
};

/** A step of an Action that stops it with a form message. */
interface ActionFailure {
  message: string;
  ok: false;
}

export const toFailure = (message: string): ActionFailure => ({
  message,
  ok: false,
});
