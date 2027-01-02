import type { Locale } from "@publira/i18n";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { AgeRatedVisibility } from "#components/age-rated-visibility";
import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { redirectToLogin } from "#lib/auth-session";
import { episodePath } from "#lib/episode-path";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  listMyEpisodeReads,
  listMyEpisodesInProgress,
} from "#lib/reading-history";
import type {
  EpisodeInProgressItem,
  EpisodeReadItem,
} from "#lib/reading-history";
import { getTenantDisplayTimeZone } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import {
  defaultReadingHistoryPageSize,
  myPageHref,
  resolveMyPageToken,
} from "../_lib/search-params";
import type { MyPageSearchParams } from "../_lib/search-params";
import {
  ClearHistoryButton,
  RemoveFromHistoryButton,
} from "./reading-history-controls";

/**
 * The heading names the section, which is what turns the `<section>` into a
 * landmark a reader can jump to and a test can scope to. `/my` renders this
 * section once, so the id is a constant rather than a generated one.
 */
const HISTORY_HEADING_ID = "reading-history-heading";

/** The episode as its row names it, and as the row's control does. */
const episodeName = ({
  orderIndex,
  title,
}: EpisodeReadItem["episode"]): string => `#${orderIndex} ${title}`;

const HistoryRow = ({
  children,
  control,
  entry: { episode, eyeCatchImageVariants, series },
}: {
  children: ReactNode;
  control: ReactNode;
  entry: EpisodeInProgressItem | EpisodeReadItem;
}) => (
  <AgeRatedVisibility rating={series.ageRating}>
    <li className="flex items-center gap-4 border border-border/70 bg-background p-4">
      <EyeCatchThumbnail
        // The series title is right beside it in the row, so the artwork adds
        // nothing a reader has not already been given.
        alt=""
        variants={eyeCatchImageVariants}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{series.title}</p>
          <h4 className="mt-1 font-medium">
            <LocaleLink
              className="hover:underline"
              href={episodePath(series.publicId, episode.publicId)}
            >
              {episodeName(episode)}
            </LocaleLink>
          </h4>
          <p className="mt-2 text-sm text-muted-foreground">{children}</p>
        </div>
        <div className="ml-auto">{control}</div>
      </div>
    </li>
  </AgeRatedVisibility>
);

/**
 * A page whose last episode was removed answers only a token back to the rows
 * around it, so those are what the reader is shown. After the history is
 * cleared not even they are left.
 */
const listFinishedEpisodes = async (
  tenantId: string,
  locale: Locale,
  token: string
) => {
  const limit = defaultReadingHistoryPageSize;
  const page = await listMyEpisodeReads(tenantId, { limit, locale, token });
  const recoveryToken = page.previousToken || page.nextToken;

  return page.ok && page.reads.length === 0 && recoveryToken
    ? listMyEpisodeReads(tenantId, { limit, locale, token: recoveryToken })
    : page;
};

/**
 * What this reader has read: the episodes they left partway, then the ones
 * they finished, most recent first in both.
 *
 * It is the only place a reader is told what they have read: `/my/library`
 * lists purchases, and a free episode is never one. The page it sits on is
 * already behind a session, so a rejected session sends the reader back to sign
 * in rather than showing them the empty state of someone who has read nothing.
 *
 * The pager turns the finished episodes alone, so the ones in progress head
 * its first page only. That page is told by having none before it, not by the
 * URL: the previous-page link that leads back to it carries a token too.
 */
