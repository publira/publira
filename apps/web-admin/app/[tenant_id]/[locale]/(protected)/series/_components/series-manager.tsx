import type { Locale } from "@publira/i18n";
import { Badge } from "@publira/ui-components/badge";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import * as SectionError from "@publira/ui-components/section-error";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import {
  encodePath,
  formatDateTime,
  MISSING_VALUE,
  parseInstant,
} from "@publira/utils";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";
import type {
  SeriesAgeRatingValue,
  SeriesStatusValue,
} from "#lib/series-classification";

import type { SeriesFilters } from "../_lib/search-params";
import type { SeriesListItem } from "../series-types";
import { SeriesAvailabilityBadge } from "./series-availability-badge";

type SeriesManagerProps = CursorPageHrefs & {
  /**
   * Whether the operator may edit the series, which decides whether a row
   * offers to edit it or only to view it.
   */
  canEdit: boolean;
  filters: SeriesFilters;
  /**
   * The tenant's labels the list can be narrowed to, sorted by name, or null
   * when they could not be read.
   */
  labels: SeriesLabelOption[] | null;
  series: SeriesListItem[];
  listErrorMessage?: string;
  locale: Locale;
  /**
   * The instant the list is read at, which tells a series already live from
   * one whose publication time is still ahead.
   */
  now: Temporal.Instant;
  pageSize: number;
  timeZone: string;
};

export interface SeriesLabelOption {
  id: string;
  name: string;
}

/** The most characters `ListSeries` takes in a query. */
const SERIES_QUERY_MAX_LENGTH = 255;

const SeriesFilterFieldSkeleton = () => (
  <div className="grid gap-2">
    <SkeletonLine className="h-4 w-24" />
    <SkeletonLine className="h-10 w-52" />
  </div>
);

const SeriesStatusFilter = async ({
  filters,
  locale,
}: {
  filters: SeriesFilters;
  locale: Locale;
}) => {
  const t = await getMessagesFor(locale);

  return (
    <Field.Root className="w-52">
      <Field.Label>{t("admin.series.filter.status")}</Field.Label>
      <Field.Content>
        <Select
          defaultValue={filters.status}
          items={[
            { label: t("admin.series.filter.status_all"), value: "" },
            { label: t("admin.series.status.ongoing"), value: "ongoing" },
            { label: t("admin.series.status.completed"), value: "completed" },
            { label: t("admin.series.status.hiatus"), value: "hiatus" },
          ]}
          name="status"
        />
      </Field.Content>
    </Field.Root>
  );
};

const SeriesAgeRatingFilter = async ({
  filters,
  locale,
}: {
  filters: SeriesFilters;
  locale: Locale;
}) => {
  const t = await getMessagesFor(locale);

  return (
    <Field.Root className="w-52">
      <Field.Label>{t("admin.series.filter.age_rating")}</Field.Label>
      <Field.Content>
        <Select
          defaultValue={filters.ageRating}
          items={[
            { label: t("admin.series.filter.age_rating_all"), value: "" },
            { label: t("admin.series.age_rating.all"), value: "all" },
            { label: t("admin.series.age_rating.r15"), value: "r15" },
            { label: t("admin.series.age_rating.r18"), value: "r18" },
          ]}
          name="age_rating"
        />
      </Field.Content>
    </Field.Root>
  );
};

/**
 * The label the list is narrowed to. When the labels cannot be read, the field
 * says so in place of its choices, and a label the URL already names is
 * carried through the form rather than dropped by the next Apply.
 */
const SeriesLabelFilter = async ({
  filters,
  labels,
  locale,
}: {
  filters: SeriesFilters;
  labels: SeriesLabelOption[] | null;
  locale: Locale;
}) => {
  const t = await getMessagesFor(locale);

  if (!labels) {
    return (
      <Field.Root className="w-52">
        <Field.Label>{t("admin.series.filter.label")}</Field.Label>
        {filters.labelId ? (
          <>
            <input name="label_id" type="hidden" value={filters.labelId} />
            <FormMessage variant="warning">
              {t("admin.series.filter.labels_unavailable_narrowed")}
            </FormMessage>
          </>
        ) : (
          <FormMessage variant="warning">
            {t("admin.series.filter.labels_unavailable")}
          </FormMessage>
        )}
      </Field.Root>
    );
  }

  return (
    <Field.Root className="w-52">
      <Field.Label>{t("admin.series.filter.label")}</Field.Label>
      <Field.Content>
        <Select
          defaultValue={filters.labelId}
          items={[
            { label: t("admin.series.filter.label_all"), value: "" },
            ...labels.map((label) => ({ label: label.name, value: label.id })),
          ]}
          name="label_id"
        />
      </Field.Content>
    </Field.Root>
  );
};

