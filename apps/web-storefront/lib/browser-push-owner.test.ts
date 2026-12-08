// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetPushSubscriptionOwner,
  giveBackPushSubscriptionNotOwnedBy,
  recordPushSubscriptionOwner,
} from "./browser-push-owner";

const { mockIsSupported, mockReadSubscription } = vi.hoisted(() => ({
  mockIsSupported: vi.fn(),
  mockReadSubscription: vi.fn(),
}));

vi.mock("./browser-push", () => ({
  isBrowserPushSupported: mockIsSupported,
  readPushSubscription: mockReadSubscription,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TENANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STORAGE_KEY = `publira.push-subscription-owner.${TENANT_ID}`;
const READER = "reader-signed-in";
const PREVIOUS_READER = "reader-before";

const subscription = () => ({ unsubscribe: vi.fn().mockResolvedValue(true) });

beforeEach(() => {
  mockIsSupported.mockReturnValue(true);
  mockReadSubscription.mockResolvedValue(null);
});

afterEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe("the reader a browser's push subscription is recorded for", () => {
  it("keeps a subscription recorded for the reader signed in", async () => {
    const held = subscription();
    mockReadSubscription.mockResolvedValue(held);
    recordPushSubscriptionOwner(TENANT_ID, READER);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(held.unsubscribe).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(READER);
  });

  it("gives back a subscription recorded for another reader and forgets the record", async () => {
    const held = subscription();
    mockReadSubscription.mockResolvedValue(held);
    recordPushSubscriptionOwner(TENANT_ID, PREVIOUS_READER);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(held.unsubscribe).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("gives back a subscription recorded for no one", async () => {
    const held = subscription();
    mockReadSubscription.mockResolvedValue(held);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(held.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("reads the record of the tenant it is asked about", async () => {
    const held = subscription();
    mockReadSubscription.mockResolvedValue(held);
    recordPushSubscriptionOwner(OTHER_TENANT_ID, READER);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(held.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("leaves a record alone when the browser holds no subscription", async () => {
    recordPushSubscriptionOwner(TENANT_ID, PREVIOUS_READER);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(PREVIOUS_READER);
  });

  it("does not look for a subscription where the browser has no Push API", async () => {
    mockIsSupported.mockReturnValue(false);

    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(mockReadSubscription).not.toHaveBeenCalled();
  });

  it("settles, with the record forgotten, when the subscription cannot be given back", async () => {
    mockReadSubscription.mockResolvedValue({
      unsubscribe: vi.fn().mockRejectedValue(new Error("the worker is gone")),
    });
    recordPushSubscriptionOwner(TENANT_ID, PREVIOUS_READER);

    await expect(
      giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER)
    ).resolves.toBeUndefined();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("settles when the subscription cannot be read", async () => {
    mockReadSubscription.mockRejectedValue(new Error("the worker is gone"));

    await expect(
      giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER)
    ).resolves.toBeUndefined();
  });

  it("runs one check for callers on the same page at once", async () => {
    const held = subscription();
    mockReadSubscription.mockResolvedValue(held);

    await Promise.all([
      giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER),
      giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER),
    ]);

    expect(mockReadSubscription).toHaveBeenCalledTimes(1);
    expect(held.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("checks again once the earlier check has settled", async () => {
    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);
    await giveBackPushSubscriptionNotOwnedBy(TENANT_ID, READER);

    expect(mockReadSubscription).toHaveBeenCalledTimes(2);
  });

  it("forgets a record", () => {
    recordPushSubscriptionOwner(TENANT_ID, READER);
    forgetPushSubscriptionOwner(TENANT_ID);

    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
