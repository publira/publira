# utils

The package that provides the shared frontend utilities.

`next` and `zod` are peerDependencies, so the app's own copies are what run.

## Subpaths

| Import | What it provides |
| --- | --- |
| `@publira/utils` | The client-safe barrel: `cn`, the `Temporal` date and time helpers, `formatCount`, `formatPercent`, `formatBasisPoints`, `formatPrice`, `currencyFractionDigits`, and `currencyDisplayName` for an amount in the minor unit of a currency, `listSupportedCurrencies` for a list to choose a currency from, `formatDuration`, `MISSING_VALUE`, the dash a console shows where a record has no value, the IANA time zone list and its validation, `decodeBase64Url`, `encodePath(" for a path that carries an identifier, ")isSameOriginPath` for a return destination or a link that must stay on the site, and the tenant theme tokens and their contrast rules |
| `@publira/utils/cn` | `cn`, the Tailwind-aware className helper, on its own |
| `@publira/utils/format-date-time` | The tenant-time-zone-aware date and time helpers on their own |
| `@publira/utils/theme-css-variables` | The tenant theme colors as `--publira-color-*` custom properties, the `/theme.css` text that adds a dark palette under `prefers-color-scheme` and `data-theme`, and `DEFAULT_TENANT_THEME_COLORS` |
| `@publira/utils/theme-contrast` | The WCAG AA contrast check the theme settings form and its preview share |
| `@publira/utils/search-params` | The schema builders that validate `searchParams` (`string \| string[] \| undefined`) with zod |
| `@publira/utils/route-params` | The schema builders that validate a dynamic route segment (`params`) with zod |
| `@publira/utils/static-param-placeholder` | `STATIC_PARAM_PLACEHOLDER` and `createPlaceholderStaticParams`, free of `next/navigation` so a Route Handler can import them |
| `@publira/utils/next-static-params` | The same, plus `guardPlaceholder` for Server Components |
| `@publira/utils/form-data` | `toFormDataInput`, which turns `FormData` into an object zod can validate |
| `@publira/utils/secret-update` | What a form did with a stored secret (`SecretFormMode`, `secretFormModeSchema`), the API's `SecretUpdateMode` values, and `toSecretUpdateMode` between the two |
| `@publira/utils/provider-credential-form` | `toProviderCredentialUpdates`, which reads what the `ProviderCredential` of `@publira/ui-components` posted for each field a provider declares |
| `@publira/utils/bounded-body` | `readBoundedBody`, a request body read no further than a bound the Route Handler gives |
| `@publira/utils/password` | `PASSWORD_MIN_LENGTH` and `PASSWORD_MAX_BYTES`, the length the API holds a password being set to, and `isPasswordTooShort` / `isPasswordTooLong`, which count it the way the server does: code points for the minimum, UTF-8 bytes for the maximum |
| `@publira/utils/enum-table` | `findEnumValue`, the app value a generated proto enum stands for, looked up in the table the app converts that value to the enum with |
| `@publira/utils/field-errors` | `toFieldErrors` / `toSubmittedFieldErrors` / `toFormErrorMessage` / `validationErrorMessage(locale)`, which map a `safeParse` failure into a Server Action's ActionState shape |
| `@publira/utils/cached-read` | `cachedReadFailure` / `dropFailedCacheEntry`, which return a failed `"use cache"` read as a value and keep that failure out of the cache, and `CachedRead` / `settleCachedRead` for a session's read, which reports a session the API rejected as a value and answers every other failure |
| `@publira/utils/same-origin-request` | `isSameOriginRequest` and `assertSameOrigin`, the check that a form or a request came from the host it was sent to. Each app imports it through its `lib/csrf.ts`. Reads the environment and the request's headers, so it is outside the barrel |
| `@publira/utils/login-path` | `createLoginPaths`, an app's login URLs with a return path that never leaves the site, under the parameter name the app gives, and `RETURN_TO_HEADER_NAME`, the request header a console's `proxy.ts` records that path in |
| `@publira/utils/image-loader` | `imageServerLoader`, the custom loader that lets `next/image` use the server's image routes for conversion and resizing, `hdrImageUrl`, the URL a screen that shows HDR asks the same routes for an image at, and `aesImageUrl`, the URL a client that decrypts `aes-256-ctr-v1` asks them for an episode page at |
| `@publira/utils/resolved-locale` | The helper a cookie console's `proxy.ts` publishes its server-resolved display locale to the browser with |
| `@publira/utils/suspended-tenant` | The `503` page a `proxy.ts` answers a suspended tenant's every path with, and the language it is written in |
| `@publira/utils/health` | The `/livez` and `/readyz` handlers. Node-only, so it is deliberately outside the barrel |
| `@publira/utils/client-address` | `getClientAddress`, the address of the client a request came from, found as `publira server` finds it: the chain the `for=` of `Forwarded` names, or `X-Forwarded-For`'s when `PUBLIRA_FORWARDED_HEADER_ENABLED` is `false` or `Forwarded` names none, walked from the right past the proxies `PUBLIRA_TRUSTED_PROXIES` lists (loopback, private, and link-local when unset). Reads the environment and `node:net`, so it is outside the barrel |
| `@publira/utils/request-host` | `getRequestHost`, the host a request was sent to, and `getTenantHost`, the same host in the form a tenant's host is stored in, in lower case and without the trailing dot of a fully qualified name, keeping its port: the `host=` of `Forwarded` unless `PUBLIRA_FORWARDED_HEADER_ENABLED` is `false`, then `X-Forwarded-Host`, then `Host`. `getRequestScheme`, the scheme the browser used, from the `proto=` of `Forwarded` and `X-Forwarded-Proto` in the same way. Reads the environment, so it is outside the barrel |
| `@publira/utils/component-namespaces` | `findComponentNamespaces`, the modules under an app's `app/` and `components/` that export a compound component as a namespace, and `partsDeclaredAsExported`, the parts of one that are declared under their exported name. For the apps' tests: it reads the file system, so it is outside the barrel |
| `@publira/utils/content-security-policy` | Builds the web apps’ Content Security Policy from their inline scripts and additional script sources |
| `@publira/utils/strict-transport-security` | `applyStrictTransportSecurity`, which a `proxy.ts` hands each response to: it sets `Strict-Transport-Security` when `getRequestScheme` reads `https`. Reads the environment, so it is outside the barrel |
| `@publira/utils/revalidate` | `handleRevalidateRequest`, the `POST /api/v1/revalidate` Route Handler the Go servers send stale cache tags to: it checks the `X-Revalidate-Token` header against `PUBLIRA_REVALIDATE_TOKEN`, or the file `PUBLIRA_REVALIDATE_TOKEN_FILE` names, and calls `revalidateTag(tag, "max")` for each tag in a `{ "tags": [...] }` body. Reads the environment and `node:crypto`, so it is outside the barrel |
| `@publira/utils/revalidated-cache` | `createRevalidatedCache`, values a `proxy.ts` holds in its own process: each is read again once its cache tag is revalidated or its TTL runs out, concurrent requests for a key share one read, and the caller says what a failed read answers. It brings `lru-cache` along, so it is outside the barrel |
| `@publira/utils/tenant-origin` | `tenantOrigin`, the absolute origin of a tenant host: the scheme from `PUBLIRA_TENANT_URL_SCHEME`, and the host in the form `getTenantHost` answers, with no scheme or path, keeping any saved port |