const SeriesFiltersForm = ({
  filters,
  labels,
  locale,
}: {
  filters: SeriesFilters;
  labels: SeriesLabelOption[] | null;
  locale: Locale;
}) => (
  <form className="flex flex-wrap items-end gap-4">
    <Field.Root className="w-72">
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.series.filter.query" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Input
          defaultValue={filters.query}
          maxLength={SERIES_QUERY_MAX_LENGTH}
          name="q"
          type="search"
        />
      </Field.Content>
    </Field.Root>
    <Suspense fallback={<SeriesFilterFieldSkeleton />}>
      <SeriesStatusFilter filters={filters} locale={locale} />
    </Suspense>
    <Suspense fallback={<SeriesFilterFieldSkeleton />}>
      <SeriesAgeRatingFilter filters={filters} locale={locale} />
    </Suspense>
    <Suspense fallback={<SeriesFilterFieldSkeleton />}>
      <SeriesLabelFilter filters={filters} labels={labels} locale={locale} />
    </Suspense>
    <div className="flex gap-2">
      <Suspense fallback={<SkeletonButton className="w-18" />}>
        <Button type="submit">
          <Message message="admin.series.filter.apply" />
        </Button>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-18" />}>
        <LinkButton href="/series" variant="outline">
          <Message message="admin.series.filter.reset" />
        </LinkButton>
      </Suspense>
    </div>
  </form>
);

type SeriesPublicationState = "draft" | "published" | "scheduled";

/**
 * `isPublished` holds as soon as a publication time is stored, while the site
 * keeps the series hidden until that time passes, so a time still ahead is
 * told apart here rather than read as live.
 */
const getPublicationState = (
  {
    isPublished,
    publishedAt,
  }: Pick<SeriesListItem, "isPublished" | "publishedAt">,
  now: Temporal.Instant
): SeriesPublicationState => {
  if (!isPublished) {
    return "draft";
  }

  // A time that cannot be read says nothing about still being ahead, so the
  // series keeps the state `isPublished` gives it.
  const publicationTime = parseInstant(publishedAt);

  if (publicationTime && Temporal.Instant.compare(publicationTime, now) > 0) {
    return "scheduled";
  }

  return "published";
};

const STATUS_TONES = {
  draft: "muted",
  published: "info",
  scheduled: "warning",
} as const satisfies Record<SeriesPublicationState, string>;

/**
 * The published / scheduled / draft badge, as its own async component: the
 * label is a string the catalog resolves, and a row rendered inside `.map()`
 * cannot await.
 */
const SeriesStatusBadge = async ({
  locale,
  now,
  series,
}: {
  locale: Locale;
  now: Temporal.Instant;
  series: Pick<SeriesListItem, "isPublished" | "publishedAt">;
}) => {
  const t = await getMessagesFor(locale);
  const state = getPublicationState(series, now);

  let label = t("admin.series.draft");

  if (state === "published") {
    label = t("admin.series.published");
  } else if (state === "scheduled") {
    label = t("admin.series.scheduled");
  }

  return (
    <Badge tone={STATUS_TONES[state]} variant="outline">
      {label}
    </Badge>
  );
};

/** The serialization state. */
const SeriesSerializationMessage = ({
  status,
}: {
  status: SeriesStatusValue;
}) => {
  if (status === "completed") {
    return <Message message="admin.series.status.completed" />;
  }

  if (status === "hiatus") {
    return <Message message="admin.series.status.hiatus" />;
  }

  return <Message message="admin.series.status.ongoing" />;
};

const SeriesAgeRatingMessage = ({
  ageRating,
}: {
  ageRating: SeriesAgeRatingValue;
}) => {
  if (ageRating === "r15") {
    return <Message message="admin.series.age_rating.r15" />;
  }

  if (ageRating === "r18") {
    return <Message message="admin.series.age_rating.r18" />;
  }

  return <Message message="admin.series.age_rating.all" />;
};