export const ReadingHistorySection = async ({
  searchParams,
}: {
  searchParams: MyPageSearchParams;
}) => {
  const [tenantId, locale, token] = await Promise.all([
    getTenantId(),
    getLocale(),
    resolveMyPageToken(searchParams),
  ]);

  const [inProgress, result, t, timeZone] = await Promise.all([
    listMyEpisodesInProgress(tenantId, { locale }),
    listFinishedEpisodes(tenantId, locale, token),
    getMessagesFor(locale),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok && result.requiresSignIn) {
    await redirectToLogin(locale, myPageHref(token), tenantId);
  }

  const isFirstPage = result.previousToken === "";

  const episodesInProgress =
    isFirstPage && inProgress.ok ? inProgress.episodes : [];

  const finishedEpisodes = result.ok ? result.reads : [];
  const returnTo = myPageHref(token);

  return (
    <section
      aria-labelledby={HISTORY_HEADING_ID}
      className="border border-border bg-card p-6"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-semibold" id={HISTORY_HEADING_ID}>
          {t("storefront.my.history_heading")}
        </h2>
        {episodesInProgress.length > 0 || finishedEpisodes.length > 0 ? (
          <div className="ml-auto">
            <ClearHistoryButton returnTo={returnTo} tenantId={tenantId} />
          </div>
        ) : null}
      </div>
      <div className="grid gap-6">
        {isFirstPage && !inProgress.ok ? (
          <SectionError.Root>
            <SectionError.Heading>
              <SectionError.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="storefront.top.continue_error" />
                </Suspense>
              </SectionError.Title>
              <SectionError.Description>
                {inProgress.message}
              </SectionError.Description>
            </SectionError.Heading>
          </SectionError.Root>
        ) : null}
        {episodesInProgress.length > 0 ? (
          <div className="grid gap-3">
            <h3 className="font-medium">
              <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
                <Message message="storefront.my.history_in_progress_heading" />
              </Suspense>
            </h3>
            <ol className="grid gap-3">
              {episodesInProgress.map((entry) => (
                <HistoryRow
                  control={
                    <RemoveFromHistoryButton
                      aria-label={t("storefront.my.history_remove_aria", {
                        episode: episodeName(entry.episode),
                      })}
                      episodeId={entry.episode.id}
                      returnTo={returnTo}
                      tenantId={tenantId}
                    />
                  }
                  entry={entry}
                  key={entry.episode.publicId}
                >
                  <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                    <Message
                      message="storefront.my.history_in_progress_page"
                      values={{
                        count: entry.pageCount,
                        page: entry.pageNumber,
                      }}
                    />
                  </Suspense>
                </HistoryRow>
              ))}
            </ol>
          </div>
        ) : null}
        {result.ok ? null : (
          <SectionError.Root>
            <SectionError.Heading>
              <SectionError.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="storefront.my.history_error" />
                </Suspense>
              </SectionError.Title>
              <SectionError.Description>
                {result.message}
              </SectionError.Description>
            </SectionError.Heading>
          </SectionError.Root>
        )}
        {result.ok &&
        finishedEpisodes.length === 0 &&
        episodesInProgress.length === 0 &&
        inProgress.ok ? (
          <EmptyState.Root>
            <EmptyState.Heading>
              <EmptyState.Title>
                {t("storefront.my.history_empty_title")}
              </EmptyState.Title>
              <EmptyState.Description>
                {t("storefront.my.history_empty_description")}
              </EmptyState.Description>
            </EmptyState.Heading>
          </EmptyState.Root>
        ) : null}
        {finishedEpisodes.length > 0 ? (
          <div className="grid gap-3">
            <h3 className="font-medium">
              <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
                <Message message="storefront.my.history_finished_heading" />
              </Suspense>
            </h3>
            <ol className="grid gap-3">
              {finishedEpisodes.map((read) => (
                <HistoryRow
                  control={
                    <RemoveFromHistoryButton
                      aria-label={t("storefront.my.history_remove_aria", {
                        episode: episodeName(read.episode),
                      })}
                      episodeId={read.episode.id}
                      returnTo={returnTo}
                      tenantId={tenantId}
                    />
                  }
                  entry={read}
                  key={read.episode.publicId}
                >
                  {t("storefront.my.history_finished_at")}{" "}
                  <span className="text-foreground">
                    {formatDateTime(read.readAt, {
                      fallback: "-",
                      locale,
                      timeZone,
                    })}
                  </span>
                </HistoryRow>
              ))}
            </ol>
            <ListPagination.Root
              aria-label={t("storefront.my.history_pagination_aria")}
            >
              <ListPagination.Previous
                href={
                  result.previousToken ? myPageHref(result.previousToken) : ""
                }
              />
              <ListPagination.Next
                href={result.nextToken ? myPageHref(result.nextToken) : ""}
              />
            </ListPagination.Root>
          </div>
        ) : null}
      </div>
    </section>
  );
};
