/**
 * The host `value` names, in lower case and without the scheme and the path it
 * may carry, keeping its port. Empty when `value` names no host.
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

  return host;
};
