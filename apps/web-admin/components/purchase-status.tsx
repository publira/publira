import type { BadgeTone } from "@publira/ui-components/badge";
import { StatusChip } from "@publira/ui-components/badge";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { parseInstant } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { PurchaseItem } from "#lib/purchase";

/**
 * Where a purchase stands at `now`, from what the API reports of it. A staff
 * refund is recorded refunded only when the provider's notification of it
 * arrives, so a refund asked for and one made are told apart, whether it
 * revoked the purchase at once or, being a refund in part, left it open. A
 * reading period that ran out is reported after the money, which is what a
 * refund decision turns on.
 */
export type PurchaseStatus =
  | "active"
  | "disputed"
  | "expired"
  | "partly_refunded"
  | "refunded"
  | "refunding";

export const purchaseStatus = (
  purchase: Pick<
    PurchaseItem,
    | "expiresAt"
    | "refundRequestedAmount"
    | "refundedAmount"
    | "refundedAt"
    | "revocationReason"
  >,
  now: Temporal.Instant
): PurchaseStatus => {
  if (purchase.revocationReason === "dispute") {
    return "disputed";
  }

  if (purchase.refundedAt || purchase.revocationReason === "refund") {
    return "refunded";
  }

  if (
    purchase.revocationReason === "staff" ||
    purchase.refundRequestedAmount > 0
  ) {
    return "refunding";
  }

  if (purchase.refundedAmount > 0) {
    return "partly_refunded";
  }

  // An expiry that cannot be read does not show that the period ran out, so the
  // purchase is not reported expired on it.
  const expiresAt = parseInstant(purchase.expiresAt);

  if (expiresAt && Temporal.Instant.compare(expiresAt, now) <= 0) {
    return "expired";
  }

  return "active";
};

const statusTone: Record<PurchaseStatus, BadgeTone> = {
  active: "success",
  disputed: "destructive",
  expired: "muted",
  partly_refunded: "warning",
  refunded: "muted",
  refunding: "info",
};

const PurchaseStatusLabel = ({ status }: { status: PurchaseStatus }) => {
  switch (status) {
    case "active": {
      return <Message message="admin.purchases.status.active" />;
    }

    case "disputed": {
      return <Message message="admin.purchases.status.disputed" />;
    }

    case "expired": {
      return <Message message="admin.purchases.status.expired" />;
    }

    case "partly_refunded": {
      return <Message message="admin.purchases.status.partly_refunded" />;
    }

    case "refunded": {
      return <Message message="admin.purchases.status.refunded" />;
    }

    case "refunding": {
      return <Message message="admin.purchases.status.refunding" />;
    }

    default: {
      return null;
    }
  }
};

export const PurchaseStatusChip = ({
  now,
  purchase,
}: {
  now: Temporal.Instant;
  purchase: Pick<
    PurchaseItem,
    | "expiresAt"
    | "refundRequestedAmount"
    | "refundedAmount"
    | "refundedAt"
    | "revocationReason"
    | "test"
  >;
}) => {
  const status = purchaseStatus(purchase, now);

  return (
    <span className="flex flex-wrap items-center gap-1">
      <StatusChip status={statusTone[status]}>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <PurchaseStatusLabel status={status} />
        </Suspense>
      </StatusChip>
      {purchase.test ? (
        <StatusChip status="muted">
          <Suspense fallback={<SkeletonLine className="h-4 w-10" />}>
            <Message message="admin.purchases.test_payment" />
          </Suspense>
        </StatusChip>
      ) : null}
    </span>
  );
};

/**
 * Where the reader paid: the provider's name as the server declares it, the
 * tenant's coins, the store, or that no payment was made. `providerNames` maps
 * a provider's id to its name; an id missing from it is shown as it is.
 */
export const PurchasePaidThrough = ({
  providerNames,
  purchase,
}: {
  providerNames: ReadonlyMap<string, string>;
  purchase: Pick<PurchaseItem, "provider" | "store">;
}) => {
  if (purchase.provider === "coins") {
    return (
      <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
        <Message message="admin.purchases.paid_through.coins" />
      </Suspense>
    );
  }

  if (purchase.provider) {
    return providerNames.get(purchase.provider) ?? purchase.provider;
  }

  switch (purchase.store) {
    case "": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.purchases.paid_through.none" />
        </Suspense>
      );
    }

    case "app_store": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.purchases.paid_through.app_store" />
        </Suspense>
      );
    }

    case "google_play": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.purchases.paid_through.google_play" />
        </Suspense>
      );
    }

    default: {
      return purchase.store;
    }
  }
};
