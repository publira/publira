import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTimeWithWeekday } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getLocale } from "#lib/locale";
import { resolveAccessToken } from "#lib/session";
import { getMyWaitFreeTicketState } from "#lib/wait-free";

import type { PurchaseSearchParams } from "../_lib/purchase-search-params";

interface UsedTicket {
  episodeId: string;
  seriesId: string;
  tenantId: string;
  /** The tenant's time zone, which both instants are written in. */
  timeZone: string;
}

/**
 * Until when the ticket the reader just used keeps the episode open, and when
 * the next one is ready. Both come from the reader's own tickets rather than
 * the URL, so a link that carries the query says nothing to a reader no ticket
 * opened this episode for.
 */
const UsedTicketNotice = async ({
  episodeId,
  seriesId,
  tenantId,
  timeZone,
}: UsedTicket) => {
  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  const state = await getMyWaitFreeTicketState(
    tenantId,
    seriesId,
    accessToken,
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

  const openUntil = state.value?.openUntil.get(episodeId);

  if (!state.value || !openUntil) {
    return null;
  }

  return (
    <output className="grid gap-1 rounded-control border border-success px-4 py-3 text-sm text-success tabular-nums">
      <span>
        <Message
          message="storefront.episode.wait_free_used"
          values={{
            date: formatDateTimeWithWeekday(openUntil, {
              fallback: "-",
              locale,
              timeZone,
            }),
          }}
        />
      </span>
      {state.value.ready ? null : (
        <span>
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
        </span>
      )}
    </output>
  );
};

const RETURN_PARAMS = ["wait_free"] as const;

/**
 * What the episode says, once, to a reader who used a wait-for-free ticket on
 * it: what the ticket gave them, or that it could not be used because the API
 * was out of reach or the reader tried too often. Every other refusal is a
 * state the gate itself words, so it needs no notice.
 */
export const WaitFreeNotice = ({
  waitFree,
  ...ticket
}: UsedTicket & {
  waitFree: PurchaseSearchParams["wait_free"];
}) => {
  if (!waitFree) {
    return null;
  }

  return (
    <>
      {waitFree === "used" ? (
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.wait_free.state_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <UsedTicketNotice {...ticket} />
          </Suspense>
        </SectionErrorBoundary>
      ) : (
        <p
          className="block rounded-control border border-destructive px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.episode.wait_free_error" />
          </Suspense>
        </p>
      )}
      <ReturnNoticeCleaner params={RETURN_PARAMS} />
    </>
  );
};
