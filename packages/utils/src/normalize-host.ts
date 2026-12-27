/**
 * The host without the trailing dot of a fully qualified name, keeping its
 * port. A lone dot stays as it is, since nothing is left without it.
 */
const withoutTrailingDot = (host: string): string => {
  const colon = host.lastIndexOf(":");
  // The colon of a bracketed IPv6 address is not a port's.
  const hasPort = colon !== -1 && !host.slice(colon).includes("]");
  const name = hasPort ? host.slice(0, colon) : host;
  const port = hasPort ? host.slice(colon) : "";

  return name.endsWith(".") && name.length > 1
    ? name.slice(0, -1) + port
    : host;
};

/**
 * The host `value` names in the form a tenant's host is stored in: in lower
 * case and without the trailing dot of a fully qualified name, keeping its
 * port. The scheme and the path `value` may carry are dropped. Empty when
 * `value` names no host.
 *
 * `request-host` matches a request against the result and `tenant-origin`
 * builds a link on it, so the two agree on the host a stored domain names. A
 * domain saved before the server refused a scheme or a path can still hold
 * them.
 */
export const normalizeHost = (value: string): string => {
  let host = value.trim().toLowerCase();
  const scheme = host.indexOf("://");

  if (scheme !== -1) {
    host = host.slice(scheme + 3);
  }

  const slash = host.indexOf("/");

  if (slash !== -1) {
    host = host.slice(0, slash);
  }

  return withoutTrailingDot(host);
};
