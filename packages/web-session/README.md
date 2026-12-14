# `@publira/web-session`

The package that holds the browser session cookie for the Next.js apps. It seals the API access token into a JWE, opens it again, and builds the `Authorization` header the sealed token is there to produce.

All three consoles (`web-storefront`, `web-admin`, `web-platform`) use it, and each keeps its own cookie name and cache tag. What is shared is the envelope, not the cookie: the payload shape, the encryption, the expiry check, and the cookie attributes.

The session itself is issued by the Go API. Nothing here signs a token or decides who is signed in — it only carries what the API returned across requests.

## Subpaths

| Import | What it provides |
| --- | --- |
| `@publira/web-session` | Sealing, opening, and the cookie attributes for the session cookie, and the login device cookie beside it |
| `@publira/web-session/cookie-name` | `profileCookieName`, the local development profile suffix for **any** cookie name, and `hostCookieName` with the attributes beside it for a cookie no other host may write |

`./cookie-name` is separate because it has nothing to do with sessions and is imported from places that have no business pulling in `jose` — `@publira/i18n` names the locale cookies through it.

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
| `isSessionExpired(expiresAt, now?)` | Whether the stored expiry has passed. An unparseable value counts as expired |
| `proveSessionRejection(cookieValue, secret)` | The proof, an HMAC-SHA-256 of the session cookie value under a key of its own, that the API rejected the session that cookie carries. A page that cannot delete the cookie while it renders puts it on its redirect to the login page, where the proxy deletes the cookie |
| `verifySessionRejection(proof, cookieValue, secret)` | Whether `proof` is that HMAC of `cookieValue`. An empty cookie value or a malformed proof never matches |
| `resolveAuthSecret()` | Reads `PUBLIRA_AUTH_SECRET`, or the file `PUBLIRA_AUTH_SECRET_FILE` names, and rejects one shorter than 32 bytes |
| `sessionCookieOptions(expiresAt)` | The cookie attributes: `httpOnly`, `path: "/"`, `sameSite: "lax"`, `expires`, and `secure` in production, which a `hostCookieName` cookie needs |
| `LoginDevice` | The login device token a `Login` response carries, with its expiry as a `Temporal.Instant` |
| `toLoginDevice(device)` | Reads the `device` of a `Login` response, or `null` when it is absent, its token is empty, or its expiry is not an instant |
| `loginDeviceCookie(name, device)` | The cookie that keeps the token: the session cookie's attributes, expiring with the device. Each app names its own and leaves it in place on sign-out |
| `buildBearerHeaders(accessToken)` | The per-call options that put `Authorization: Bearer …` on a ConnectRPC call |
| `profileCookieName(baseName)` | `baseName` with the local development profile suffix appended |
| `secureCookies()` | Whether the app writes its cookies `Secure`: in a production build |
| `hostCookieName(baseName)` | `profileCookieName(baseName)` with `__Host-` in front whenever `secureCookies()`. A browser takes a `__Host-` cookie only from the host itself, never one a sibling host wrote for a shared parent domain. Every cookie that carries or guards a sign-in is named with it |
| `hostCookieAttributes()` | `path: "/"` and `secure`, which a browser requires before it takes a `__Host-` cookie |
| `legacyCookieName(name)` | The name a `hostCookieName` cookie had before it carried the prefix, which the release before reads |
| `readHostCookie(cookies, name)` | The cookie's value, read under `name` alone, never under its legacy name, which a sibling host can write |
| `hostCookieWrites(cookie)` | What to hand `cookies().set()`: the cookie under its prefixed name and under its legacy one |
| `hostCookieDeletions(name)` | What to hand `cookies().delete()`, once per name, with `Secure` and `Path=/`. Deleting by name alone sends no `Secure`, and a browser ignores it for a `__Host-` name |

An install runs two releases side by side while it replaces its processes one at a time or rolls one back, and a release that read or wrote only one of the names would leave the other as it was. So the prefix comes in over three releases: the first wrote and deleted both names and read the legacy one; this one reads the prefixed one and still writes and deletes both, so a copy of the release before keeps working beside it; the one after writes the prefixed one alone.

## Environment variables

| Variable | What it does |
| --- | --- |
| `PUBLIRA_AUTH_SECRET` | **Required**, with no fallback. The key the session cookie is sealed with. At least 32 bytes, and a shorter value is rejected rather than stretched. Every byte counts: each cookie's A256GCM key is derived from the whole value, so changing any part of it signs everyone out. The cookie carries the API access token, so whoever holds the key can both read and forge a session: issue one per environment, for example with `openssl rand -base64 32`. `PUBLIRA_AUTH_SECRET_FILE` names a file to read it from instead, by the rules of [`@publira/secret-env`](../secret-env/README.md) |
| `PUBLIRA_COOKIE_SUFFIX` | Optional, development only. Appended to every name that goes through `profileCookieName`, so two local profiles on two ports of `localhost` do not overwrite each other's cookies. Must match `-[a-z][a-z0-9-]{0,31}`. Deployments leave it unset |

## Usage

### Issuing the cookie

```ts
import {
  encryptSessionPayload,
  resolveAuthSecret,
  sessionCookieOptions,
} from "@publira/web-session";
import { hostCookieWrites } from "@publira/web-session/cookie-name";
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

for (const cookie of hostCookieWrites({
  ...sessionCookieOptions(result.expiresAt),
  name: PUBLIC_SESSION_COOKIE_NAME,
  value: sealed,
})) {
  cookieStore.set(cookie);
}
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

### Naming a cookie

```ts
import {
  hostCookieDeletions,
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

for (const cookie of hostCookieDeletions(PUBLIC_SESSION_COOKIE_NAME)) {
  cookieStore.delete(cookie);
}
```

Every cookie the apps set goes through one of the two, not only the session one: `hostCookieName` for a cookie that carries or guards a sign-in, written with `hostCookieAttributes()` (`sessionCookieOptions` includes them) through `hostCookieWrites`, and `profileCookieName` for the rest.

## Commands

```bash
pnpm run test --filter @publira/web-session
pnpm typecheck --filter @publira/web-session
pnpm build --filter @publira/web-session
```
