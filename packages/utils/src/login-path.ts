import {
  SESSION_REJECTION_PROOF_PARAM_NAME,
  SESSION_REVOKED_PARAM_NAME,
  SESSION_REVOKED_REASON,
} from "@publira/web-session/session-rejection";

import { isSameOriginPath } from "./same-origin-path";

const LOGIN_PATHNAME = "/login";

/**
 * Request header a console's `proxy.ts` writes the sanitized return path into.
 *
 * A layout, a page section, and a Server Action all need the same answer to
 * "where should login send them back to?", and none of them can read the URL
 * they are serving: `next/root-params` carries the tenant, not the path. The
 * proxy is the one place that sees it on every request, protected route and
 * Server Action POST alike, so it writes the path once and everything
 * downstream reads it instead of hard-coding a route it happens to sit on.
 *
 * That also keeps the query string, which a hard-coded constant loses — the
 * cursor token and the filters an operator was looking at survive the round
 * trip through login.
 */
export const RETURN_TO_HEADER_NAME = "x-publira-return-to";

export interface LoginPathOptions {
  /** The pathname login is served under here, `/login` unless it is given. */
  loginPathname?: string;
  /** The login page is told that the API rejected the session. */
  revoked?: boolean;
  /** `proveSessionRejection`'s proof, which the proxy deletes the cookie on. */
  sessionRejectionProof?: string;
}

export interface LoginPaths {
  /** The login path with a sanitized return path. */
  buildLoginPath: (
    returnTo: string | null | undefined,
    options?: LoginPathOptions
  ) => string;
  /** The login URL a proxy redirects `requestUrl` to. */
  buildLoginUrl: (requestUrl: URL, loginPathname?: string) => URL;
  /** The path a request should come back to once the visitor has signed in. */
  buildReturnToPath: (requestUrl: URL) => string;
  /** A return path that stays on this site and is not login itself, or `/`. */
  sanitizeRedirectPath: (path: string | null | undefined) => string;
}

/**
 * How one app sends a visitor to its login page and back.
 *
 * `returnToParamName` is the query parameter that carries the return path.
 * `toBarePathname` takes off a segment the app adds back when it redirects, so
 * that the return path is stored without it.
 */
export const createLoginPaths = ({
  returnToParamName,
  toBarePathname = (pathname) => pathname,
}: {
  returnToParamName: string;
  toBarePathname?: (pathname: string) => string;
}): LoginPaths => {
  const sanitizeRedirectPath = (path: string | null | undefined): string => {
    if (!path || !isSameOriginPath(path)) {
      return "/";
    }

    const suffixStart = path.search(/[?#]/u);
    const pathname = suffixStart === -1 ? path : path.slice(0, suffixStart);
    const suffix = suffixStart === -1 ? "" : path.slice(suffixStart);
    const bare = toBarePathname(pathname);

    if (bare.startsWith(LOGIN_PATHNAME)) {
      return "/";
    }

    const sanitized = `${bare}${suffix}`;

    // Taking a segment off can leave a shape the first check never saw, such
    // as `/\evil.example` out of `/en/\evil.example`, so the result is checked
    // again rather than trusted for having passed once.
    return isSameOriginPath(sanitized) ? sanitized : "/";
  };

  const buildReturnToPath = (requestUrl: URL): string =>
    sanitizeRedirectPath(`${requestUrl.pathname}${requestUrl.search}`);

  return {
    buildLoginPath: (
      returnTo,
      { loginPathname = LOGIN_PATHNAME, revoked, sessionRejectionProof } = {}
    ) => {
      const params = new URLSearchParams({
        [returnToParamName]: sanitizeRedirectPath(returnTo),
      });

      if (revoked) {
        params.set(SESSION_REVOKED_PARAM_NAME, SESSION_REVOKED_REASON);
      }

      if (revoked && sessionRejectionProof) {
        params.set(SESSION_REJECTION_PROOF_PARAM_NAME, sessionRejectionProof);
      }

      return `${loginPathname}?${params.toString()}`;
    },
    buildLoginUrl: (requestUrl, loginPathname = LOGIN_PATHNAME) => {
      const loginUrl = new URL(loginPathname, requestUrl);

      loginUrl.searchParams.set(
        returnToParamName,
        buildReturnToPath(requestUrl)
      );

      return loginUrl;
    },
    buildReturnToPath,
    sanitizeRedirectPath,
  };
};
