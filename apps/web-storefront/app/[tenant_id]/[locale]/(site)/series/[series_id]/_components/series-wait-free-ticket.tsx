import type { Locale } from "@publira/i18n";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTimeWithWeekday } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import { resolveAccessToken } from "#lib/session";
import { getMyWaitFreeTicketState } from "#lib/wait-free";

/**
 * Whether this reader's wait-for-free ticket on the series is ready, or when
 * the next one is, under the rule every reader is shown.
 *
 * Member-specific, so it sits in a `<Suspense>` of its own. A guest has no
 * ticket to speak of and sees the rule alone.
 */
export const SeriesWaitFreeTicket = async ({
  locale,
  seriesId,
  tenantId,
  timeZone,
}: {
  locale: Locale;
  seriesId: string;
  tenantId: string;
  /** The tenant's time zone, for the instant the next ticket is ready. */
  timeZone: string;
}) => {
  const state = await getMyWaitFreeTicketState(
    tenantId,
    seriesId,
    await resolveAccessToken(),
    locale
  );

  if (!state.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.wait_free.state_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{state.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (!state.value) {
    return null;
  }

  if (state.value.ready) {
    return (
      <p className="text-sm text-success">
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message message="storefront.series.wait_free_ready" />
        </Suspense>
      </p>
    );
  }

  return (
    <p className="text-sm tabular-nums">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message
          message="storefront.wait_free.next_ready_at"
          values={{
            date: formatDateTimeWithWeekday(state.value.nextAvailableAt, {
              fallback: "-",
              locale,
              timeZone,
            }),
          }}
        />
      </Suspense>
    </p>
  );
};
