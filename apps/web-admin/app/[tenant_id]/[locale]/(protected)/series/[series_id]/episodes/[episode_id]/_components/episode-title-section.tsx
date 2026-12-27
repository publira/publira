import { getLocales } from "@publira/i18n";
import { encodePath } from "@publira/utils";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { Message } from "#components/message";
import { TranslationTabs } from "#components/translation-tabs";
import { verifyAdminSession } from "#lib/auth-session";
import { formDraftKey } from "#lib/form-draft";
import { findTenantLocales } from "#lib/tenant-locales";
import {
  resolveTranslationToEdit,
  translationEditPath,
} from "#lib/translation-locales";

import type { EditEpisodePageProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import {
  deleteEpisodeTranslationAction,
  updateEpisodeTitleAction,
} from "../_lib/title-actions";
import { EpisodeSectionError } from "./episode-section-error";
import { EpisodeTitleForm } from "./episode-title-form";
import { EpisodeTranslationDeleteButton } from "./episode-translation-delete-button";

/**
 * The language whose title the title section edits. Absent, or naming a
 * locale this build does not serve or the site does not offer, it is the one
 * {@link resolveTranslationToEdit} picks.
 */
const editEpisodeSearchParamsSchema = z.object({
  locale: searchParamEnum(getLocales(), { fallback: "" }),
});

export const EpisodeTitleSection = async ({
  params,
  searchParams,
}: Pick<EditEpisodePageProps, "params" | "searchParams">) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, tenantLocales, rawSearchParams, operator] =
    await Promise.all([
      loadEpisode(context),
      findTenantLocales(context.tenantId),
      searchParams,
      verifyAdminSession(context.tenantId),
    ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.rename.error" />}
      />
    );
  }

  const { translations } = episodeResult;

  const { locales, shownLocale, translation, visibleLocales } =
    resolveTranslationToEdit({
      requestedLocale:
        editEpisodeSearchParamsSchema.parse(rawSearchParams).locale ||
        undefined,
      tenantLocales,
      translations,
    });

  const title = translation?.title ?? "";

  const episodePath = encodePath(
    "series",
    context.seriesId,
    "episodes",
    context.episodeId
  );

  return (
    <EpisodeTitleForm
      action={updateEpisodeTitleAction}
      draftKey={formDraftKey(
        "episode-title",
        operator.publicId,
        context.tenantId,
        context.episodeId,
        shownLocale ?? ""
      )}
      initialTitle={title}
      // A key per translation and title, so a saved change, or another
      // language's tab, remounts the field with what it holds.
      key={`${context.episodeId}:title:${shownLocale ?? ""}:${title}`}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
      translated={translation !== undefined}
      translationLocale={shownLocale}
    >
      {shownLocale ? (
        <TranslationTabs
          hrefFor={(code) => translationEditPath(episodePath, code)}
          locales={locales}
          selectedLocale={shownLocale}
          translatedLocales={visibleLocales}
        >
          {translation && translations.length > 1 ? (
            <EpisodeTranslationDeleteButton
              action={deleteEpisodeTranslationAction}
              target={toEpisodeTarget(context, episodeResult.episode.id)}
              translationLocale={translation.locale}
            />
          ) : null}
        </TranslationTabs>
      ) : null}
    </EpisodeTitleForm>
  );
};
