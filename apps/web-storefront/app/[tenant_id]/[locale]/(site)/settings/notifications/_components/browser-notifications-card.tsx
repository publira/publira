"use client";

import type { Locale } from "@publira/i18n";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Switch } from "@publira/ui-components/switch";
import { useEffect, useState, useTransition } from "react";

import { ClientMessage, useClientMessages } from "#components/client-message";
import {
  isBrowserPushSupported,
  readPushSubscription,
  subscribeToPush,
  toWebPushSubscriptionKeys,
} from "#lib/browser-push";
import {
  forgetPushSubscriptionOwner,
  giveBackPushSubscriptionNotOwnedBy,
  recordPushSubscriptionOwner,
} from "#lib/browser-push-owner";
import {
  registerBrowserPushAction,
  unregisterBrowserPushAction,
} from "#lib/push-actions";

/**
 * `unavailable` covers both a browser with no Push API and one whose service
 * worker registration was refused — private browsing, a blocked worker. Neither
 * can be subscribed, and the reader can do nothing about either from here, so
 * the card is left out entirely rather than showing a switch that cannot move.
 */
type SubscriptionState = "checking" | "off" | "on" | "unavailable";

/**
 * Register a subscription this browser already holds against the reader signed
 * in now, and give it back when that cannot be done.
 *
 * By the time this runs, a subscription recorded for another reader has been
 * given back, so what is left was registered to this one. Their row may still
 * be gone on the server — a newer browser of theirs can have replaced it — so
 * the subscription is registered again rather than read as on. When that fails
 * the subscription is dropped instead, so the switch never reads as on for a
 * subscription nothing delivers through.
 *
 * A refusal carries the message the server worded for it, or `null` when
 * there is none to show.
 */
const claimSubscription = async (
  subscription: PushSubscription,
  locale: Locale,
  tenantId: string,
  ownerKey: string
): Promise<{ message: string | null; ok: false } | { ok: true }> => {
  const keys = toWebPushSubscriptionKeys(subscription);
  let message: string | null = null;

  if (keys) {
    try {
      const result = await registerBrowserPushAction({
        ...keys,
        locale,
        tenantId,
      });

      if (result.ok) {
        recordPushSubscriptionOwner(tenantId, ownerKey);

        return result;
      }

      ({ message } = result);
    } catch {
      // An outage, or a session the server no longer accepts: either way the
      // subscription is not known to be this reader's.
    }
  }

  forgetPushSubscriptionOwner(tenantId);

  try {
    await subscription.unsubscribe();
  } catch {
    // The switch still reads off: whatever the push service kept is not
    // registered to this reader, and turning the switch on registers it.
  }

  return { message, ok: false };
};

