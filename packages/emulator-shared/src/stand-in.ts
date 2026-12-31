/**
 * What the stand-ins share: reading a request, answering one, drawing a page,
 * and posting a notification to a tenant's storefront the way the provider
 * would.
 */
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

/** The port a stand-in listens on, which the variable `variable` names. */
export const portFromEnv = (variable: string): number => {
  const port = Number(process.env[variable]);

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`${variable} must name the port to listen on`);
  }

  return port;
};

export const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf-8");
};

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

/** The body of a request, as {@link parseJSON} reads it. */
export const readJSON = async <Body>(
  request: IncomingMessage,
  guard: (value: unknown) => value is Body
): Promise<Body | null> => parseJSON(await readBody(request), guard);

export const isString = (value: unknown): value is string =>
  typeof value === "string";

export const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The token of a request's `Authorization: Bearer`, or `""` without one. */
export const bearerOf = (request: IncomingMessage): string =>
  /^Bearer (?<token>\S+)$/u.exec(request.headers.authorization ?? "")?.groups
    ?.token ?? "";

/** An id of `length` random digits, as a service numbers what it issues. */
export const randomDigits = (length: number): string =>
  Array.from(randomBytes(length), (byte) => String(byte % 10)).join("");

export const answer = (
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string
): void => {
  response.writeHead(status, { "content-type": contentType });
  response.end(body);
};

export const answerJSON = <Body>(
  response: ServerResponse,
  status: number,
  body: Body
): void => answer(response, status, "application/json", JSON.stringify(body));

/** Refuse a request whose body is not what the call takes. */
export const refuse = (response: ServerResponse, requirement: string): void =>
  answerJSON(response, 400, { error: requirement });

export const redirect = (response: ServerResponse, location: string): void => {
  response.writeHead(303, { location });
  response.end();
};

export const escapeHTML = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const yen = new Intl.NumberFormat("en", { currency: "JPY", style: "currency" });

/** An amount in yen, the one currency the stand-ins charge in. */
export const formatYen = (amount: number): string => yen.format(amount);

export const page = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${escapeHTML(title)}</title>
<main>
${body}
</main>
</html>
`;

/**
 * The page a stand-in stops on when the storefront refuses a notification, so
 * a spec fails on the page that says why rather than on an episode that never
 * opened.
 */
export const refusedPage = (url: string, status: number, body: string) =>
  page(
    "Webhook refused",
    `<h1>Webhook refused</h1>
<p>${escapeHTML(url)} answered ${status}.</p>
<pre>${escapeHTML(body)}</pre>`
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
): Promise<{ body: string; status: number }> => {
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

  return { body: await readBody(incoming), status: incoming.statusCode ?? 0 };
};
