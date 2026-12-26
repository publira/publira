import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { DEFAULT_TIME_ZONE, formatDateTime } from "@publira/utils";
import { Suspense } from "react";

import { InstantInput } from "#components/instant-input";
import { Message } from "#components/message";
import { TimeZoneUnavailableMessage } from "#components/time-zone-unavailable";
import type { EpisodeFreeWindowItem } from "#lib/episode-free-window";
import { scheduledPeriodStatus } from "#lib/scheduled-period";
import type { ScheduledPeriodStatus } from "#lib/scheduled-period";

import type { EpisodeEditActionState } from "../episode-edit-types";
import * as ScheduledPeriodDeleteDialog from "./scheduled-period-delete-dialog";

interface EpisodeFreeWindowsSectionProps {
  createAction: (
    prevState: EpisodeEditActionState,
    formData: FormData
  ) => Promise<EpisodeEditActionState>;
  deleteAction: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  episodeId: string;
  episodePublicId: string;
  freeWindows: readonly EpisodeFreeWindowItem[];
  locale: Locale;
  /** The moment each window's standing is read against. */
  now: Temporal.Instant;
  seriesPublicId: string;
  tenantId: string;
  /**
   * The tenant's zone, `null` when it could not be read: the list then shows
   * the stored dates in the display fallback, and the form closes its dates.
   */
  timeZone: string | null;
}

const FreeWindowStatus = ({ status }: { status: ScheduledPeriodStatus }) => {
  switch (status) {
    case "open": {
      return (
        <StatusChip status="success">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="admin.series.episodes.free_windows.status_open" />
          </Suspense>
        </StatusChip>
      );
    }

    case "scheduled": {
      return (
        <StatusChip status="info">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="admin.series.episodes.free_windows.status_scheduled" />
          </Suspense>
        </StatusChip>
      );
    }

    default: {
      return (
        <StatusChip>
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="admin.series.episodes.free_windows.status_ended" />
          </Suspense>
        </StatusChip>
      );
    }
  }
};

const FreeWindowPeriod = ({
  locale,
  timeZone,
  window,
}: {
  locale: Locale;
  timeZone: string;
  window: EpisodeFreeWindowItem;
}) => {
  const startsAt = formatDateTime(window.startsAt, { locale, timeZone });

  // A rule's window ends at the far end, which is no date an editor reads:
  // it lasts until the rule stops covering the episode.
  if (window.ruleSeriesId) {
    return (
      <Message
        message="admin.series.episodes.free_windows.period_by_series_rule"
        values={{ starts_at: startsAt }}
      />
    );
  }

  return (
    <Message
      message="admin.series.episodes.free_windows.period"
      values={{
        ends_at: formatDateTime(window.endsAt, { locale, timeZone }),
        starts_at: startsAt,
      }}
    />
  );
};

/**
 * The periods during which this episode reads as free, and a form that
 * schedules another. A period scheduled by hand is removable; one the series'
 * free-after-publication rule wrote is marked as the rule's instead, since the
 * API refuses to delete it. The list keeps the API's order: the window
 * furthest ahead first, then the open one, then the ones already over.
 */
export const EpisodeFreeWindowsSection = ({
  createAction,
  deleteAction,
  episodeId,
  episodePublicId,
  freeWindows,
  locale,
  now,
  seriesPublicId,
  tenantId,
  timeZone,
}: EpisodeFreeWindowsSectionProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.series.episodes.free_windows.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.series.episodes.free_windows.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>

    {freeWindows.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.series.episodes.free_windows.empty" />
        </Suspense>
      </p>
    ) : (
      <ul className="grid divide-y divide-border border border-border">
        {freeWindows.map((window) => (
          <li
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            key={window.id}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm tabular-nums">
                <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                  <FreeWindowPeriod
                    locale={locale}
                    timeZone={timeZone ?? DEFAULT_TIME_ZONE}
                    window={window}
                  />
                </Suspense>
              </span>
              <FreeWindowStatus status={scheduledPeriodStatus(window, now)} />
            </div>
            {window.ruleSeriesId ? (
              <span className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  <Message message="admin.series.episodes.free_windows.by_series_rule" />
                </Suspense>
              </span>
            ) : (
              <ScheduledPeriodDeleteDialog.Root
                action={deleteAction}
                fieldName="free_window_id"
                periodId={window.id}
                tenantId={tenantId}
              >
                <Suspense
                  fallback={<SkeletonButton className="w-18" size="sm" />}
                >
                  <ScheduledPeriodDeleteDialog.Trigger>
                    <ActionForm.Idle>
                      <Message message="admin.series.episodes.free_windows.delete" />
                    </ActionForm.Idle>
                    <ActionForm.Pending>
                      <Message message="admin.series.episodes.free_windows.deleting" />
                    </ActionForm.Pending>
                  </ScheduledPeriodDeleteDialog.Trigger>
                </Suspense>
                <ScheduledPeriodDeleteDialog.Content>
                  <ScheduledPeriodDeleteDialog.Header>
                    <ScheduledPeriodDeleteDialog.Title>
                      <Suspense
                        fallback={<SkeletonLine className="h-5 w-48" />}
                      >
                        <Message message="admin.series.episodes.free_windows.delete_confirm_title" />
                      </Suspense>
                    </ScheduledPeriodDeleteDialog.Title>
                    <ScheduledPeriodDeleteDialog.Description>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-72" />}
                      >
                        <Message message="admin.series.episodes.free_windows.delete_confirm_description" />
                      </Suspense>
                    </ScheduledPeriodDeleteDialog.Description>
                  </ScheduledPeriodDeleteDialog.Header>
                  <ScheduledPeriodDeleteDialog.Footer>
                    <Suspense fallback={<SkeletonButton className="w-20" />}>
                      <ScheduledPeriodDeleteDialog.Action>
                        <Message message="admin.series.episodes.free_windows.delete_confirm_action" />
                      </ScheduledPeriodDeleteDialog.Action>
                    </Suspense>
                  </ScheduledPeriodDeleteDialog.Footer>
                </ScheduledPeriodDeleteDialog.Content>
              </ScheduledPeriodDeleteDialog.Root>
            )}
          </li>
        ))}
      </ul>
    )}

    <ActionForm.Root action={createAction} className="grid gap-4">
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="series_public_id" type="hidden" value={seriesPublicId} />
      <input name="episode_id" type="hidden" value={episodeId} />
      <input name="episode_public_id" type="hidden" value={episodePublicId} />

      <ActionForm.Fieldset className="grid gap-4 sm:grid-cols-2">
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.series.episodes.free_windows.starts_at" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <InstantInput
              name="starts_at"
              required
              step={60}
              timeZone={timeZone}
            />
          </Field.Content>
        </Field.Root>
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.series.episodes.free_windows.ends_at" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <InstantInput
              name="ends_at"
              required
              step={60}
              timeZone={timeZone}
            />
            {timeZone ? (
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                  <Message
                    message="admin.series.episodes.free_windows.time_zone_description"
                    values={{ time_zone: timeZone }}
                  />
                </Suspense>
              </Field.Description>
            ) : (
              <TimeZoneUnavailableMessage />
            )}
          </Field.Content>
        </Field.Root>
      </ActionForm.Fieldset>

      <div className="flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              <Message message="admin.series.episodes.free_windows.add" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.series.episodes.free_windows.adding" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </ConsoleSection.Root>
);
