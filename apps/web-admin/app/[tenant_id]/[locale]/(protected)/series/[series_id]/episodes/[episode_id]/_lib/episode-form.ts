import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { verifyAdminSession } from "#lib/auth-session";
import { getEpisodeForTenant } from "#lib/episode";
import type { EpisodeItem } from "#lib/episode";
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

interface EpisodeSaveTarget {
  episodeId: string;
  episodePublicId: string;
  seriesPublicId: string;
  tenantId: string;
}

/**
 * The episode a save acts on, as the console last read it, or why the save is
 * refused: the save acts on the internal ID and redirects to the URL, so a
 * mismatched pair would change one episode and show another.
 */
export const readEpisodeTarget = async (
  target: EpisodeSaveTarget,
  locale: Locale
): Promise<
  { ok: true; episode: EpisodeItem } | { ok: false; message: string }
> => {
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
    return { episode: result.episode, ok: true };
  }

  if (!result.ok && "message" in result && result.message) {
    return { message: result.message, ok: false };
  }

  const t = await getMessagesFor(locale);

  return {
    message: t("admin.series.episodes.validation.episode_missing"),
    ok: false,
  };
};

/** Why {@link readEpisodeTarget} refuses a save, for one that needs no more. */
export const confirmEpisodeTarget = async (
  target: EpisodeSaveTarget,
  locale: Locale
): Promise<string | undefined> => {
  const result = await readEpisodeTarget(target, locale);

  return result.ok ? undefined : result.message;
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
