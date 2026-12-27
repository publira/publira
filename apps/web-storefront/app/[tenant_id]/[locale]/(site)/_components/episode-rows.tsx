import type { Locale } from "@publira/i18n";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDate } from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { AgeRatedVisibility } from "#components/age-rated-visibility";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { RelativeTime } from "#components/relative-time";
import type { RestrictedAgeRating } from "#lib/age-rating";
import { episodePath } from "#lib/episode-path";

/**
 * A list of episodes from different series, one link a row. The caller puts an
 * `EyeCatchThumbnail` at the start of each row and lays out what stands beside
 * it.
 */
const EpisodeRows = ({ children }: { children: ReactNode }) => (
  <ol className="divide-y divide-border">{children}</ol>
);

/** Hidden with its hairline until this browser has confirmed `rating`. */
const EpisodeRowsItem = ({
  children,
  episodeId,
  rating,
  seriesId,
}: {
  children: ReactNode;
  episodeId: string;
  rating?: RestrictedAgeRating;
  seriesId: string;
}) => (
  <AgeRatedVisibility rating={rating}>
    <li>
      <LocaleLink
        className="group flex items-center gap-4 py-3"
        href={episodePath(seriesId, episodeId)}
      >
        {children}
      </LocaleLink>
    </li>
  </AgeRatedVisibility>
);

/** The episode's title, after its number in the series. */
const EpisodeRowsTitle = ({
  children,
  number,
}: {
  children: ReactNode;
  number: number;
}) => (
  <span className="flex min-w-0 flex-1 items-baseline gap-2">
    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
      <Suspense fallback={<SkeletonLine className="h-4 w-10" />}>
        <Message
          message="storefront.common.episode_number"
          values={{ number }}
        />
      </Suspense>
    </span>
    <span className="truncate underline-offset-4 group-hover:underline">
      {children}
    </span>
  </span>
);

/** The title above the `Release` on a phone, and beside it from `sm`. */
const EpisodeRowsColumns = ({ children }: { children: ReactNode }) => (
  <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
    {children}
  </span>
);

/** The series the episode belongs to, and how long ago it was published. */
const EpisodeRowsRelease = ({
  children,
  locale,
  publishedAt,
  timeZone,
}: {
  children: ReactNode;
  locale: Locale;
  publishedAt: string;
  timeZone: string;
}) => (
  <span className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground sm:w-64 sm:shrink-0">
    <span className="truncate">{children}</span>
    <span className="shrink-0">
      <RelativeTime
        absolute={formatDate(publishedAt, { fallback: "", locale, timeZone })}
        timeZone={timeZone}
        value={publishedAt}
      />
    </span>
  </span>
);

const EpisodeRowsSkeleton = ({ count = 6 }: { count?: number }) => (
  <div className="divide-y divide-border">
    {Array.from({ length: count }, (_, index) => (
      <div className="flex items-center gap-4 py-3" key={index}>
        <Skeleton className="size-14 shrink-0 rounded-control" />
        <div className="flex-1 sm:flex sm:items-baseline sm:gap-4">
          <Skeleton className="h-4 w-2/3 sm:flex-1" />
          <div className="mt-2 flex items-baseline justify-between gap-3 sm:mt-0 sm:w-64 sm:shrink-0">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      </div>
    ))}
  </div>
);

export {
  EpisodeRows as Root,
  EpisodeRowsColumns as Columns,
  EpisodeRowsItem as Item,
  EpisodeRowsRelease as Release,
  EpisodeRowsSkeleton as Skeleton,
  EpisodeRowsTitle as Title,
};
