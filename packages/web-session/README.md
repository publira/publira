# `@publira/web-session`

The package that holds the browser session cookie for the Next.js apps. It seals the API access token into a JWE, opens it again, and builds the `Authorization` header the sealed token is there to produce.

All three consoles (`web-storefront`, `web-admin`, `web-platform`) use it, and each keeps its own cookie name and cache tag. What is shared is the envelope, not the cookie: the payload shape, the encryption, the expiry check, and the cookie attributes.

The session itself is issued by the Go API. Nothing here signs a token or decides who is signed in — it only carries what the API returned across requests.

## Subpaths

| Import | What it provides |
| --- | --- |
| `@publira/web-session` | Sealing, opening, and the cookie attributes for the session cookie, and the login device cookie beside it |
| `@publira/web-session/cookie-name` | `profileCookieName`, the local development profile suffix for **any** cookie name, `secureCookies`, and `hostCookieName` with the attributes beside it for a cookie no other host may write |
| `@publira/web-session/session-reauth` | `createSessionReauth`, the flow that sends a visitor without a session, or with one the API rejected, to sign in again, and `readSessionRejectionProof`. Imports `next/headers` and `next/navigation` |
| `@publira/web-session/session-rejection` | `isSessionRevokedRedirect`, which a `proxy.ts` asks before it deletes a rejected session's cookie, and the query parameters the login path carries for it |
| `@publira/web-session/split-cookie` | `writeSplitCookie`, `readSplitCookie`, and `deleteSplitCookie`, for a cookie whose value can outgrow the size a browser keeps of one |
| `@publira/web-session/tenant-url-scheme` | `tenantUrlScheme`, the scheme readers' browsers reach a tenant on, which the cookies follow and `@publira/utils/tenant-origin` builds links on |

`./cookie-name` and `./tenant-url-scheme` are separate because they have nothing to do with sessions and are imported from places that have no business pulling in `jose` — `@publira/i18n` names the locale cookies through the first.

## What it provides

