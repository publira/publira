import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SeriesEpisodeFilterFields } from "#components/series-episode-filter-fields";
import type { ExportPeriod } from "#lib/export-period";
import type { SeriesEpisodeFilterTarget } from "#lib/list-filter-target";
import { getMessagesFor } from "#lib/messages";
import { purchasesCsvPath } from "#lib/payment-reconciliation";

import type { PurchaseFilters } from "../_lib/search-params";

interface PurchaseFilterFormProps {
  /** The days **Download CSV** saves, from the period the filters name. */
  exportPeriod: ExportPeriod;
  /**
   * The most rows one file holds, when the screen was reached from a download
   * of more, or `0`.
   */
  exportTooLarge: number;
  filters: PurchaseFilters;
  locale: Locale;
  /** The series and the episode the address names, read back for the pickers. */
  target: SeriesEpisodeFilterTarget;
  tenantId: string;
  timeZone: string;
}

/**
 * Narrows the list through the query string. The open drawer and the page are
 * not fields, so applying a filter closes the one and starts from the first
 * of the other, as the API asks of a changed filter.
 *
 * **Download CSV** saves the period alone: the export is the publisher's
 * accounting of every purchase and refund of those days, so the reader, the
 * series, and the episode are not applied to it, and the form says so while
 * any of them is set.
 */
export const PurchaseFilterForm = async ({
  exportPeriod,
  exportTooLarge,
  filters,
  locale,
  target,
  tenantId,
  timeZone,
}: PurchaseFilterFormProps) => {
  const t = await getMessagesFor(locale);
  const narrowed = Boolean(filters.email || filters.series || filters.episode);

  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
            <Message
              message="admin.purchases.filter.description"
              values={{ time_zone: timeZone }}
            />
          </Suspense>
        </p>
        {exportPeriod.ok ? (
          <div className="grid max-w-xs justify-items-end gap-1">
            <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
              <LinkButton
                href={purchasesCsvPath({
                  endDate: exportPeriod.end,
                  startDate: exportPeriod.start,
                })}
                size="sm"
                variant="outline"
              >
                <Message message="admin.purchases.export.button" />
              </LinkButton>
            </Suspense>
            {narrowed ? (
              <p className="text-right text-xs text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                  <Message message="admin.purchases.export.period_only" />
                </Suspense>
              </p>
            ) : null}
          </div>
        ) : (
          <p className="max-w-xs text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="admin.purchases.export.validation.period_invalid" />
            </Suspense>
          </p>
        )}
      </div>
      {exportTooLarge ? (
        <FormMessage variant="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message
              message="admin.purchases.export.errors.too_large"
              values={{ max_rows: exportTooLarge }}
            />
          </Suspense>
        </FormMessage>
      ) : null}
      <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.purchases.filter.email" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              defaultValue={filters.email}
              name="email"
              placeholder={t("admin.purchases.filter.email_placeholder")}
              type="email"
            />
          </Field.Content>
        </Field.Root>

        <SeriesEpisodeFilterFields
          filter={target}
          seriesNarrows
          tenantId={tenantId}
        />

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.purchases.filter.from" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input defaultValue={filters.from} name="from" type="date" />
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.purchases.filter.to" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input defaultValue={filters.to} name="to" type="date" />
          </Field.Content>
        </Field.Root>

        <div className="flex items-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <Button type="submit">
              <Message message="admin.purchases.filter.apply" />
            </Button>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <LinkButton href="/purchases" variant="outline">
              <Message message="admin.purchases.filter.reset" />
            </LinkButton>
          </Suspense>
        </div>
      </form>
    </section>
  );
};
