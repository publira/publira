/**
 * Which reader this browser's push subscription was registered for, kept in
 * the browser beside the subscription.
 *
 * The server delivers through a subscription to whoever last registered it,
 * and nothing there ends that when the session it was registered under does:
 * a session that expires or is revoked leaves the subscription in the browser
 * and the row on the server, and the next reader to sign in on that browser is
 * shown the notifications of the reader before. Signing out gives the
 * subscription back, but a session that lapses never signs out. So the browser
 * records whom it registered the subscription for, and a signed-in page gives
 * back a subscription recorded for anyone else.
 *
 * Every function here touches `navigator` or `localStorage`, so it runs only
 * in the browser.
 */

import { isBrowserPushSupported, readPushSubscription } from "./browser-push";
import {
  readWebStorage,
  removeWebStorage,
  writeWebStorage,
} from "./web-storage";

/**
 * Per tenant, as the subscription's row is: a reader is an account of one
 * tenant, and the record says whose account the row went to.
 */
const storageKey = (tenantId: string): string =>
  `publira.push-subscription-owner.${tenantId}`;

/**
 * Record that this browser's subscription is registered, or is being
 * registered, to the reader `ownerKey` names, the value
 * `pushSubscriptionOwnerKey` gives for them.
 */
export const recordPushSubscriptionOwner = (
  tenantId: string,
  ownerKey: string
): void => {
  writeWebStorage("local", storageKey(tenantId), ownerKey);
};

/** Forget the record, once the subscription is given back or is about to be. */
export const forgetPushSubscriptionOwner = (tenantId: string): void => {
  removeWebStorage("local", storageKey(tenantId));
};

const giveBack = async (tenantId: string, ownerKey: string): Promise<void> => {
  if (!isBrowserPushSupported()) {
    return;
  }

  try {
    const subscription = await readPushSubscription();

    if (
      !subscription ||
      readWebStorage("local", storageKey(tenantId)) === ownerKey
    ) {
      return;
    }

    // The record goes first, so a subscription that cannot be given back now
    // is still recorded for no one, and the next page tries again.
    forgetPushSubscriptionOwner(tenantId);
    await subscription.unsubscribe();
  } catch {
    // A worker that is gone or a push service that cannot be reached leaves
    // nothing to give back from here; the page itself is unaffected.
  }
};

/** Keyed by tenant and reader, so two callers on one page share one check. */
const pending = new Map<string, Promise<void>>();

/**
 * Give back the browser's push subscription unless it is recorded as
 * registered to the reader `ownerKey` names.
 *
 * Only the browser is told. The server removes the row for a subscription the
 * browser has given back the first time the push service refuses a
 * notification to it, and its unregister call would not reach that row
 * anyway: it removes the caller's own rows, and this one is another reader's.
 *
 * A subscription recorded for no one is given back as well. Nothing says whom
 * it delivers to, and a reader who wants it turns notifications on again,
 * which records them.
 *
 * Callers on one page share the check in flight, so the notification settings
 * card, which reads the subscription right after, does not race the site
 * chrome's own call into registering a subscription that is being given back.
 */
export const giveBackPushSubscriptionNotOwnedBy = (
  tenantId: string,
  ownerKey: string
): Promise<void> => {
  const id = `${tenantId}\n${ownerKey}`;
  const inFlight = pending.get(id);

  if (inFlight) {
    return inFlight;
  }

  const check = giveBack(tenantId, ownerKey).finally(() => {
    pending.delete(id);
  });

  pending.set(id, check);

  return check;
};