| Export | What it does |
| --- | --- |
| `WebSessionPayload` | What the cookie carries: `accessToken` and `expiresAt`, plus the `tenantId` the session was issued on in a tenant's app |
| `SealPurpose` | What a sealed value is for, and in which app (`admin-session`, `storefront-sign-in-request`, …). Each purpose has a key of its own, derived from the secret with HKDF-SHA-256, so a value sealed for one cookie does not open as another, even in another app given the same secret |
| `SessionAudience` | Which app's session a cookie holds (`admin-session`, `platform-session`, `storefront-session`), with the tenant the request's host resolves to for `web-admin` and `web-storefront` |
| `encryptPayload(payload, secret, purpose)` | Seals any JSON payload into a compact JWE (`alg: "dir"`, `enc: "A256GCM"`) under that purpose's key |
| `decryptPayload(token, secret, purpose)` | Opens one, as `unknown` for the caller to validate, or `null` when the value is not one this deployment sealed for that purpose |
| `encryptSessionPayload(session, secret, audience)` | Seals `accessToken` and `expiresAt`, with the audience's tenant, under the audience's purpose |
| `decryptSessionPayload(token, secret, audience)` | Opens it, or `null` when the cookie is unreadable, is not JSON, lacks `accessToken` / `expiresAt`, was sealed for another app, or was issued on a tenant other than the audience's |
| `hasActiveSessionCookie(value, audience)` | Whether a cookie value holds a session sealed for `audience` that has not expired, for a `proxy.ts` that decides between a page and the login page |
| `isSessionExpired(expiresAt, now?)` | Whether the stored expiry has passed, at `now` as a `Temporal.Instant` or at the current time. A value that is not an RFC 3339 instant, such as a date-time without an offset, counts as expired |
| `proveSessionRejection(cookieValue, secret)` | The proof, an HMAC-SHA-256 of the session cookie value under a key of its own, that the API rejected the session that cookie carries. A page that cannot delete the cookie while it renders puts it on its redirect to the login page, where the proxy deletes the cookie |
| `verifySessionRejection(proof, cookieValue, secret)` | Whether `proof` is that HMAC of `cookieValue`. An empty cookie value or a malformed proof never matches |
| `resolveAuthSecret()` | Reads `PUBLIRA_AUTH_SECRET`, or the file `PUBLIRA_AUTH_SECRET_FILE` names, and rejects one shorter than 32 bytes |
| `sessionCookieOptions(expiresAt)` | The cookie attributes: `httpOnly`, `path: "/"`, `sameSite: "lax"`, `expires`, and `secure` whenever `secureCookies()`, which a `hostCookieName` cookie needs |
| `toCookieExpires(instant)` | The `Date` the cookie API takes as `expires`, from a `Temporal.Instant` |
| `LoginDevice` | The login device token a `Login` response carries, with its expiry as a `Temporal.Instant` |
| `toLoginDevice(device)` | Reads the `device` of a `Login` response, or `null` when it is absent, its token is empty, or its expiry is not an instant |
| `loginDeviceCookie(name, device)` | The cookie that keeps the token: the session cookie's attributes, expiring with the device. Each app names its own and leaves it in place on sign-out |
| `buildBearerHeaders(accessToken)` | The per-call options that put `Authorization: Bearer …` on a ConnectRPC call |
| `createSessionReauth(options)` | `redirectToLogin`, `redirectToLoginIfSessionRejected`, `requireSession`, and `withSessionReauth`, built on the app's own token read, login path, and test for a rejected session |
| `readSessionRejectionProof(cookieName)` | `proveSessionRejection` for the session cookie the request came with, or `undefined` without one |
| `isSessionRevokedRedirect(url, cookieValue)` | Whether a request for the login page proves the API rejected the session in `cookieValue`. The reason alone, which anyone can write into a link, does not count |
| `profileCookieName(baseName)` | `baseName` with the local development profile suffix appended |
| `secureCookies()` | Whether the app writes its cookies `Secure`: in a production build whose `tenantUrlScheme()` is `https`. A browser drops a `Secure` cookie that a plain HTTP address other than `localhost` sets, the session cookie with it |
| `tenantUrlScheme()` | `PUBLIRA_TENANT_URL_SCHEME`, `https` when unset. Anything but `http` or `https` throws |
| `hostCookieName(baseName)` | `profileCookieName(baseName)` with `__Host-` in front whenever `secureCookies()`. A browser takes a `__Host-` cookie only from the host itself, never one a sibling host wrote for a shared parent domain. Every cookie that carries or guards a sign-in is named with it |
| `hostCookieAttributes()` | `path: "/"` and `secure`, which a browser requires before it takes a `__Host-` cookie |
| `readHostCookie(cookies, name)` | The cookie's value, read under `name` alone, never under the name without the prefix, which a sibling host can write |
| `hostCookieDeletion(name)` | What to hand `cookies().delete()`: the name with `Secure` and `Path=/`. Deleting by name alone sends no `Secure`, and a browser ignores it for a `__Host-` name |
| `writeSplitCookie(cookies, cookie)` | `cookies().set()` for an ASCII value that can outgrow a cookie: what one does not hold continues in `<name>_2`. `false` when the value fits neither, which also deletes what was kept before |
| `readSplitCookie(cookies, name)` | The value `writeSplitCookie` kept, or an empty string |
| `deleteSplitCookie(cookies, deletion)` | Deletes both cookies, given what `cookies().delete()` takes for the first |

## Environment variables

| Variable | What it does |
| --- | --- |
| `PUBLIRA_AUTH_SECRET` | **Required**, with no fallback. The key the session cookie is sealed with. At least 32 bytes, and a shorter value is rejected rather than stretched. Every byte counts: each cookie's A256GCM key is derived from the whole value, so changing any part of it signs everyone out. The cookie carries the API access token, so whoever holds the key can both read and forge a session: issue one per environment, for example with `openssl rand -base64 32`. `PUBLIRA_AUTH_SECRET_FILE` names a file to read it from instead, by the rules of [`@publira/secret-env`](../secret-env/README.md) |
| `PUBLIRA_TENANT_URL_SCHEME` | Optional. The scheme readers' browsers reach the install on, `http` or `https`, and `https` when unset. A production build writes its cookies `Secure` and names its sign-in cookies `__Host-` only when it is `https`. Anything else is refused |
| `PUBLIRA_COOKIE_SUFFIX` | Optional, development only. Appended to every name that goes through `profileCookieName`, so two local profiles on two ports of `localhost` do not overwrite each other's cookies. Must match `-[a-z][a-z0-9-]{0,31}`. Deployments leave it unset |