## Usage

```ts
import { cn } from "@publira/utils";

const className = cn(
  "rounded-md px-3 py-2",
  isActive && "bg-primary text-primary-foreground"
);
```

### Date and time (the tenant's time zone)

`Temporal` has to exist at runtime. Node.js provides it; in the browser, each Next.js app loads `temporal-polyfill/global` from its `instrumentation-client.ts`.

```ts
import {
  formatDateTime,
  fromDateTimeLocalValue,
  MISSING_VALUE,
  toDateTimeLocalValue,
} from "@publira/utils";

// Display (timeZone is required: for a tenant, the value from getTenantDisplayTimeZone; with no tenant zone, DEFAULT_TIME_ZONE)
formatDateTime(iso, {
  fallback: MISSING_VALUE,
  locale,
  timeZone: tenantTimeZone,
});

// An absolute time ↔ a datetime-local wall clock (independent of the host's local TZ)
const local = toDateTimeLocalValue(iso, tenantTimeZone); // "YYYY-MM-DDTHH:mm"
const absolute = fromDateTimeLocalValue(local, tenantTimeZone); // "...Z"
```

```ts
import {
  endOfDayIsoString,
  parseInstant,
  startOfDayIsoString,
  toInstantIsoString,
} from "@publira/utils";

// Compare and sort on Instant (not by chaining getTime() and not by comparing strings)
const at = parseInstant(apiTimestamp); // Temporal.Instant | null
if (at && Temporal.Instant.compare(at, Temporal.Now.instant()) <= 0) {
  /* in the past */
}

// A server action's input (it accepts an absolute time or a datetime-local wall clock)
toInstantIsoString(formValue, tenantTimeZone); // "...Z", or "" when it cannot be interpreted

// The day boundaries of a date-only filter (never pinned to UTC)
startOfDayIsoString("2024-03-10", tenantTimeZone); // 00:00 in that TZ
endOfDayIsoString("2024-03-10", tenantTimeZone); // the end of the same day (inclusive)
```

