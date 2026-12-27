"use server";

import type { Locale } from "@publira/i18n";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession } from "#lib/auth-session";
import { deleteConfirmedRecord } from "#lib/confirmed-deletion";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import {
  deleteEpisode,
  episodeCacheTag,
  episodesCacheTag,
  getEpisodeForTenant,
} from "#lib/episode";
import { episodeCampaignPricesCacheTag } from "#lib/episode-campaign-price";
import { episodeFreeWindowsCacheTag } from "#lib/episode-free-window";
import { requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { volumesCacheTag } from "#lib/volume";

import type { EpisodeDeleteActionState } from "../episode-edit-types";
import { hiddenFormFields, hiddenParamsSchema } from "./episode-form";

const deleteEpisodeSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
    // Compared as it was typed, as the dialog compares it.
    titleConfirmation: z.string().catch(""),
  });
};

/**
 * Deletes the episode once the title typed into the dialog is the one it has,
 * then leaves for the series' episode list.
 */
export const deleteEpisodeAction = async (
  _prevState: EpisodeDeleteActionState,
  formData: FormData
): Promise<EpisodeDeleteActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteEpisodeSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      seriesId: { kind: "value", name: "series_id" },
      titleConfirmation: { kind: "value", name: "title_confirmation" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    seriesId,
    seriesPublicId,
    titleConfirmation,
  } = parsed.data;

  await verifyAdminSession(tenantId);

  const t = await getMessagesFor(locale);

  const refusal = await deleteConfirmedRecord({
    id: episodeId,
    idMismatchMessage: t("admin.series.episodes.validation.episode_missing"),
    nameConfirmation: titleConfirmation,
    nameMismatchMessage: t(
      "admin.series.episodes.delete.validation.title_mismatch"
    ),
    read: async () => {
      const result = await getEpisodeForTenant(
        { publicId: episodePublicId, seriesPublicId, tenantId },
        locale
      );

      if (!result.ok) {
        return {
          message:
            "message" in result && result.message
              ? result.message
              : t("admin.series.episodes.validation.episode_missing"),
          ok: false,
        };
      }

      return {
        ok: true,
        target: { id: result.episode.id, name: result.episode.title },
      };
    },
    remove: () => deleteEpisode({ episodeId, tenantId }, locale),
  });

  if (refusal) {
    return refusal;
  }

  updateTag(tenantDashboardCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  // What was the episode's alone went with it: its free reading periods and
  // campaign prices, its place in a volume never on sale, and the promotion
  // codes for it nobody redeemed.
  updateTag(episodeFreeWindowsCacheTag(tenantId));
  updateTag(episodeCampaignPricesCacheTag(tenantId));
  updateTag(volumesCacheTag(tenantId, seriesId));
  updateTag(promotionCodesCacheTag(tenantId));

  redirect(`${encodePath("series", seriesPublicId, "episodes")}?deleted=1`);
};
