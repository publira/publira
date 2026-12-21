import {
  forwardedParameters,
  isForwardedHeaderEnabled,
} from "./forwarded-header";

export { FORWARDED_HEADER_ENABLED_ENV } from "./forwarded-header";

type HeadersLike = Pick<Headers, "get">;

/**
 * The rightmost `host=` in `Forwarded` (RFC 7239), read across every element
 * the way `publira server` reads its `for=`.
 */
const forwardedHost = (headers: HeadersLike): string | undefined =>
  forwardedParameters(headers.get("forwarded") ?? "", "host").findLast(
    (host) => host.length > 0
  );

/** The rightmost of `X-Forwarded-Host`'s values, the one the nearest hop wrote. */
const forwardedHostHeader = (headers: HeadersLike): string | undefined =>
  headers
    .get("x-forwarded-host")
    ?.split(",")
    .map((entry) => entry.trim())
    .findLast((entry) => entry.length > 0);

/**
 * The host the request was sent to, as the browser named it.
 *
 * That is the `host=` of `Forwarded`, the standard header, unless
 * {@link FORWARDED_HEADER_ENABLED_ENV} is `false`; then `X-Forwarded-Host`;
 * then `Host`, for a request no edge described. `null` when the request names
 * no host at all.
 */
export const getRequestHost = (headers: HeadersLike): string | null =>
  (isForwardedHeaderEnabled() ? forwardedHost(headers) : undefined) ??
  forwardedHostHeader(headers) ??
  (headers.get("host")?.trim() || null);

/** The rightmost `proto=` in `Forwarded`, read as {@link forwardedHost} reads `host=`. */
const forwardedProto = (headers: HeadersLike): string | undefined =>
  forwardedParameters(headers.get("forwarded") ?? "", "proto").findLast(
    (proto) => proto.length > 0
  );

/** The rightmost of `X-Forwarded-Proto`'s values, the one the nearest hop wrote. */
const forwardedProtoHeader = (headers: HeadersLike): string | undefined =>
  headers
    .get("x-forwarded-proto")
    ?.split(",")
    .map((entry) => entry.trim())
    .findLast((entry) => entry.length > 0);

/**
 * The scheme the browser used, lower-cased, read from the headers
 * {@link getRequestHost} reads the host from and in the same order: the
 * `proto=` of `Forwarded` unless {@link FORWARDED_HEADER_ENABLED_ENV} is
 * `false`, then `X-Forwarded-Proto`. `null` for a request no edge described,
 * which reached the app as it was sent.
 */
export const getRequestScheme = (headers: HeadersLike): string | null =>
  (
    (isForwardedHeaderEnabled() ? forwardedProto(headers) : undefined) ??
    forwardedProtoHeader(headers)
  )?.toLowerCase() ?? null;

const normalizeRequestHost = (value: string): string => {
  let host = value.trim().toLowerCase();
  const scheme = host.indexOf("://");

  if (scheme !== -1) {
    host = host.slice(scheme + 3);
  }

  const slash = host.indexOf("/");

  if (slash !== -1) {
    host = host.slice(0, slash);
  }

  return host;
};

/**
 * The host without the trailing dot of a fully qualified name, keeping its
 * port, or `null` when it has no such dot or nothing is left without it.
 */
const undottedHost = (host: string): string | null => {
  const colon = host.lastIndexOf(":");
  // The colon of a bracketed IPv6 address is not a port's.
  const hasPort = colon !== -1 && !host.slice(colon).includes("]");
  const name = hasPort ? host.slice(0, colon) : host;
  const port = hasPort ? host.slice(colon) : "";

  if (!name.endsWith(".") || name.length === 1) {
    return null;
  }

  return name.slice(0, -1) + port;
};

/**
 * The stored tenant domains {@link getRequestHost} can match, in the order
 * the domain lookup tries them.
 *
 * A fully qualified name such as `shop.example.` names the same host as
 * `shop.example`, which is the form a tenant's host is stored in, so a host
 * with a trailing dot is followed by the same host without it. The host as
 * the request spelled it comes first: a row stored before hosts were
 * normalized can still hold the dotted form, and that row is the one the
 * request was sent to.
 */
export const getTenantDomainCandidates = (headers: HeadersLike): string[] => {
  const host = getRequestHost(headers);

  if (!host) {
    return [];
  }

  const normalized = normalizeRequestHost(host);

  if (normalized.length === 0) {
    return [];
  }

  const undotted = undottedHost(normalized);

  return undotted === null ? [normalized] : [normalized, undotted];
};