```ts
import { formatRelativeTime } from "@publira/utils";

// How long ago: "3 days ago", "yesterday", "2 hours ago"
formatRelativeTime(iso, { locale, timeZone: tenantTimeZone });
```

`formatRelativeTime` answers differently depending on when it is called, so it belongs in the browser: a Server Component that renders one under Cache Components writes the phrase into the prerendered shell, where it stops matching the clock. `timeZone` is what decides where "yesterday" starts — from an hour up the phrase counts calendar days in that zone rather than elapsed hours, so two timestamps two hours apart are yesterday and today when midnight falls between them. `now` takes the moment to measure against, so a test states one instead of moving with the clock.

```ts
import { formatWeekdayName, WEEKDAY_NUMBERS } from "@publira/utils";

// A weekday number as Postgres EXTRACT(DOW) gives it: 0 is Sunday, 6 is Saturday
formatWeekdayName(1, { locale }); // "Monday"
formatWeekdayName(1, { locale, style: "short" }); // "Mon"

// The seven of them, Sunday first
WEEKDAY_NUMBERS.map((weekday) => formatWeekdayName(weekday, { locale }));
```

`formatWeekdayName` takes no time zone: there is no instant behind a weekday, so the number is resolved against a fixed reference Sunday and formatted in UTC on both sides. The name comes from `Intl` rather than from the message catalog, for the same reason the month names in `formatDate` do — every locale already carries it. A number outside 0 to 6 returns `fallback` (default: the number itself).

```ts
import { currentWeekday } from "@publira/utils";

// Which weekday it is right now where the tenant publishes
currentWeekday(tenantTimeZone); // 0 to 6, Sunday first
```

`currentWeekday` requires the zone because the answer is a calendar day rather than an instant: the tenant and its reader are on different days for part of every one, and a schedule belongs to the tenant. It also answers differently depending on when it is called, so a Server Component that renders one under Cache Components has to be request-time — a weekday resolved during a prerender is written into the shell and keeps pointing at the day that shell was built on. `now` takes the moment to read, so a test states one instead of moving with the clock.

```ts
import { formatDuration } from "@publira/utils";

formatDuration({ hours: 23 }, { locale }); // "23 hours"
formatDuration({ hours: 5, minutes: 12 }, { locale, style: "short" }); // "5 hr 12 min"
```

`formatDuration` words a span rather than an instant, so it takes no time zone.

### Picking and validating a time zone

These are for a screen that lets someone choose an IANA name and saves it, such as the tenant time zone settings.

```ts
import { isValidTimeZone, listSupportedTimeZones } from "@publira/utils";

// The options (the zone names the runtime's ICU carries, plus UTC; sorted by name and memoized)
const items = listSupportedTimeZones().map((zone) => ({
  label: zone,
  value: zone,
}));

// Used in a Server Action's zod schema for immediate feedback
const schema = z.object({
  timezone: z.string().trim().min(1).refine(isValidTimeZone),
});
```

