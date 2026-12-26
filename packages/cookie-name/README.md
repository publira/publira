# `@publira/cookie-name`

Names the cookies of the Next.js apps, and says whether they are written `Secure`. It has no dependencies, so a package that only names a cookie, such as `@publira/i18n` with the locale cookies, does not pull in the session's.

What the session cookie holds is [`@publira/web-session`](../web-session/README.md)'s.

## What it provides

### `@publira/cookie-name`

| Export | What it does |
| --- | --- |
| `profileCookieName(baseName)` | `baseName` with the local development profile suffix appended |
| `secureCookies()` | Whether the app writes its cookies `Secure`: in a production build whose `tenantUrlScheme()` is `https`. A browser drops a `Secure` cookie that a plain HTTP address other than `localhost` sets, the session cookie with it |
| `hostCookieName(baseName)` | `profileCookieName(baseName)` with `__Host-` in front whenever `secureCookies()`. A browser takes a `__Host-` cookie only from the host itself, never one a sibling host wrote for a shared parent domain. Every cookie that carries or guards a sign-in is named with it |
| `hostCookieAttributes()` | `path: "/"` and `secure`, which a browser requires before it takes a `__Host-` cookie |
| `readHostCookie(cookies, name)` | The cookie's value, read under `name` alone, never under the name without the prefix, which a sibling host can write |
| `hostCookieDeletion(name)` | What to hand `cookies().delete()`: the name with `Secure` and `Path=/`. Deleting by name alone sends no `Secure`, and a browser ignores it for a `__Host-` name |

### `@publira/cookie-name/tenant-url-scheme`

The scheme the cookies follow, and `@publira/utils/tenant-origin` builds links on.

| Export | What it does |
| --- | --- |
| `tenantUrlScheme()` | `PUBLIRA_TENANT_URL_SCHEME`, `https` when unset. Anything but `http` or `https` throws |
| `TENANT_URL_SCHEME_ENV` | `PUBLIRA_TENANT_URL_SCHEME` |

## Environment variables

| Variable | What it does |
| --- | --- |
| `PUBLIRA_TENANT_URL_SCHEME` | Optional. The scheme readers' browsers reach the install on, `http` or `https`, and `https` when unset. A production build writes its cookies `Secure` and names its sign-in cookies `__Host-` only when it is `https`. Anything else is refused |
| `PUBLIRA_COOKIE_SUFFIX` | Optional, development only. Appended to every name that goes through `profileCookieName`, so two local profiles on two ports of `localhost` do not overwrite each other's cookies. Must match `-[a-z][a-z0-9-]{0,31}`. Deployments leave it unset |

## Usage

```ts
import {
  hostCookieDeletion,
  hostCookieName,
  profileCookieName,
  readHostCookie,
} from "@publira/cookie-name";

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
pnpm run test --filter @publira/cookie-name
pnpm typecheck --filter @publira/cookie-name
pnpm build --filter @publira/cookie-name
```
