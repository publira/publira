import { describe, expect, it, vi } from "vitest";

import type {
  JsonValue,
  PushWorkerClient,
  PushWorkerExtendableEvent,
  PushWorkerNotificationClickEvent,
  PushWorkerPushEvent,
  PushWorkerScope,
} from "./service-worker-handlers";
import { registerPushHandlers } from "./service-worker-handlers";

const ORIGIN = "https://tenant.test";

interface Listeners {
  activate?: (event: PushWorkerExtendableEvent) => void;
  notificationclick?: (event: PushWorkerNotificationClickEvent) => void;
  push?: (event: PushWorkerPushEvent) => void;
}

/** A window client, and whether this worker controls it. */
interface OpenWindow {
  client: PushWorkerClient;
  controlled: boolean;
}

const createScope = (windows: OpenWindow[] = []) => {
  const listeners: Listeners = {};

  const showNotification = vi
    .fn<PushWorkerScope["registration"]["showNotification"]>()
    .mockResolvedValue();

  const claim = vi
    .fn<PushWorkerScope["clients"]["claim"]>()
    .mockResolvedValue();

  // Answers the way `Clients.matchAll` does: the windows this worker controls,
  // and the others too only when asked for them.
  const matchAll = vi
    .fn<PushWorkerScope["clients"]["matchAll"]>()
    .mockImplementation(({ includeUncontrolled }) =>
      Promise.resolve(
        windows.flatMap(({ client, controlled }) =>
          controlled || includeUncontrolled ? [client] : []
        )
      )
    );

  const openWindow = vi
    .fn<PushWorkerScope["clients"]["openWindow"]>()
    .mockResolvedValue(null);

  // Takes either overload's listener, and files it under the event it is for.
  const addEventListener: PushWorkerScope["addEventListener"] = (
    type: keyof Listeners,
    listener: (event: never) => void
  ) => {
    Object.assign(listeners, { [type]: listener });
  };

  const scope: PushWorkerScope = {
    addEventListener,
    clients: { claim, matchAll, openWindow },
    location: { origin: ORIGIN },
    registration: { showNotification },
  };

  registerPushHandlers(scope);

  return { claim, listeners, matchAll, openWindow, showNotification };
};

/** A `PushEvent` whose body is whatever `json()` is made to answer. */
const pushEvent = (json: () => JsonValue) => {
  const waited: Promise<unknown>[] = [];

  return {
    event: {
      data: { json },
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
    } satisfies PushWorkerPushEvent,
    settle: () => Promise.all(waited),
    waited,
  };
};

const clickEvent = (data: JsonValue) => {
  const waited: Promise<unknown>[] = [];
  const close = vi.fn();

  return {
    close,
    event: {
      notification: { close, data },
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
    } satisfies PushWorkerNotificationClickEvent,
    settle: () => Promise.all(waited),
  };
};

/**
 * A window on `url`. `navigate` rejects for a window this worker does not
 * control, as `WindowClient.navigate()` does.
 */
const windowClient = (url: string, controlled = true): OpenWindow => {
  const client: PushWorkerClient = {
    focus: vi.fn(() => Promise.resolve(client)),
    navigate: vi.fn(() =>
      controlled
        ? Promise.resolve(client)
        : Promise.reject(
            new TypeError("This service worker is not the client's active")
          )
    ),
    url,
  };

  return { client, controlled };
};

