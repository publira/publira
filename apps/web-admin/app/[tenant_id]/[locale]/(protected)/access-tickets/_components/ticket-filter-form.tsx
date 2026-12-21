import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { ReaderPicker } from "#components/reader-picker";
import { SeriesEpisodeFilterFields } from "#components/series-episode-filter-fields";
import type {
  ReaderFilterTarget,
  SeriesEpisodeFilterTarget,
} from "#lib/list-filter-target";
import { getMessagesFor } from "#lib/messages";

import type { AccessTicketFilters } from "../_lib/search-params";

interface TicketFilterFormProps {
  filters: AccessTicketFilters;
  locale: Locale;
  /** The reader the address names, read back for the picker. */
  readerTarget: ReaderFilterTarget;
  /** The series and the episode the address names, read back for the pickers. */
  target: SeriesEpisodeFilterTarget;
  tenantId: string;
}

/**
 * Narrows the ticket list to a reader, an episode, or the active tickets. The
 * reader and the episode are picked from what the console reads rather than
 * typed, and submitted by primary key; the series only says whose episodes are
 * offered, since a ticket list cannot be narrowed to a series.
 */
export const TicketFilterForm = async ({
  filters,
  locale,
  readerTarget,
  target,
  tenantId,
}: TicketFilterFormProps) => {
  const t = await getMessagesFor(locale);

  return (
    <section className="grid gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.access_tickets.filter.description" />
        </Suspense>
      </p>
      <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.access_tickets.filter.user" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <ReaderPicker
              defaultReader={readerTarget.selectedReader}
              everyStatus
              key={readerTarget.selectedReader?.id ?? ""}
              name="user"
              publicIdName="user_public_id"
            />
          </Field.Content>
        </Field.Root>

        <SeriesEpisodeFilterFields
          filter={target}
          seriesNarrows={false}
          tenantId={tenantId}
        />

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.access_tickets.filter.status" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Select
              defaultValue={filters.active ? "1" : ""}
              items={[
                {
                  label: t("admin.access_tickets.filter.status_all"),
                  value: "",
                },
                {
                  label: t("admin.access_tickets.filter.status_active_only"),
                  value: "1",
                },
              ]}
              name="active"
            />
          </Field.Content>
        </Field.Root>

        <div className="flex items-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-40" />}>
            <Button type="submit">
              <Message message="admin.access_tickets.filter.apply" />
            </Button>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-40" />}>
            <LinkButton href="/access-tickets" variant="outline">
              <Message message="admin.access_tickets.filter.reset" />
            </LinkButton>
          </Suspense>
        </div>
      </form>
    </section>
  );
};