export const BrowserNotificationsCard = ({
  locale,
  ownerKey,
  tenantId,
  vapidPublicKey,
}: {
  locale: Locale;
  /** The reader signed in, as `pushSubscriptionOwnerKey` gives them. */
  ownerKey: string;
  tenantId: string;
  vapidPublicKey: string;
}) => {
  const t = useClientMessages();
  const [state, setState] = useState<SubscriptionState>("checking");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Syncing with an external system: what this browser is subscribed to lives
  // in the Push API, and who it delivers to lives on the server. Only the two
  // together say whether the switch is on.
  useEffect(() => {
    let current = true;

    const read = async () => {
      if (!isBrowserPushSupported()) {
        setState("unavailable");

        return;
      }

      // The site chrome runs the same check on this page; the two share it, so
      // a subscription it is giving back is not registered again here.
      await giveBackPushSubscriptionNotOwnedBy(tenantId, ownerKey);

      let subscription: PushSubscription | null;

      try {
        subscription = await readPushSubscription();
      } catch {
        if (current) {
          setState("unavailable");
        }

        return;
      }

      if (!subscription) {
        if (current) {
          setState("off");
        }

        return;
      }

      const claim = await claimSubscription(
        subscription,
        locale,
        tenantId,
        ownerKey
      );

      if (current) {
        setState(claim.ok ? "on" : "off");
        setErrorMessage(claim.ok ? null : claim.message);
      }
    };

    void read();

    return () => {
      current = false;
    };
  }, [locale, ownerKey, tenantId]);

  /** Whether the browser ended up subscribed and registered to this reader. */
  const subscribeAndRegister = async (): Promise<boolean> => {
    const subscription = await subscribeToPush(vapidPublicKey);

    if (subscription === "denied") {
      setErrorMessage(
        t("storefront.settings.errors.browser_notifications_denied")
      );

      return false;
    }

    if (subscription === "dismissed") {
      // Pointing at the browser's settings here would name a switch that is not
      // there: closing the prompt stores no decision. "Try again" is what the
      // reader can actually do, and pressing it asks them once more.
      setErrorMessage(t("storefront.settings.browser_notifications_failed"));

      return false;
    }

    // Past this point the browser holds a subscription, and every way out that
    // does not end in a registration has to give it back: one the server has no
    // row for reads as a switch that is on while nothing is ever delivered.
    const keys = toWebPushSubscriptionKeys(subscription);

    if (!keys) {
      await subscription.unsubscribe();
      setErrorMessage(t("storefront.settings.browser_notifications_failed"));

      return false;
    }

    let result: Awaited<ReturnType<typeof registerBrowserPushAction>>;

    try {
      result = await registerBrowserPushAction({ ...keys, locale, tenantId });
    } catch (error) {
      await subscription.unsubscribe();
      throw error;
    }

    if (!result.ok) {
      await subscription.unsubscribe();
      setErrorMessage(result.message);

      return false;
    }

    return true;
  };

  const turnOn = async (): Promise<void> => {
    // Recorded before the subscription exists, not once the server has
    // registered it. The site chrome's owner check streams in after this card
    // and can run while the registration is on its way; a subscription recorded
    // for no one is one it gives back, in the browser alone, which leaves the
    // server's row behind with no subscription for turning off to unregister.
    recordPushSubscriptionOwner(tenantId, ownerKey);
    let registered: boolean;

    try {
      registered = await subscribeAndRegister();
    } catch (error) {
      forgetPushSubscriptionOwner(tenantId);
      throw error;
    }

    if (!registered) {
      forgetPushSubscriptionOwner(tenantId);

      return;
    }

    setState("on");
  };

  const turnOff = async (): Promise<void> => {
    const subscription = await readPushSubscription();

    if (!subscription) {
      setState("off");

      return;
    }

    // The server first: a failure there leaves the switch on, which is what the
    // reader would still be subscribed to.
    const result = await unregisterBrowserPushAction({
      endpoint: subscription.endpoint,
      locale,
      tenantId,
    });

    if (!result.ok) {
      setErrorMessage(result.message);

      return;
    }

    forgetPushSubscriptionOwner(tenantId);
    await subscription.unsubscribe();
    setState("off");
  };

  if (state === "unavailable") {
    return null;
  }

  const onCheckedChange = (checked: boolean): void => {
    setErrorMessage(null);
    startTransition(async () => {
      try {
        await (checked ? turnOn() : turnOff());
      } catch {
        // A push service that could not be reached, a worker that never became
        // active, or a failure the Action could not word. None of them leaves
        // the reader anything to read off the switch, so they are told the one
        // thing they can act on: it did not move, and they can try again.
        setErrorMessage(
          checked
            ? t("storefront.settings.browser_notifications_failed")
            : t("storefront.settings.browser_notifications_off_failed")
        );
      }
    });
  };

  return (
    <section className="border border-border bg-card p-6">
      <h2 className="mb-4 text-lg font-semibold">
        <ClientMessage message="storefront.settings.browser_notifications_heading" />
      </h2>
      <Field.Root className="grid-cols-[auto_1fr] items-start gap-x-3">
        <Switch
          checked={state === "on"}
          className="row-span-2 mt-0.5"
          disabled={isPending || state === "checking"}
          onCheckedChange={onCheckedChange}
        />
        <Field.Label className="text-sm">
          <ClientMessage message="storefront.settings.browser_notifications_label" />
        </Field.Label>
        <Field.Description className="col-start-2">
          <ClientMessage message="storefront.settings.browser_notifications_help" />
        </Field.Description>
      </Field.Root>
      {errorMessage ? (
        <FormMessage className="mt-4" variant="destructive">
          {errorMessage}
        </FormMessage>
      ) : null}
    </section>
  );
};
