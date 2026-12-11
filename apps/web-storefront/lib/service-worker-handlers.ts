/**
 * What the push service worker does: take control of the site's open tabs once
 * it activates, draw a notification when a message arrives, and open what the
 * reader tapped.
 *
 * The handlers are separated from `service-worker.ts` — the module Next.js
 * compiles into `_next/static/service-worker/` — so they can be driven by a
 * test with a stand-in scope instead of a real worker.
 */

/** A value `JSON.parse` can answer with, which is what a push body decodes to. */
export type JsonValue =
  | JsonValue[]
  | boolean
  | number
  | string
  | { [key: string]: JsonValue }
  | null;

/**
 * The message the outbox worker sends (`server/internal/push/web.go`). `title`
 * and `body` are the tenant's own content rather than copy, and `data` is the
 * routing block `notificationclick` reads.
 */
interface PushMessage {
  body: string;
  data: Record<string, string>;
  title: string;
}

/**
 * The pieces of `ServiceWorkerGlobalScope` this worker touches, declared here
 * rather than taken from `lib.webworker`: the app compiles against `lib.dom`,
 * where `self` is a `Window`, and loading both collides on every name they
 * share.
 */
export interface PushWorkerNotification {
  close: () => void;
  data: unknown;
}

export interface PushWorkerExtendableEvent {
  waitUntil: (promise: Promise<unknown>) => void;
}

