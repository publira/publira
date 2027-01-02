import type { Locale } from "@publira/i18n";
import { Badge } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { DEFAULT_PAGE_SIZE, hasCursorPageLinks } from "#lib/cursor-page";
import type { EpisodeInReviewItem } from "#lib/episode-review";
import { getMessagesFor } from "#lib/messages";

interface EpisodesInReviewListProps extends CursorPageHrefs {
  /** Soonest publication time first. */
  episodes: EpisodeInReviewItem[];
  listErrorMessage?: string;
  locale: Locale;
  timeZone: string;
}

const EpisodesInReviewTable = ({
  episodes,
  locale,
  timeZone,
}: Pick<EpisodesInReviewListProps, "episodes" | "locale" | "timeZone">) => (
  <Table.Root>
    <Table.Header>
      <Table.Row>
        <Table.Head>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.episodes_in_review.columns.series" />
          </Suspense>
        </Table.Head>
        <Table.Head>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.episodes_in_review.columns.episode" />
          </Suspense>
        </Table.Head>
        <Table.Head className="w-48">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="admin.episodes_in_review.columns.scheduled_at" />
          </Suspense>
        </Table.Head>
        <Table.Head>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.episodes_in_review.columns.submitted_by" />
          </Suspense>
        </Table.Head>
        <Table.Head className="w-48">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="admin.episodes_in_review.columns.submitted_at" />
          </Suspense>
        </Table.Head>
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {episodes.map((episode) => (
        <Table.Row key={`${episode.seriesPublicId}-${episode.episodePublicId}`}>
          <Table.Cell className="font-medium">{episode.seriesTitle}</Table.Cell>
          <Table.Cell>
            {/* Not prefetched: the server would render every row's episode
                each time the list is shown. */}
            <Link
              className="underline-offset-4 hover:underline"
              href={encodePath(
                "series",
                episode.seriesPublicId,
                "episodes",
                episode.episodePublicId
              )}
              prefetch={false}
            >
              {episode.episodeTitle}
            </Link>
            {episode.returnedBefore ? (
              <Badge className="ml-2" tone="warning" variant="outline">
                <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                  <Message message="admin.episodes_in_review.returned_before" />
                </Suspense>
              </Badge>
            ) : null}
          </Table.Cell>
          <Table.Cell>
            {formatDateTime(episode.scheduledAt, {
              fallback: MISSING_VALUE,
              locale,
              timeZone,
            })}
          </Table.Cell>
          <Table.Cell>{episode.submittedByName || MISSING_VALUE}</Table.Cell>
          <Table.Cell>
            {formatDateTime(episode.submittedAt, {
              fallback: MISSING_VALUE,
              locale,
              timeZone,
            })}
          </Table.Cell>
        </Table.Row>
      ))}
    </Table.Body>
  </Table.Root>
);

/**
 * Awaits the catalog for the list's name and the pager's `aria-label`, which
 * are an interpolated value and an attribute rather than nodes.
 */
export const EpisodesInReviewList = async ({
  episodes,
  listErrorMessage,
  locale,
  nextHref,
  previousHref,
  timeZone,
}: EpisodesInReviewListProps) => {
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.episodes_in_review.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  return (
    <div className="grid gap-6">
      {episodes.length === 0 ? (
        <CursorPageEmptyState
          hasPageLinks={hasPageLinks}
          itemLabel={t("admin.episodes_in_review.title")}
        >
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.episodes_in_review.empty_title" />
              </Suspense>
            </EmptyState.Title>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.episodes_in_review.empty_description" />
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Heading>
        </CursorPageEmptyState>
      ) : (
        <EpisodesInReviewTable
          episodes={episodes}
          locale={locale}
          timeZone={timeZone}
        />
      )}

      {episodes.length > 0 || hasPageLinks ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message
                message="admin.episodes_in_review.pagination_description"
                values={{ count: DEFAULT_PAGE_SIZE }}
              />
            </Suspense>
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.episodes_in_review.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </div>
  );
};
