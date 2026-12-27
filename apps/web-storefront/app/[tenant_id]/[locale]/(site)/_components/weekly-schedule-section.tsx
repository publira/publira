import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatWeekdayName } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import * as SeriesShelf from "#components/series-shelf";
import { getCatalogTopWeeklySchedule } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getTenantDisplayTimeZone } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import * as WeeklySchedule from "./weekly-schedule";

/**
 * The serials of the week, one day at a time, opened on the day it is where
 * the tenant publishes.
 *
 * Which day that is comes out of the read rather than off this page's clock:
 * the module is prerendered like every other one here, so a weekday resolved
 * at render time would be the day the shell was built on. It is resolved
 * inside the cached read instead, under a tag the `roll-tenant-day` batch
 * drops when the tenant's calendar day turns — once a day, and only this
 * module's entry. Making the page itself request-time would answer the same
 * question by giving up the prerender of everything on it.
 *
 * The zone is the tenant's rather than the server's: which day it is where the
 * process happens to run says nothing about when the next episode arrives.
 *
 * A tenant whose series keep no weekly schedule draws nothing at all, heading
 * included, the way the genre module does — seven empty days would present a
 * schedule this site does not keep.
 */
const ScheduledWeek = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [timeZone, t] = await Promise.all([
    getTenantDisplayTimeZone(tenantId),
    getMessagesFor(locale),
  ]);

  const result = await getCatalogTopWeeklySchedule(tenantId, {
    locale,
    timeZone,
  });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.schedule_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { days, openWeekday } = result.value;

  if (days.every((day) => day.series.length === 0)) {
    return null;
  }

  return (
    <section aria-labelledby="weekly-schedule">
      <div className="border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="weekly-schedule">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.schedule_heading" />
          </Suspense>
        </h2>
      </div>
      <div className="mt-4">
        <WeeklySchedule.Root defaultWeekday={openWeekday}>
          <WeeklySchedule.Days
            aria-label={t("storefront.top.schedule_days_aria")}
          >
            {days.map((day) => (
              <WeeklySchedule.Day key={day.weekday} weekday={day.weekday}>
                {/* A weekday is calendar data, so it comes from `Intl` in the
                    reader's language rather than from the catalog. */}
                {formatWeekdayName(day.weekday, { locale, style: "short" })}
              </WeeklySchedule.Day>
            ))}
          </WeeklySchedule.Days>
          {days.map((day) => (
            <WeeklySchedule.DayPanel key={day.weekday} weekday={day.weekday}>
              {day.series.length > 0 ? (
                <SeriesShelf.Root
                  hideUntilConfirmed
                  locale={locale}
                  series={day.series}
                />
              ) : (
                <EmptyState.Root>
                  <EmptyState.Description>
                    <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                      <Message message="storefront.top.schedule_day_empty" />
                    </Suspense>
                  </EmptyState.Description>
                </EmptyState.Root>
              )}
            </WeeklySchedule.DayPanel>
          ))}
        </WeeklySchedule.Root>
      </div>
    </section>
  );
};

export const WeeklyScheduleSection = () => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="storefront.top.schedule_error" />
      </Suspense>
    }
  >
    <Suspense fallback={null}>
      <ScheduledWeek />
    </Suspense>
  </SectionErrorBoundary>
);