const SeriesListBody = ({
  canEdit,
  filtered,
  hasPageLinks,
  itemLabel,
  listErrorMessage,
  locale,
  now,
  series,
  timeZone,
}: {
  canEdit: boolean;
  /** Whether a filter narrows the list, so an empty one is not an empty catalog. */
  filtered: boolean;
  hasPageLinks: boolean;
  /**
   * What the list holds, for the empty state's sentence. The async parent
   * resolves it so this body can stay synchronous.
   */
  itemLabel: string;
  listErrorMessage?: string;
  locale: Locale;
  now: Temporal.Instant;
  series: SeriesListItem[];
  timeZone: string;
}) => {
  // A failed fetch still hands an empty `series` array; do not show the empty
  // list state alongside the error or operators will read it as "no series".
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.series.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (series.length === 0 && filtered) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.series.empty_filtered_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="admin.series.empty_filtered_description" />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Heading>
      </CursorPageEmptyState>
    );
  }

  if (series.length === 0) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.series.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="admin.series.empty_description" />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Heading>
      </CursorPageEmptyState>
    );
  }

  return (
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.title" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.label" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-44">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.published_at" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-40">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.reading_period" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.synopsis" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-32">
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.series.columns.serialization" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-28">
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.series.columns.age_rating" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-32">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.status" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.columns.actions" />
            </Suspense>
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {series.map((item) => (
          <Table.Row key={item.publicId}>
            <Table.Cell className="font-medium">
              <div className="flex flex-wrap items-center gap-2">
                <span>{item.title}</span>
                <SeriesAvailabilityBadge availability={item.availability} />
              </div>
              {/* What tells apart two series of the same title. */}
              <span className="text-xs font-normal text-muted-foreground">
                {item.publicId}
              </span>
            </Table.Cell>
            <Table.Cell>{item.labelName || MISSING_VALUE}</Table.Cell>
            <Table.Cell>
              {formatDateTime(item.publishedAt, {
                fallback: MISSING_VALUE,
                locale,
                timeZone,
              })}
            </Table.Cell>
            <Table.Cell>{item.readingPeriodHours}</Table.Cell>
            <Table.Cell className="min-w-64">
              {item.synopsis.trim() ? (
                <span className="line-clamp-2 wrap-anywhere">
                  {item.synopsis}
                </span>
              ) : (
                MISSING_VALUE
              )}
            </Table.Cell>
            <Table.Cell>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <SeriesSerializationMessage status={item.status} />
              </Suspense>
            </Table.Cell>
            <Table.Cell>
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <SeriesAgeRatingMessage ageRating={item.ageRating} />
              </Suspense>
            </Table.Cell>
            <Table.Cell>
              <SeriesStatusBadge locale={locale} now={now} series={item} />
            </Table.Cell>
            <Table.Cell>
              <div className="flex flex-wrap gap-2">
                <Suspense fallback={<SkeletonButton className="w-40" />}>
                  <LinkButton
                    href={encodePath("series", item.publicId)}
                    variant="outline"
                  >
                    {canEdit ? (
                      <Message message="admin.series.edit_action" />
                    ) : (
                      <Message message="admin.common.view_action" />
                    )}
                  </LinkButton>
                </Suspense>
                <Suspense fallback={<SkeletonButton className="w-40" />}>
                  <LinkButton
                    href={encodePath("series", item.publicId, "episodes")}
                    variant="outline"
                  >
                    <Message message="admin.series.episodes_action" />
                  </LinkButton>
                </Suspense>
              </div>
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

export const SeriesManager = async ({
  canEdit,
  filters,
  labels,
  series,
  listErrorMessage,
  nextHref,
  now,
  pageSize,
  previousHref,
  timeZone,
  locale,
}: SeriesManagerProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  // Hide the pager on a failed fetch: tokens are empty then, and a bare
  // "previous/next" chrome next to the error looks like the list exists.
  const showPagination =
    !listErrorMessage && (series.length > 0 || hasPageLinks);

  return (
    <div className="grid gap-6">
      <SeriesFiltersForm filters={filters} labels={labels} locale={locale} />
      <SeriesListBody
        canEdit={canEdit}
        filtered={Boolean(
          filters.ageRating ||
          filters.labelId ||
          filters.query ||
          filters.status
        )}
        hasPageLinks={hasPageLinks}
        itemLabel={t("admin.series.title")}
        listErrorMessage={listErrorMessage}
        locale={locale}
        now={now}
        series={series}
        timeZone={timeZone}
      />

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.series.pagination_description", {
              count: pageSize,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.series.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </div>
  );
};
