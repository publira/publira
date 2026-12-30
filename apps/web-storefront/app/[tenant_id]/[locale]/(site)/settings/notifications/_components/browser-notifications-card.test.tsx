// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  giveBackPushSubscriptionNotOwnedBy,
  recordPushSubscriptionOwner,
} from "#lib/browser-push-owner";
import { renderWithClientMessages } from "#lib/render-with-client-messages";

import { BrowserNotificationsCard } from "./browser-notifications-card";

const {
  mockIsSupported,
  mockReadSubscription,
  mockRegisterAction,
  mockSubscribe,
  mockToKeys,
  mockUnregisterAction,
} = vi.hoisted(() => ({
  mockIsSupported: vi.fn(),
  mockReadSubscription: vi.fn(),
  mockRegisterAction: vi.fn(),
  mockSubscribe: vi.fn(),
  mockToKeys: vi.fn(),
  mockUnregisterAction: vi.fn(),
}));

vi.mock("#lib/browser-push", () => ({
  isBrowserPushSupported: mockIsSupported,
  readPushSubscription: mockReadSubscription,
  subscribeToPush: mockSubscribe,
  toWebPushSubscriptionKeys: mockToKeys,
}));

vi.mock("#lib/push-actions", () => ({
  registerBrowserPushAction: mockRegisterAction,
  unregisterBrowserPushAction: mockUnregisterAction,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ENDPOINT = "https://push.test/subscriptions/abc";
const KEYS = { auth: "auth-key", endpoint: ENDPOINT, p256dh: "p256dh-key" };
const OWNER_KEY = "reader-signed-in";
const OWNER_STORAGE_KEY = `publira.push-subscription-owner.${TENANT_ID}`;

/** What the English catalog words each state as. */
const copy = {
  denied:
    "Notifications are turned off for this site. Turn them on in your browser settings.",
  heading: "Browser notifications",
  label: "Receive push notifications in this browser",
  turnOffFailed: "Could not turn notifications off. Try again.",
  turnOnFailed: "Could not turn notifications on. Try again.",
};

const renderCard = () =>
  renderWithClientMessages(
    <BrowserNotificationsCard
      locale="en"
      ownerKey={OWNER_KEY}
      tenantId={TENANT_ID}
      vapidPublicKey="AAECAwQFBgcICQoLDA0ODw"
    />
  );

/** A subscription the browser stops holding once it is given back. */
const givenBackOnUnsubscribe = () => ({
  endpoint: ENDPOINT,
  unsubscribe: vi.fn(() => {
    mockReadSubscription.mockResolvedValue(null);

    return Promise.resolve(true);
  }),
});

/** Throws unless the switch is on screen in exactly this state. */
const findSwitch = (checked: boolean) =>
  screen.findByRole("switch", { checked, name: copy.label });

/**
 * The toggle starts an async transition, so the click is flushed inside `act`
 * rather than left for an assertion to catch half-settled.
 */
const toggle = async (checked: boolean): Promise<void> => {
  const control = await findSwitch(checked);
  await act(() => {
    fireEvent.click(control);
  });
};

beforeEach(() => {
  mockIsSupported.mockReturnValue(true);
  mockReadSubscription.mockResolvedValue(null);
  mockRegisterAction.mockResolvedValue({ ok: true });
  mockToKeys.mockReturnValue(KEYS);
  // The site chrome's check has recorded this reader for whatever the browser
  // holds, unless a test says otherwise.
  recordPushSubscriptionOwner(TENANT_ID, OWNER_KEY);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("BrowserNotificationsCard", () => {
  it("leaves the card out entirely where the browser has no Push API", async () => {
    mockIsSupported.mockReturnValue(false);

    await renderCard();

    await waitFor(() => {
      expect(screen.queryByText(copy.heading)).toBeNull();
    });
  });

  it("starts on once the subscription the browser holds is registered to the reader signed in", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockReadSubscription.mockResolvedValue(subscription);

    await renderCard();

    expect(await findSwitch(true)).toBeTruthy();
    expect(mockRegisterAction).toHaveBeenCalledWith({
      ...KEYS,
      locale: "en",
      tenantId: TENANT_ID,
    });
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
  });

  it("starts off and gives back a subscription recorded for another reader without registering it", async () => {
    const subscription = givenBackOnUnsubscribe();
    mockReadSubscription.mockResolvedValue(subscription);
    recordPushSubscriptionOwner(TENANT_ID, "reader-before");

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(mockRegisterAction).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(OWNER_STORAGE_KEY)).toBeNull();
  });

  it("starts off and gives back a subscription recorded for no one without registering it", async () => {
    const subscription = givenBackOnUnsubscribe();
    mockReadSubscription.mockResolvedValue(subscription);
    window.localStorage.clear();

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(mockRegisterAction).not.toHaveBeenCalled();
  });

  it("starts off and gives the subscription back when the server will not register it to the reader signed in", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockReadSubscription.mockResolvedValue(subscription);
    mockRegisterAction.mockResolvedValue({
      message: "Too many requests. Try again later.",
      ok: false,
    });

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
    expect(
      await screen.findByText("Too many requests. Try again later.")
    ).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });

  it("starts off and gives the subscription back when its registration fails outright", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockReadSubscription.mockResolvedValue(subscription);
    mockRegisterAction.mockRejectedValue(new Error("the API is unreachable"));

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(screen.queryByText(copy.turnOnFailed)).toBeNull();
  });

  it("starts off and gives back a subscription that lacks its keys", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockReadSubscription.mockResolvedValue(subscription);
    mockToKeys.mockReturnValue(null);

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(mockRegisterAction).not.toHaveBeenCalled();
  });

  it("starts off when the subscription it could not register cannot be given back either", async () => {
    const subscription = {
      endpoint: ENDPOINT,
      unsubscribe: vi.fn().mockRejectedValue(new Error("the worker is gone")),
    };

    mockReadSubscription.mockResolvedValue(subscription);
    mockRegisterAction.mockRejectedValue(new Error("the API is unreachable"));

    await renderCard();

    expect(await findSwitch(false)).toBeTruthy();
  });

  it("subscribes and registers the browser, and records for whom, when the reader turns it on", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockSubscribe.mockResolvedValue(subscription);
    mockRegisterAction.mockResolvedValue({ ok: true });
    window.localStorage.clear();

    await renderCard();
    await toggle(false);

    expect(await findSwitch(true)).toBeTruthy();
    expect(mockRegisterAction).toHaveBeenCalledWith({
      ...KEYS,
      locale: "en",
      tenantId: TENANT_ID,
    });
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(OWNER_STORAGE_KEY)).toBe(OWNER_KEY);
  });

  it("keeps the subscription it is registering from the site chrome's check that runs meanwhile", async () => {
    const subscription = givenBackOnUnsubscribe();
    const registration = Promise.withResolvers<{ ok: true }>();
    mockSubscribe.mockImplementation(() => {
      mockReadSubscription.mockResolvedValue(subscription);

      return Promise.resolve(subscription);
    });
    mockRegisterAction.mockReturnValue(registration.promise);
    window.localStorage.clear();

    await renderCard();
    await toggle(false);
    await waitFor(() => {
      expect(mockRegisterAction).toHaveBeenCalled();
    });

    // The header's check streams in after the card, so it can first run while
    // the registration is still on its way.
    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, OWNER_KEY);
    await act(() => {
      registration.resolve({ ok: true });
    });

    expect(await findSwitch(true)).toBeTruthy();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(OWNER_STORAGE_KEY)).toBe(OWNER_KEY);
  });

  it("forgets for whom when the browser ends up not registered", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockSubscribe.mockResolvedValue(subscription);
    mockRegisterAction.mockResolvedValue({
      message: "Sign in to continue.",
      ok: false,
    });
    window.localStorage.clear();

    await renderCard();
    await toggle(false);

    expect(await screen.findByText("Sign in to continue.")).toBeTruthy();
    expect(window.localStorage.getItem(OWNER_STORAGE_KEY)).toBeNull();
  });

  it("settles back to off and points at browser settings when permission is refused", async () => {
    mockSubscribe.mockResolvedValue("denied");

    await renderCard();
    await toggle(false);

    expect(await screen.findByText(copy.denied)).toBeTruthy();
    expect(await findSwitch(false)).toBeTruthy();
    expect(mockRegisterAction).not.toHaveBeenCalled();
  });

  it("says to try again, not to visit settings, when the prompt is dismissed", async () => {
    // Closing the prompt stores no decision, so there is nothing in the
    // browser's settings for the denied copy to point the reader at.
    mockSubscribe.mockResolvedValue("dismissed");

    await renderCard();
    await toggle(false);

    expect(await screen.findByText(copy.turnOnFailed)).toBeTruthy();
    expect(screen.queryByText(copy.denied)).toBeNull();
    expect(await findSwitch(false)).toBeTruthy();
    expect(mockRegisterAction).not.toHaveBeenCalled();
  });

  it("drops the subscription again when the server refuses the registration", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockSubscribe.mockResolvedValue(subscription);
    mockRegisterAction.mockResolvedValue({
      message: "Sign in to continue.",
      ok: false,
    });

    await renderCard();
    await toggle(false);

    expect(await screen.findByText("Sign in to continue.")).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(await findSwitch(false)).toBeTruthy();
  });

  it("gives the subscription back when the registration fails outright", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockSubscribe.mockResolvedValue(subscription);
    mockRegisterAction.mockRejectedValue(new Error("the API is unreachable"));

    await renderCard();
    await toggle(false);

    expect(await screen.findByText(copy.turnOnFailed)).toBeTruthy();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(await findSwitch(false)).toBeTruthy();
  });

  it("keeps the switch on and says so when the browser cannot be read", async () => {
    // Once for the check of whose it is, once for the card's own read.
    mockReadSubscription.mockResolvedValueOnce({ endpoint: ENDPOINT });
    mockReadSubscription.mockResolvedValueOnce({ endpoint: ENDPOINT });
    mockReadSubscription.mockRejectedValue(new Error("the worker is gone"));

    await renderCard();
    await toggle(true);

    expect(await screen.findByText(copy.turnOffFailed)).toBeTruthy();
    expect(await findSwitch(true)).toBeTruthy();
  });

  it("unregisters on the server before unsubscribing the browser, and forgets for whom", async () => {
    const order: string[] = [];

    mockReadSubscription.mockResolvedValue({
      endpoint: ENDPOINT,
      unsubscribe: vi.fn(() => {
        order.push("unsubscribe");

        return Promise.resolve(true);
      }),
    });
    mockUnregisterAction.mockImplementation(() => {
      order.push("unregister");

      return Promise.resolve({ ok: true });
    });

    await renderCard();
    await toggle(true);

    expect(await findSwitch(false)).toBeTruthy();
    expect(mockUnregisterAction).toHaveBeenCalledWith({
      endpoint: ENDPOINT,
      locale: "en",
      tenantId: TENANT_ID,
    });
    expect(order).toEqual(["unregister", "unsubscribe"]);
    expect(window.localStorage.getItem(OWNER_STORAGE_KEY)).toBeNull();
  });

  it("keeps the switch on when the server could not unregister the browser", async () => {
    const subscription = { endpoint: ENDPOINT, unsubscribe: vi.fn() };
    mockReadSubscription.mockResolvedValue(subscription);
    mockUnregisterAction.mockResolvedValue({
      message: copy.turnOffFailed,
      ok: false,
    });

    await renderCard();
    await toggle(true);

    expect(await screen.findByText(copy.turnOffFailed)).toBeTruthy();
    expect(await findSwitch(true)).toBeTruthy();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
  });
});
