/**
 * Identify which backend port received the request.
 *
 *     node e2e/routing/echo.ts
 *
 * The routing check puts one proxy in front of this process, which listens on
 * every backend port the contract names and echoes what arrived — the path,
 * and the headers the edge is supposed to have removed or set. That is how the
 * suite asserts the path each backend receives, host matching, the request
 * headers each backend is promised, and how much of a body got through.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";

/**
 * W3C Trace Context headers the edge drops. Echoing what the backend actually
 * received is how the suite asserts they are gone.
 */
const TRACE_CONTEXT_HEADERS = ["traceparent", "tracestate", "baggage"];

/**
 * The headers the edge sets for the backend. A caller can send all five, so
 * echoing them is how the suite asserts the edge replaced or removed rather
 * than kept what arrived. The client address travels in `X-Forwarded-For` or
 * in `Forwarded`, depending on the sample, and the other one must not arrive;
 * the reader's region in `X-Forwarded-CountryRegion` arrives from a trusted
 * hop alone.
 */
const FORWARDED_HEADERS = [
  "forwarded",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-for",
  "x-forwarded-countryregion",
];

/**
 * The headers an inbound email provider authenticates and describes its post
 * with: the content type a multipart body is split by, SendGrid's basic auth
 * token, and Resend's Svix signature. Echoing them is how the suite asserts
 * the edge passed them through untouched.
 */
const WEBHOOK_HEADERS = [
  "authorization",
  "content-type",
  "svix-id",
  "svix-signature",
  "svix-timestamp",
];

/**
 * Port → backend name. Must match the addresses the proxy under test is
 * given, which are the ports every backend listens on. The api backend
 * answers /images too, so there is no port of its own for the images.
 */
const BACKENDS = new Map([
  [3000, "web-storefront"],
  [4000, "web-admin"],
  [4100, "web-platform"],
  [8000, "api"],
]);

const METHODS = new Set(["GET", "HEAD", "POST"]);

/**
 * A request naming a number of seconds in this header is answered as
 * `web-admin` answers an import from a ZIP: a newline at once and another every
 * `TRICKLE_INTERVAL_MS` for that long, with `X-Accel-Buffering: no`, before the
 * JSON. It is how the suite asserts the edge passes an answer on as it arrives
 * and waits for the end of a long one.
 */
const TRICKLE_HEADER = "x-routing-echo-trickle";

/**
 * As long as `web-admin` waits between two newlines, `JSON_KEEPALIVE_INTERVAL_MS`
 * in its `lib/json-keepalive-body.ts`, so that an edge which gives up on an
 * answer sooner than that fails here too.
 */
const TRICKLE_INTERVAL_MS = 15_000;

/**
 * The first value of a request header, or `""` when it did not arrive.
 *
 * Node.js joins repeated headers into one comma-separated value, which would
 * turn two `X-Forwarded-For` lines into what looks like a list the edge
 * appended to. Reading the first line is what a backend's own header lookup
 * does.
 */
const firstHeader = (req: IncomingMessage, name: string): string =>
  req.headersDistinct[name]?.[0] ?? "";

const respond = (
  backend: string,
  port: number,
  req: IncomingMessage,
  res: ServerResponse,
  bodyBytes: number
): void => {
  // Close after every response. A proxy pools upstream connections for
  // longer than Node.js keeps an idle one open, and a request sent on a
  // connection this side has just closed comes back from the edge as a 502
  // that no probe can tell from a routing failure.
  res.setHeader("Connection", "close");
  res.setHeader("Server", "publira-routing-echo");

  if (!METHODS.has(req.method ?? "")) {
    res.writeHead(501, { Allow: [...METHODS].join(", ") });
    res.end();

    return;
  }

  const payload = {
    backend,
    bytes: bodyBytes,
    host: firstHeader(req, "host"),
    method: req.method ?? "",
    path: req.url ?? "",
    port,
    ...Object.fromEntries(
      [...TRACE_CONTEXT_HEADERS, ...FORWARDED_HEADERS, ...WEBHOOK_HEADERS].map(
        (name) => [name, firstHeader(req, name)]
      )
    ),
  };

  const raw = Buffer.from(JSON.stringify(payload));
  const trickleSeconds = Number(firstHeader(req, TRICKLE_HEADER));

  if (Number.isSafeInteger(trickleSeconds) && trickleSeconds > 0) {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "X-Accel-Buffering": "no",
      "X-Backend": backend,
      "X-Backend-Port": String(port),
    });
    res.write("\n");

    const newlines = setInterval(() => res.write("\n"), TRICKLE_INTERVAL_MS);

    const end = setTimeout(() => {
      clearInterval(newlines);
      res.end(raw);
    }, trickleSeconds * 1000);

    res.on("close", () => {
      clearInterval(newlines);
      clearTimeout(end);
    });

    return;
  }

  res.writeHead(200, {
    "Content-Length": raw.byteLength,
    "Content-Type": "application/json",
    "X-Backend": backend,
    "X-Backend-Port": String(port),
  });
  res.end(req.method === "HEAD" ? undefined : raw);
};

for (const [port, backend] of BACKENDS) {
  const server = createServer((req, res) => {
    res.on("finish", () => {
      // Compose captures stdout; keep one line per request for triage.
      console.log(
        `${backend}:${port} ${req.method} ${req.url} HTTP/${req.httpVersion} ${res.statusCode}`
      );
    });
    // Count the body rather than keep it, and answer once it has all
    // arrived, so a probe learns how much of a large one the edge let through.
    let bodyBytes = 0;
    req.on("data", (chunk: Buffer) => {
      bodyBytes += chunk.byteLength;
    });
    req.on("end", () => {
      respond(backend, port, req, res, bodyBytes);
    });
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`listening ${backend} on :${port}`);
  });
}
