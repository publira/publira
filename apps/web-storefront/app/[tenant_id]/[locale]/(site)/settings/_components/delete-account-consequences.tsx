import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { getMyCoinBalance } from "#lib/coins";
import type { CoinBalanceItem, MyCoinsResult } from "#lib/coins";
import { getLocale } from "#lib/locale";
import {
  getMySubscription,
  holdsSubscription,
  storeSubscriptionsUrls,
} from "#lib/subscriptions";
import type { GetMySubscriptionResult } from "#lib/subscriptions";
import { getTenantId } from "#lib/tenant-id";

const ZERO = 0n;

const storeLinkClassName = cn("text-primary underline underline-offset-4");

const Consequence = ({ children }: { children: ReactNode }) => (
  <li>
    <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
      {children}
    </Suspense>
  </li>
);

/**
 * A store subscription outlives the account: the store goes on billing it
 * until the reader cancels it there, so the item links to the store's page
 * for it, which opens beside the confirmation rather than in its place.
 */
const StoreSubscriptionConsequence = ({
  store,
}: {
  store: "app_store" | "google_play";
}) => {
  if (store === "app_store") {
    return (
      <Consequence>
        <Message message="storefront.settings.delete_consequence_subscription_app_store" />{" "}
        <a
          className={storeLinkClassName}
          href={storeSubscriptionsUrls.app_store}
          rel="noopener noreferrer"
          target="_blank"
        >
          <Message message="storefront.my.manage_in_app_store" />
        </a>
      </Consequence>
    );
  }

  return (
    <Consequence>
      <Message message="storefront.settings.delete_consequence_subscription_google_play" />{" "}
      <a
        className={storeLinkClassName}
        href={storeSubscriptionsUrls.google_play}
        rel="noopener noreferrer"
        target="_blank"
      >
        <Message message="storefront.my.manage_in_google_play" />
      </a>
    </Consequence>
  );
};

/**
 * What deleting the account does to the reader's subscription, by what bills
 * it. A plan Stripe bills is canceled with the account; one a store bills is
 * not. A plan that is over, or none, has nothing to say. When the read fails,
 * the item says both, so a reader who subscribed in the app is not left to
 * assume deletion stops the store's billing.
 */
const SubscriptionConsequence = ({
  result,
}: {
  result: GetMySubscriptionResult;
}) => {
  if (!result.ok) {
    return (
      <Consequence>
        <Message message="storefront.settings.delete_consequence_subscription_unknown" />
      </Consequence>
    );
  }

  const { subscription } = result;

  if (!(subscription && holdsSubscription(subscription))) {
    return null;
  }

  if (subscription.cancelAtPeriodEnd) {
    return (
      <Consequence>
        <Message message="storefront.settings.delete_consequence_subscription_canceled" />
      </Consequence>
    );
  }

  if (subscription.store) {
    return <StoreSubscriptionConsequence store={subscription.store} />;
  }

  return (
    <Consequence>
      <Message message="storefront.settings.delete_consequence_subscription" />
    </Consequence>
  );
};

/**
 * The coins the reader would lose, counted in the tenant's word for them. A
 * site without coins, an empty balance, and a balance that could not be read
 * say nothing.
 */
const CoinsConsequence = ({
  result,
}: {
  result: MyCoinsResult<CoinBalanceItem>;
}) => {
  if (!(result.ok && result.value && result.value.coins > ZERO)) {
    return null;
  }

  return (
    <Consequence>
      <Message
        message="storefront.settings.delete_consequence_coins"
        values={{ coin_name: result.value.coinName, count: result.value.coins }}
      />
    </Consequence>
  );
};

/**
 * What deleting the account takes from this reader, said before they confirm
 * it: their plan, by the store or the site that bills it, the coins they hold,
 * what they bought, and their reading records.
 */
export const DeleteAccountConsequences = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [subscription, coins] = await Promise.all([
    getMySubscription(tenantId, locale),
    getMyCoinBalance(tenantId, locale),
  ]);

  return (
    <div className="mt-2 space-y-2 text-sm">
      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="storefront.settings.delete_consequences_lead" />
        </Suspense>
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <SubscriptionConsequence result={subscription} />
        <CoinsConsequence result={coins} />
        <Consequence>
          <Message message="storefront.settings.delete_consequence_purchases" />
        </Consequence>
        <Consequence>
          <Message message="storefront.settings.delete_consequence_records" />
        </Consequence>
      </ul>
    </div>
  );
};
