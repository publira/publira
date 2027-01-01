/**
 * What the stand-ins share: the application each one adds its calls to,
 * checking what a request carries, drawing a page, and posting a notification
 * to a tenant's storefront the way the provider would.
 */
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";

import { Hono } from "hono";
import type { Env, HonoRequest } from "hono";
import { html } from "hono/html";

/** The port a stand-in listens on, which the variable `variable` names. */
export const portFromEnv = (variable: string): number => {
  const port = Number(process.env[variable]);

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`${variable} must name the port to listen on`);
  }

  return port;
};

/**
 * An application that answers `/readyz`, which the stack waits for. One that
 * throws answers the error itself, so a spec fails on what went wrong here.
 */
export const standIn = <AppEnv extends Env>(): Hono<AppEnv> =>
  new Hono<AppEnv>()
    .get("/readyz", (c) => c.json({ status: "ok" }))
    .notFound((c) => c.text("not found", 404))
    .onError((thrown, c) => c.text(String(thrown), 500));

/**
 * `raw` parsed as JSON and checked with `guard`, and `null` when it is not
 * JSON or not what `guard` takes.
 */
export const parseJSON = <Body>(
  raw: string,
  guard: (value: unknown) => value is Body
): Body | null => {
  try {
    const body: unknown = JSON.parse(raw);

    return guard(body) ? body : null;
  } catch {
    return null;
  }
};

export const isString = (value: unknown): value is string =>
  typeof value === "string";

export const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The token of a request's `Authorization: Bearer`, or `""` without one. */
export const bearerOf = (request: HonoRequest): string =>
  /^Bearer (?<token>\S+)$/u.exec(request.header("authorization") ?? "")?.groups
    ?.token ?? "";

/** An id of `length` random digits, as a service numbers what it issues. */
export const randomDigits = (length: number): string =>
  Array.from(randomBytes(length), (byte) => String(byte % 10)).join("");

const yen = new Intl.NumberFormat("en", { currency: "JPY", style: "currency" });

/** An amount in yen, the one currency the stand-ins charge in. */
export const formatYen = (amount: number): string => yen.format(amount);

export const page = (title: string, body: ReturnType<typeof html>) =>
  html`<!doctype html>
    <html lang="en">
      <meta charset="utf-8" />
      <title>${title}</title>
      <main>${body}</main>
    </html> `;

/** What a URL answered a notification with. */
export interface Delivery {
  body: string;
  status: number;
}

/** Whether the URL refused the notification. */
export const isRefused = ({ status }: Delivery): boolean =>
  status < 200 || status >= 300;

/**
 * The page a stand-in stops on when the storefront refuses a notification, so
 * a spec fails on the page that says why rather than on an episode that never
 * opened.
 */
export const refusedPage = (url: string, { body, status }: Delivery) =>
  page(
    "Webhook refused",
    html`<h1>Webhook refused</h1>
      <p>${url} answered ${status}.</p>
      <pre>${body}</pre>`
  );

/**
 * Post `payload` to `url` with `headers` and answer the storefront's status
 * and body. A `localhost` name is reached on loopback, as RFC 6761 has every
 * such name resolve, which is how Chromium reaches the tenant hosts of the
 * stack; the `Host` header keeps the name, which is what the edge routes by.
 */
export const post = async (
  url: string,
  payload: string,
  headers: Record<string, string> = {}
): Promise<Delivery> => {
  const target = new URL(url);

  if (target.protocol !== "http:") {
    throw new Error(`cannot post to ${url}: only http is served`);
  }

  const { hostname } = target;
  const loopback = hostname === "localhost" || hostname.endsWith(".localhost");

  const outgoing = httpRequest({
    headers: {
      "content-length": Buffer.byteLength(payload),
      "content-type": "application/json; charset=utf-8",
      ...headers,
      host: target.host,
    },
    host: loopback ? "127.0.0.1" : hostname,
    method: "POST",
    path: `${target.pathname}${target.search}`,
    port: target.port || 80,
  });

  outgoing.end(payload);
  // SAFETY: a ClientRequest emits `response` with the one IncomingMessage.
  const [incoming] = (await once(outgoing, "response")) as [IncomingMessage];

  return { body: await text(incoming), status: incoming.statusCode ?? 0 };
};