describe("registerPushHandlers", () => {
  it("takes control of the open tabs once it activates", async () => {
    const { claim, listeners } = createScope();
    const waited: Promise<unknown>[] = [];

    listeners.activate?.({
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
    });
    await Promise.all(waited);

    expect(waited).toHaveLength(1);
    expect(claim).toHaveBeenCalled();
  });

  it("draws the notification the server sent, tagged by the record behind it", async () => {
    const { listeners, showNotification } = createScope();

    const { event, settle } = pushEvent(() => ({
      body: "Episode 12",
      data: {
        notification_id: "8a7f4f0e-0000-4000-8000-000000000000",
        route: "/series/SR01/episodes/EP12",
      },
      title: "Example Series",
    }));

    listeners.push?.(event);
    await settle();

    expect(showNotification).toHaveBeenCalledWith("Example Series", {
      body: "Episode 12",
      data: {
        notification_id: "8a7f4f0e-0000-4000-8000-000000000000",
        route: "/series/SR01/episodes/EP12",
      },
      tag: "8a7f4f0e-0000-4000-8000-000000000000",
    });
  });

  it.each([
    [
      "is not JSON",
      () => {
        throw new SyntaxError("not JSON");
      },
    ],
    ["names no title", () => ({ body: "Episode 12" })],
    ["names a blank title", () => ({ body: "Episode 12", title: "  " })],
    ["is not an object", () => ["Example Series"]],
  ])(
    "draws the site's host alone for a payload that %s",
    async (_label, json: () => JsonValue) => {
      const { listeners, showNotification } = createScope();
      const { event, settle, waited } = pushEvent(json);

      listeners.push?.(event);
      await settle();

      expect(waited).toHaveLength(1);
      expect(showNotification).toHaveBeenCalledWith("tenant.test", {
        data: {},
        tag: "unreadable-push",
      });
    }
  );

  it("draws the site's host alone for a push with no payload", async () => {
    const { listeners, showNotification } = createScope();
    const waited: Promise<unknown>[] = [];

    listeners.push?.({
      data: null,
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
    });
    await Promise.all(waited);

    expect(showNotification).toHaveBeenCalledWith("tenant.test", {
      data: {},
      tag: "unreadable-push",
    });
  });

  it("opens the site root for a tap on the notification of an unreadable push", async () => {
    const { listeners, openWindow } = createScope();
    const { event, settle } = clickEvent({});

    listeners.notificationclick?.(event);
    await settle();

    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });

  it("takes a window this site already has open to the route", async () => {
    const open = windowClient(`${ORIGIN}/my`);
    const { client } = open;
    const { listeners, openWindow } = createScope([open]);

    const { close, event, settle } = clickEvent({
      route: "/series/SR01/episodes/EP12",
    });

    listeners.notificationclick?.(event);
    await settle();

    expect(close).toHaveBeenCalled();
    expect(client.focus).toHaveBeenCalled();
    expect(client.navigate).toHaveBeenCalledWith(
      `${ORIGIN}/series/SR01/episodes/EP12`
    );
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens a window rather than one this worker does not control", async () => {
    const open = windowClient(`${ORIGIN}/my`, false);
    const { client } = open;
    const { listeners, openWindow } = createScope([open]);

    const { event, settle } = clickEvent({
      route: "/series/SR01/episodes/EP12",
    });

    listeners.notificationclick?.(event);
    await settle();

    expect(client.navigate).not.toHaveBeenCalled();
    expect(client.focus).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith(
      `${ORIGIN}/series/SR01/episodes/EP12`
    );
  });

  it("opens a window when this site has none", async () => {
    const { listeners, openWindow } = createScope();

    const { event, settle } = clickEvent({
      route: "/series/SR01/episodes/EP12",
    });

    listeners.notificationclick?.(event);
    await settle();

    expect(openWindow).toHaveBeenCalledWith(
      `${ORIGIN}/series/SR01/episodes/EP12`
    );
  });

  it.each([
    ["an absolute URL", { route: "https://elsewhere.test/steal" }],
    ["a protocol-relative URL", { route: "//elsewhere.test/steal" }],
    // `URL` reads a backslash as a separator under a special scheme, so this
    // resolves off the origin while looking like an ordinary path.
    [
      "a backslash standing in for the second slash",
      { route: "/\\elsewhere.test/steal" },
    ],
    ["no route at all", { notification_id: "abc" }],
  ])("opens the site root for %s", async (_label, data) => {
    const { listeners, openWindow } = createScope();
    const { event, settle } = clickEvent(data);

    listeners.notificationclick?.(event);
    await settle();

    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });
});
