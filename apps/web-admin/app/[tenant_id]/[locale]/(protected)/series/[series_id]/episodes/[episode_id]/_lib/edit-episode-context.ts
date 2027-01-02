import type { Locale } from "@publira/i18n";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import { notFound } from "next/navigation";
import { z } from "zod";

import {
  isSignedInTenantEditor,
  isSignedInTenantEditorButNotAdmin,
} from "#lib/auth-session";
import { parseEditTab } from "#lib/edit-tab-search-params";
import type { EditTab } from "#lib/edit-tab-search-params";
import { getEpisode } from "#lib/episode";
import { scheduledEpisodeReviewState } from "#lib/episode-review-state";
import { getLocale } from "#lib/locale";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";

import type { EpisodeTarget } from "../episode-edit-types";

export type EditEpisodePageProps =
  PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/[episode_id]">;

export type EditEpisodeSectionProps = Pick<EditEpisodePageProps, "params">;

export type EditEpisodeTabProps = Pick<EditEpisodePageProps, "searchParams">;

const editEpisodeParamsSchema = z.object({
  episode_id: routeParamString(),
  series_id: routeParamString(),
});

export interface EditEpisodeContext {
  episodeId: string;
  locale: Locale;
  seriesId: string;
  tenantId: string;
}

/** The episode a form changes, from the URL and the ID the API reads it by. */
export const toEpisodeTarget = (
  { episodeId, seriesId, tenantId }: EditEpisodeContext,
  id: string
): EpisodeTarget => ({
  episodeId: id,
  episodePublicId: episodeId,
  seriesPublicId: seriesId,
  tenantId,
});

export const resolveEditEpisodeContext = async (
  params: EditEpisodePageProps["params"]
): Promise<EditEpisodeContext> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(editEpisodeParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  return {
    episodeId: parsedParams.episode_id,
    seriesId: parsedParams.series_id,
    locale,
    tenantId,
  };
};

export const loadEpisode = async ({
  episodeId,
  seriesId,
}: EditEpisodeContext) => {
  const result = await getEpisode({
    publicId: episodeId,
    seriesPublicId: seriesId,
  });

  if (!result.ok && result.notFound) {
    notFound();
  }

  return result;
};

export const resolveActiveTab = async (
  searchParams: EditEpisodePageProps["searchParams"]
): Promise<EditTab> => parseEditTab(await searchParams);

/**
 * Whether the tenant requires review. A read that failed is taken as not
 * requiring it, which shows the episode screen as it is without review: the
 * API still holds a reviewed episode back, and refuses what this would offer.
 */
export const readReviewRequired = async (): Promise<boolean> => {
  const result = await getTenantEpisodeReviewSettings();

  return result.ok && result.episodeReviewRequired;
};

/**
 * Whether the signed-in member is held off the changes that would send an
 * approved episode back to review: an Editor, on a published episode, while
 * the tenant requires review. A published episode is not reviewed again, so
 * the API leaves those changes to a Tenant admin, and refuses them to an
 * Editor only once the form is sent.
 */
export const readPublishedEpisodeHeld = async (
  context: EditEpisodeContext
): Promise<boolean> => {
  const [episodeResult, reviewRequired, editorButNotAdmin] = await Promise.all([
    loadEpisode(context),
    readReviewRequired(),
    isSignedInTenantEditorButNotAdmin(context.tenantId),
  ]);

  return (
    editorButNotAdmin &&
    reviewRequired &&
    episodeResult.ok &&
    episodeResult.episode.status === "published"
  );
};

/**
 * Whether the signed-in member can change an episode that is approved and
 * still waits for its time, which takes the approval back.
 */
export const readApprovedEpisodeEditable = async (
  context: EditEpisodeContext
): Promise<boolean> => {
  const [episodeResult, reviewRequired, editor] = await Promise.all([
    loadEpisode(context),
    readReviewRequired(),
    isSignedInTenantEditor(context.tenantId),
  ]);

  return (
    editor &&
    episodeResult.ok &&
    scheduledEpisodeReviewState(episodeResult.episode, reviewRequired) ===
      "approved"
  );
};