## Validating untrusted input (zod)

For the policy, see "Untrusted input" in [`apps/AGENTS.md`](../../apps/AGENTS.md). What lives here are the shared schemas that let all three apps write that policy the same way. What each builder accepts and rejects is specified by `src/search-params.test.ts` and `src/route-params.test.ts`.

### `searchParams`

Passing `fallback` gives you a schema that cannot fail; leaving it out gives you a schema that raises a zod error on an invalid value. The former is for falling back to a filter screen's default view, the latter for a URL you want to `notFound()`.

```ts
import {
  searchParamDate,
  searchParamEnum,
  searchParamNumber,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

const filtersSchema = z.object({
  from: searchParamDate({ fallback: "" }),
  limit: searchParamNumber({ clamp: true, fallback: 20, max: 50, min: 1 }),
  q: searchParamString({ fallback: "", maxLength: 255 }),
  sort: searchParamEnum(["asc", "desc"], { fallback: "desc", locale }),
});

const filters = filtersSchema.parse(await searchParams);
```

`searchParamBoolean()` reads a checkbox. `searchParamDate` checks calendar validity through `Temporal`.

`searchParamCursorToken()` reads a list's cursor token (`token`, `members_token`, ...) and is the only schema for one: it takes no options, and anything the server could not have issued resolves to `""`, the first page.

A real example: [web-admin's audit log filters](../../apps/web-admin/app/%5Btenant_id%5D/%5Blocale%5D/%28protected%29/audit-logs/_lib/search-params.ts)

### Dynamic route segments (`params`)

There is no `fallback` here: a value that cannot be an identifier gets the same `notFound()` as a missing resource.

```ts
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import { notFound } from "next/navigation";
import { z } from "zod";

const paramsSchema = z.object({
  series_id: routeParamString(),
});

const parsed = parseRouteParams(paramsSchema, await params);
if (!parsed) {
  notFound();
}

await getSeries(parsed.series_id);
```

`routeParamStringArray()` is the catch-all (`[...slug]`) form. A page builds the schema for the whole `params` and passes only the output of `parseRouteParams` to `lib/`.

A real example: [web-storefront's series detail page](../../apps/web-storefront/app/%5Btenant_id%5D/%5Blocale%5D/%28site%29/series/%5Bseries_id%5D/page.tsx)

### `FormData` and Server Actions

`toFormDataInput` only declares and reads "text / repeated text / file / repeated file"; it neither trims nor caps lengths. What a form accepts lives in one place, the zod schema.

```ts
import {
  toFieldErrors,
  toSubmittedFieldErrors,
  validationErrorMessage,
} from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";

const fields = {
  creatorPublicIds: { kind: "values", name: "creator_public_ids" },
  eyeCatchImage: { kind: "file", name: "eye_catch_image" },
  title: "value",
} as const;

const parsed = seriesSchema.safeParse(toFormDataInput(formData, fields));

if (!parsed.success) {
  return {
    // Keyed by the names the form posts: `eye_catch_image`, not `eyeCatchImage`.
    fieldErrors: toSubmittedFieldErrors(toFieldErrors(parsed.error), fields),
    message: validationErrorMessage(locale),
    ok: false,
  };
}
```

A screen whose ActionState has no per-field slot collapses the errors into one message with `toFormErrorMessage(parsed.error, { locale })`.

## Wiring the `next/image` loader

`images.loaderFile` takes a path relative to the app root, so each app re-exports `imageServerLoader` from a file of its own and this package holds the implementation.

```ts
// apps/web-storefront/lib/image-loader.ts
"use client";

export { imageServerLoader as default } from "@publira/utils/image-loader";
```

```ts
// apps/web-storefront/next.config.ts
images: {
  loader: "custom",
  loaderFile: "./lib/image-loader.ts",
},
```

An `<Image>` that does not go through the server's image routes, such as a temporary `blob:` preview, keeps its `unoptimized`.

## Build

```bash
pnpm build --filter @publira/utils
```
