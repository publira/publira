"use client";

import { useEffect } from "react";

import { giveBackPushSubscriptionNotOwnedBy } from "#lib/browser-push-owner";

/**
 * Gives back a push subscription this browser holds for another reader, on
 * every page the reader signed in sees. It renders nothing.
 *
 * The notification settings card would find such a subscription too, but only
 * a reader who opens it; until then the subscription would go on delivering
 * the previous reader's notifications here.
 */
export const PushSubscriptionOwnerCheck = ({
  ownerKey,
  tenantId,
}: {
  ownerKey: string;
  tenantId: string;
}) => {
  // Syncing with an external system: the subscription lives in the Push API.
  useEffect(() => {
    void giveBackPushSubscriptionNotOwnedBy(tenantId, ownerKey);
  }, [ownerKey, tenantId]);

  return null;
};
