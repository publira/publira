import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { commentStatusLabel } from "#components/comment-status-label";
import { Message } from "#components/message";
import { SeriesEpisodeFilterFields } from "#components/series-episode-filter-fields";
import { COMMENT_STATUSES } from "#lib/comment-shared";
import type { SeriesEpisodeFilterTarget } from "#lib/list-filter-target";
import { getMessagesFor } from "#lib/messages";

import { commentFiltersResetQuery } from "../_lib/search-params";
import type { CommentFilters } from "../_lib/search-params";

interface CommentFilterFormProps {
  filters: CommentFilters;
  locale: Locale;
  /** The series and the episode the address names, read back for the pickers. */
  target: SeriesEpisodeFilterTarget;
  tenantId: string;
  timeZone: string;
}

/**
 * The status options, with the empty value first.
 *
 * "Every state" is the default rather than one queue, because a comment is
 * often judged next to its neighbours: an operator who wants only the approval
 * queue picks it, and the link from the navigation badge already does.
 */
const statusOptions = async (
  locale: Locale
): Promise<{ label: string; value: string }[]> => {
  const t = await getMessagesFor(locale);

  return [
    {
      label: t("admin.comments.filter.status_all"),
      value: "",
    },
    ...(await Promise.all(
      COMMENT_STATUSES.map(async (status) => ({
        label: await commentStatusLabel(status, locale),
        value: status,
      }))
    )),
  ];
};

export const CommentFilterForm = async ({
  filters,
  locale,
  target,
  tenantId,
  timeZone,
}: CommentFilterFormProps) => (
  <section className="grid gap-3">
    <p className="max-w-3xl text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
        <Message
          message="admin.comments.filter.description"
          values={{
            time_zone: timeZone,
          }}
        />
      </Suspense>
    </p>
    <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {/*
          A GET form replaces the whole query of the URL it submits to with
          its own fields, and the report queue above keeps its state in that
          same query. Its two parameters ride along as hidden fields so
          narrowing the comment list does not send the queue back to its
          first page.
        */}
      <input name="report_status" type="hidden" value={filters.reportStatus} />
      <input name="report_token" type="hidden" value={filters.reportToken} />

      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.comments.filter.status" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Select
            defaultValue={filters.status}
            items={await statusOptions(locale)}
            name="status"
          />
        </Field.Content>
      </Field.Root>

      <SeriesEpisodeFilterFields
        filter={target}
        seriesNarrows
        tenantId={tenantId}
      />

      <div className="flex items-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <Button type="submit">
            <Message message="admin.comments.filter.apply" />
          </Button>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <LinkButton
            href={`/comments${commentFiltersResetQuery(filters)}`}
            variant="outline"
          >
            <Message message="admin.comments.filter.reset" />
          </LinkButton>
        </Suspense>
      </div>
    </form>
  </section>
);
