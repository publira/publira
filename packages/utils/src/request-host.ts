import {
  forwardedParameters,
  isForwardedHeaderEnabled,
} from "./forwarded-header";
import { normalizeHost } from "./normalize-host";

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

/**
 * {@link getRequestHost} in the form a tenant's host is stored in: in lower
 * case and without the trailing dot of a fully qualified name, since
 * `shop.example.` names the same host as `shop.example`, keeping its port.
 * `null` when the request names no host.
 */
export const getTenantHost = (headers: HeadersLike): string | null =>
  normalizeHost(getRequestHost(headers) ?? "") || null;
