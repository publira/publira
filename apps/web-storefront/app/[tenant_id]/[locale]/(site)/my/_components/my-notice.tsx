import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getLocale } from "#lib/locale";
import { getMySubscription, holdsSubscription } from "#lib/subscriptions";
import { getTenantId } from "#lib/tenant-id";

import { parseMyNoticeSearchParams } from "../_lib/notice-search-params";
import type { MyNoticeSearchParams } from "../_lib/notice-search-params";
import type { MyPageSearchParams } from "../_lib/search-params";

const SubscribedNotice = ({ children }: { children: ReactNode }) => (
  <output className="block rounded-control border border-success px-4 py-3 text-sm text-success">
    {children}
  </output>
);

/**
 * Says the plan has started once the subscription is recorded, and that the
 * payment is being confirmed until then. A checkout is refused to a reader who
 * holds a subscription, so one they hold now is the one they just paid for, and
 * one that is over is an earlier one.
 */
const SubscriptionState = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  const result = await getMySubscription(tenantId, locale);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="storefront.my.subscription_state_error" />
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  return (
    <SubscribedNotice>
      {result.subscription && holdsSubscription(result.subscription) ? (
        <Message message="storefront.my.subscription_complete" />
      ) : (
        <Message message="storefront.my.subscription_success" />
      )}
    </SubscribedNotice>
  );
};

const MyOutcome = ({ billing, subscription }: MyNoticeSearchParams) => {
  if (subscription === "success") {
    return (
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="storefront.my.subscription_state_error" />
          </Suspense>
        }
      >
        <Suspense
          fallback={
            <SubscribedNotice>
              <SkeletonLine className="h-4 w-full" />
            </SubscribedNotice>
          }
        >
          <SubscriptionState />
        </Suspense>
      </SectionErrorBoundary>
    );
  }

  if (billing === "unavailable") {
    return (
      <p
        className="rounded-control border border-destructive px-4 py-3 text-sm text-destructive"
        role="alert"
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.my.errors.billing_unavailable" />
        </Suspense>
      </p>
    );
  }

  if (billing === "error") {
    return (
      <p
        className="rounded-control border border-destructive px-4 py-3 text-sm text-destructive"
        role="alert"
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.my.billing_error" />
        </Suspense>
      </p>
    );
  }

  return null;
};

const RETURN_PARAMS = ["billing", "session_id", "subscription"] as const;

/**
 * What `/my` says to a reader coming back to it from a plan's checkout, or
 * from a billing portal that could not be opened. A reader who arrived any
 * other way sees nothing.
 *
 * A paid checkout is worded by the subscription the reader holds: Stripe's
 * notification records it, usually before the reader is back. Until it does, the
 * plan section shows no plan, and the notice says the payment is being
 * confirmed.
 */
export const MyNotice = async ({
  searchParams,
}: {
  searchParams: MyPageSearchParams;
}) => {
  const { billing, subscription } = parseMyNoticeSearchParams(
    await searchParams
  );

  return billing || subscription ? (
    <>
      <MyOutcome billing={billing} subscription={subscription} />
      <ReturnNoticeCleaner params={RETURN_PARAMS} />
    </>
  ) : null;
};