export interface PushWorkerPushEvent {
  data: { json: () => JsonValue } | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

export interface PushWorkerNotificationClickEvent {
  notification: PushWorkerNotification;
  waitUntil: (promise: Promise<unknown>) => void;
}

export interface PushWorkerClient {
  focus: () => Promise<PushWorkerClient>;
  navigate: (url: string) => Promise<PushWorkerClient | null>;
  url: string;
}

export interface PushWorkerNotificationOptions {
  body?: string;
  data?: unknown;
  tag?: string;
}

export interface PushWorkerScope {
  /** Overloaded, so each event type carries the event the handler receives. */
  addEventListener: {
    (
      type: "activate",
      listener: (event: PushWorkerExtendableEvent) => void
    ): void;
    (type: "push", listener: (event: PushWorkerPushEvent) => void): void;
    (
      type: "notificationclick",
      listener: (event: PushWorkerNotificationClickEvent) => void
    ): void;
  };
  clients: {
    claim: () => Promise<void>;
    matchAll: (options: {
      includeUncontrolled: boolean;
      type: "window";
    }) => Promise<PushWorkerClient[]>;
    openWindow: (url: string) => Promise<PushWorkerClient | null>;
  };
  location: { origin: string };
  registration: {
    showNotification: (
      title: string,
      options: PushWorkerNotificationOptions
    ) => Promise<void>;
  };
}

const isText = (value: JsonValue | undefined): value is string =>
  typeof value === "string";

const isJsonObject = (
  value: JsonValue | undefined
): value is { [key: string]: JsonValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringRecord = (
  value: JsonValue | undefined
): value is Record<string, string> =>
  isJsonObject(value) && Object.values(value).every((entry) => isText(entry));

/** Whether a notification's data names a path on this site to open. */
const namesRoute = (data: unknown): data is { route: string } =>
  typeof data === "object" &&
  data !== null &&
  "route" in data &&
  typeof data.route === "string" &&
  data.route.startsWith("/");

/**
 * `null` for a payload this worker cannot draw the server's notification from.
 * A push arrives from the network, so it is parsed rather than trusted: an
 * undecodable body, or one naming no title, is not drawn as an empty
 * notification.
 *
 * This is the one boundary in the app where that check is written out by hand
 * rather than declared with zod. The worker is compiled as a browser bundle of
 * its own, and a dependency reaching for `node:process` fails that compilation
 * outright.
 */
const parsePushMessage = (event: PushWorkerPushEvent): PushMessage | null => {
  let raw: JsonValue | undefined;

  try {
    raw = event.data?.json();
  } catch {
    return null;
  }

  if (!isJsonObject(raw)) {
    return null;
  }

  const { body, data, title } = raw;

  if (!isText(title) || title.trim() === "") {
    return null;
  }

  return {
    body: isText(body) ? body : "",
    data: isStringRecord(data) ? data : {},
    title,
  };
};

/**
 * The URL a tap opens, always on this site's own origin.
 *
 * The server's `route` is a locale-less path (`/series/SR01/episodes/EP01`),
 * the same shape a stored `returnTo` has, so it lands on whichever language
 * the tenant serves its unprefixed URLs in. Anything else falls back to the
 * site root rather than sending the reader off the origin.
 *
 * What decides that is the **resolved** origin, not the shape of the string.
 * A path is spelled in more ways than a pattern can enumerate: `/\host/path`
 * starts with a single slash and is not protocol-relative, and `URL` still
 * resolves it to `https://host/path`, because a special scheme reads a
 * backslash as a separator.
 */
const clickTargetUrl = (
  scope: PushWorkerScope,
  { data }: PushWorkerNotification
): string => {
  const siteRoot = new URL("/", scope.location.origin);

  if (!namesRoute(data)) {
    return siteRoot.toString();
  }

  const target = new URL(data.route, siteRoot);

  return target.origin === siteRoot.origin
    ? target.toString()
    : siteRoot.toString();
};

const UNREADABLE_PUSH_TAG = "unreadable-push";

/**
 * What a push whose payload cannot be read shows: the site's host as the title
 * and nothing else, which a tap opens at the site root.
 *
 * Showing nothing is not an option. The subscription promises
 * `userVisibleOnly`, so a push that draws no notification leaves the browser to
 * draw its own generic one, and a browser that sees it happen repeatedly may
 * revoke the subscription. The host is the one name this worker knows without
 * asking the network, and it needs no copy in a language. A fixed tag makes a
 * second unreadable push replace the first rather than stack beside it.
 */
const showUnreadablePushNotification = async (
  scope: PushWorkerScope
): Promise<void> => {
  await scope.registration.showNotification(
    new URL(scope.location.origin).host,
    { data: {}, tag: UNREADABLE_PUSH_TAG }
  );
};

const showPushNotification = async (
  scope: PushWorkerScope,
  message: PushMessage
): Promise<void> => {
  const notificationId = message.data.notification_id;

  const options: PushWorkerNotificationOptions = {
    body: message.body,
    data: message.data,
  };

  // One notification per record, so a resent message replaces the one
  // already on screen instead of stacking a duplicate beside it.
  if (notificationId) {
    options.tag = notificationId;
  }

  await scope.registration.showNotification(message.title, options);
};

/**
 * Focus a window this site already has open and take it to the target, and
 * open a new one only when there is none. Opening unconditionally would leave
 * the reader with a second tab of the site they were already reading in.
 *
 * Only a window this worker controls is a candidate: `WindowClient.navigate()`
 * rejects for any other, which would leave the reader looking at the focused
 * tab without the page they tapped. The `activate` handler claims every tab
 * open when the worker starts, the one that turned notifications on included,
 * so a tab left uncontrolled is rare — one opened with a hard reload — and the
 * target opens in a new window instead.
 */
const openPushTarget = async (
  scope: PushWorkerScope,
  target: string
): Promise<void> => {
  const clients = await scope.clients.matchAll({
    includeUncontrolled: false,
    type: "window",
  });

  const existing = clients.find((client) =>
    client.url.startsWith(scope.location.origin)
  );

  if (existing) {
    await existing.focus();
    await existing.navigate(target);

    return;
  }

  await scope.clients.openWindow(target);
};

/** Wire the handlers onto the worker's global scope. */
export const registerPushHandlers = (scope: PushWorkerScope): void => {
  // The worker is first registered from a page that is already open, which a
  // worker controls only from its next load, and the storefront moves between
  // pages without reloading the document. The worker has no `fetch` handler,
  // so controlling a page changes nothing about how it loads.
  scope.addEventListener("activate", (event) => {
    event.waitUntil(scope.clients.claim());
  });

  scope.addEventListener("push", (event) => {
    const message = parsePushMessage(event);

    event.waitUntil(
      message
        ? showPushNotification(scope, message)
        : showUnreadablePushNotification(scope)
    );
  });

  scope.addEventListener("notificationclick", (event) => {
    event.notification.close();
    event.waitUntil(
      openPushTarget(scope, clickTargetUrl(scope, event.notification))
    );
  });
};