## Usage

### Issuing the cookie

```ts
import {
  encryptSessionPayload,
  resolveAuthSecret,
  sessionCookieOptions,
} from "@publira/web-session";
import { cookies } from "next/headers";

const sealed = await encryptSessionPayload(
  {
    accessToken: result.accessToken,
    expiresAt: result.expiresAt.toISOString(),
  },
  resolveAuthSecret(),
  { purpose: "storefront-session", tenantId }
);

const cookieStore = await cookies();

cookieStore.set({
  ...sessionCookieOptions(result.expiresAt),
  name: PUBLIC_SESSION_COOKIE_NAME,
  value: sealed,
});
```

### Reading it back

```ts
import {
  decryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
} from "@publira/web-session";
import { readHostCookie } from "@publira/web-session/cookie-name";

const raw =
  readHostCookie(cookieStore, PUBLIC_SESSION_COOKIE_NAME)?.trim() ?? "";
if (!raw) {
  return "";
}

// `tenantId` is the tenant the request's host resolves to.
const payload = await decryptSessionPayload(raw, resolveAuthSecret(), {
  purpose: "storefront-session",
  tenantId,
});
if (!payload || isSessionExpired(payload.expiresAt)) {
  return "";
}

return payload.accessToken.trim();
```

An unreadable cookie, and one sealed for another app or issued on another tenant, is "no session" and answers `null`; an unusable key throws. Each app wraps this read in its own `"use cache: private"` function tagged with its session cache tag, so the Server Action that changes the cookie can invalidate it with `updateTag`.

### Calling the API with the token

```ts
import { buildBearerHeaders } from "@publira/web-session";

await apiClient.auth.getMe(
  { tenant: { tenantId } },
  buildBearerHeaders(accessToken)
);
```

### Signing in again

```ts
import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { createSessionReauth } from "@publira/web-session/session-reauth";

const { redirectToLogin, requireSession, withSessionReauth } =
  createSessionReauth({
    // Takes whatever the app passes last to each function below.
    buildRejectedLoginPath: () => buildRejectedSessionLoginPath(),
    isUnauthenticatedError: isUnauthenticatedRpcError,
    resolveAccessToken,
  });

const me = await withSessionReauth(() => getMe());
```

`withSessionReauth` looks for a token before it runs the call, so a page that also opens without a session makes its read outside it.

### What stays in the app

| What | Where |
| --- | --- |
| The cookie name, the cache tag, and the audience | `lib/auth-shared.ts` |
| The read of the access token from the cookie | `lib/session.ts` |
| Writing the cookie | `lib/session-cookie.ts` |
| The login path and the re-authentication flow built from the packages | `lib/auth-shared.ts` and `lib/auth-session.ts` |

### Naming a cookie

```ts
import {
  hostCookieDeletion,
  hostCookieName,
  profileCookieName,
  readHostCookie,
} from "@publira/web-session/cookie-name";

export const PUBLIC_SESSION_COOKIE_NAME = hostCookieName(
  "publira_web_storefront_auth"
);

export const DISMISSED_ANNOUNCEMENT_COOKIE = profileCookieName(
  "publira_web_storefront_dismissed_announcement"
);

const session = readHostCookie(cookieStore, PUBLIC_SESSION_COOKIE_NAME);

cookieStore.delete(hostCookieDeletion(PUBLIC_SESSION_COOKIE_NAME));
```

Every cookie the apps set goes through one of the two, not only the session one: `hostCookieName` for a cookie that carries or guards a sign-in, written with `hostCookieAttributes()` (`sessionCookieOptions` includes them) and deleted through `hostCookieDeletion`, and `profileCookieName` for the rest.

## Commands

```bash
pnpm run test --filter @publira/web-session
pnpm typecheck --filter @publira/web-session
pnpm build --filter @publira/web-session
```
