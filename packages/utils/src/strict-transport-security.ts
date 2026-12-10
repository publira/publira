import { getRequestScheme } from "./request-host";

/** A year, renewed by every response over HTTPS. */
export const STRICT_TRANSPORT_SECURITY = "max-age=31536000";

/**
 * Keeps the browser to HTTPS for the host a request was sent over HTTPS to.
 *
 * The edge terminates TLS and reaches the app over plain HTTP, so the scheme
 * the browser used is the one the edge names, read by {@link getRequestScheme}
 * from the same headers as the host. A request it names no HTTPS for is left
 * alone, so a stack served over plain HTTP never pins its hosts to HTTPS.
 */
export const applyStrictTransportSecurity = <T extends Response>(
  request: { headers: Pick<Headers, "get"> },
  response: T
): T => {
  if (getRequestScheme(request.headers) === "https") {
    response.headers.set(
      "Strict-Transport-Security",
      STRICT_TRANSPORT_SECURITY
    );
  }

  return response;
};
