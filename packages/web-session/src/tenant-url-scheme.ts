export const TENANT_URL_SCHEME_ENV = "PUBLIRA_TENANT_URL_SCHEME";

/**
 * The scheme readers' browsers reach a tenant on: `PUBLIRA_TENANT_URL_SCHEME`,
 * `https` when unset. Anything but `http` or `https` throws.
 *
 * It describes the address readers open, not how the edge reaches the app, so
 * a plain HTTP hop behind the TLS terminator leaves it `https`.
 */
export const tenantUrlScheme = (): "http" | "https" => {
  const scheme = process.env[TENANT_URL_SCHEME_ENV]?.trim().toLowerCase() ?? "";

  if (scheme === "") {
    return "https";
  }

  if (scheme === "http" || scheme === "https") {
    return scheme;
  }

  throw new Error(
    `${TENANT_URL_SCHEME_ENV} must be http or https, not ${JSON.stringify(scheme)}`
  );
};
