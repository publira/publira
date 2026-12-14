# Apps Agent Guide

Shared conventions for Next.js apps under `apps/` (`web-admin`, `web-storefront`, `web-platform`). Prefer this file for monorepo frontend policy. Root [AGENTS.md](../AGENTS.md) remains the top-level source of truth. Per-app `AGENTS.md` files should keep only the Next.js-generated block (`BEGIN/END:nextjs-agent-rules`).

## React Effects / useEffectEvent

Norm and enforcement: repository root [AGENTS.md](../AGENTS.md) (React: Effects and useEffectEvent). Decision flow and OK/NG rules: the `coding-standards` skill.

## Shared components: compose slots, do not aggregate values in props

`@publira/layouts` and `@publira/ui-components` use the Compound Component Pattern. A shared component owns only its DOM structure; each independently resolved piece of copy, navigation, branding, or action is passed as a named child slot. Keep each async slot's `<Suspense>` boundary at the call site, where its fallback size is visible.

Props are limited to values that cannot be rendered as a node: HTML attributes such as `href`, `placeholder`, and `aria-label`, and a Server Action. Do not replace a slot with a bag prop (`navigation`, `currentUser`, `userMenuCopy`, `primaryAction`, `options: { label, locale }[]`) or a `T | Promise<T>` prop. A slot that renders a link receives the `href`; its label is the child node. Do not pass Tailwind classes through a layout data object, and do not add a pass-through `*ClassName` prop for a child element — that element is a slot the caller writes.

### Parts through one namespace

A component that follows the pattern, shared or per-app, is a tree of parts, and the caller reaches the parts through one namespace. Its module exports the root as `Root` and every other part under the part's own name without the component's prefix (`Trigger`, `Popup`, `Title`), and the caller imports the module whole:

```tsx
import * as Dialog from "@publira/ui-components/dialog";

<Dialog.Root>
  <Dialog.Trigger>…</Dialog.Trigger>
  <Dialog.Popup>
    <Dialog.Title>…</Dialog.Title>
  </Dialog.Popup>
</Dialog.Root>;
```

- **The props types, hooks, and helpers of the tree go in the same namespace**: `Field.LabelProps`, `ActionForm.useSettled`, `Toast.useManager`. A module that needs only the types, such as a Server Action, imports it as `import type * as ActionForm`.
- **One module, one tree.** `import * as` takes a whole module, so two trees never share one: `ConfirmDialog` lives in `confirm-dialog` beside `dialog`, and `MultiCombobox` in `multi-combobox` beside `combobox`.
- **A tree named after the one it renders inside is part of that one's namespace, under the longer part name**: `SiteLayout.MobileNavigation` and `SiteLayout.MobileNavigationLink`, `ConsoleSidebar.Navigation` and `ConsoleSidebar.NavigationItem`, the way Base UI writes `Menu.SubmenuRoot` and `Menu.SubmenuTrigger`. A second-level namespace (`SiteLayout.MobileNavigation.Link`) would put a part two lookups from its import and give the inner tree a `Root` of its own beside the outer one's. A tree with a name of its own is its own namespace wherever it is rendered: `ConsoleUserMenu` sits inside `ConsoleHeader.Actions` and is still `ConsoleUserMenu.Root`.
- **Each part keeps its full name where it is declared** (`export const DialogTrigger = …`) and is renamed only where the module exports it (`export { DialogTrigger as Trigger }`), so React DevTools, error overlays, and stack traces name the component instead of showing `Root` and `Trigger` for every tree.
- **A component that renders one element is a plain named export** — `Button`, `Input`, `Select`, the `Skeleton` family. A namespace holding only `Root` is ceremony.

## Untrusted input: validate with zod at the boundary

Treat every value that a caller can put into a request as untrusted, even when Next.js gives the surrounding object a TypeScript type. This includes:

- every field read from `searchParams` or `FormData`
- dynamic route segments, because an external caller can supply arbitrary values even when app links only generate known ones
- Route Handler request bodies

Define a zod schema for the whole input and call `parse` / `safeParse` as the value is taken across that boundary. From that point on, pass only the schema's validated output type (`z.output` / `z.infer`) to application and RPC code. Do not let the original `string | string[] | undefined`, `FormDataEntryValue | null`, or `unknown` value travel further into the app.

### NG (do not)

```tsx
// NG: coercion is not validation; this also turns a File into "[object File]"
const title = String(formData.get("title") ?? "").trim();

// NG: NaN, negative values, fractions, and unbounded values still get through
const offset = Number(params.offset ?? "0");

// NG: field-by-field checks duplicate schema logic and easily miss a field
const body = await request.json();
if (typeof body.name !== "string" || !body.name.trim()) {
  return Response.json({ message: "invalid name" }, { status: 400 });
}
```

### OK (preferred)

```tsx
import {
  toFieldErrors,
  validationErrorMessage,
} from "@publira/utils/field-errors";
import { z } from "zod";

// The wording follows the request's locale, so the schema is built per call.
const formSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    title: z
      .string()
      .trim()
      .min(1, t("admin.series.validation.title_required")),
  });
};

const locale = await getActionLocale(formData);
const parsed = (await formSchema(locale)).safeParse({
  title: formData.get("title"),
});
if (!parsed.success) {
  return {
    fieldErrors: toFieldErrors(parsed.error),
    message: validationErrorMessage(locale),
    ok: false,
  };
}

await save(parsed.data); // only validated values cross into application code
```

Good in-repo examples:

- `web-admin` audit-log filters define normalization and validation in one zod schema, then expose only the parsed `AuditLogFilters`: [`audit-logs/_lib/search-params.ts`](web-admin/app/%5Btenant_id%5D/%5Blocale%5D/%28protected%29/audit-logs/_lib/search-params.ts)
- `web-admin` theme settings use `safeParse`, map zod field errors into the Action state, and call the update function only with `parsed.data`: [`branding/_lib/actions.ts`](web-admin/app/%5Btenant_id%5D/%5Blocale%5D/%28protected%29/branding/_lib/actions.ts)
- Detail routes parse the whole `params` object with `@publira/utils/route-params` and `notFound()` on failure, then pass only the parsed ids into `lib/`: [`web-storefront` series detail](web-storefront/app/%5Btenant_id%5D/%5Blocale%5D/%28site%29/series/%5Bseries_id%5D/page.tsx)

Choose failure handling at the boundary:

- **Server Actions:** use `safeParse` for user-correctable input and return the existing form / Action state with a form message and field errors. Do not throw for an ordinary validation error.
- **`searchParams`:** normalize optional filter, sort, and pagination values to explicit safe defaults when the page still has a meaningful default view. Call `notFound()` when an invalid value makes the requested URL/resource meaningless instead of silently showing different content.
- **Dynamic segments and Route Handler bodies:** reject an invalid resource identifier with `notFound()` where existence must not be disclosed; return the handler's documented 4xx response for an invalid request body.

The normalization every boundary needs lives in `@publira/utils`, so a screen writes the rules that are actually its own and nothing else. Full API and examples: `packages/utils/README.md`.

| Boundary | Use |
| --- | --- |
| `searchParams` | `@publira/utils/search-params`: `searchParamString` / `searchParamStringArray` / `searchParamEnum` / `searchParamNumber` / `searchParamBoolean` / `searchParamDate`, and `searchParamCursorToken` for every list's cursor token |
| Dynamic segments | `@publira/utils/route-params`: `routeParamString` / `routeParamStringArray` / `parseRouteParams` — compose a schema for the whole `params` object, then `notFound()` when parse returns `null` |
| `FormData` | `@publira/utils/form-data`: `toFormDataInput(formData, fields)`, declaring each field as `value` / `values` / `file` / `files` |
| `safeParse` failure → Action state | `@publira/utils/field-errors`: `toFieldErrors`, `toFormErrorMessage`, `validationErrorMessage` / `VALIDATION_ERROR_MESSAGE` |

The `searchParams` factories encode the failure decision above in one place: passing `fallback` gives a schema that never fails and resolves to that explicit safe default, and omitting it gives a schema that reports an issue so the page can `notFound()`. The `routeParamString` / `routeParamStringArray` factories have no fallback: a failed parse is `notFound()`, the same outcome as a missing record. Do not re-add a local `z.preprocess` that only trims and length-checks — extend the shared schema instead, and keep genuinely screen-specific rules (which action values exist, which sort keys a table has) at the call site.

Frontend validation is for typed application flow and prompt user feedback. It does **not** replace validation and authorization in the Go server; every RPC input must still be validated at the server's own trust boundary.

## Next.js cache (Redis)

All apps wire shared Redis cache via `@publira/next-cache-handlers` in `next.config`:

- **`cacheHandler` (singular)**: ISR / Route Handler / `fetch` / `unstable_cache` / optimized images
- **`cacheHandlers` (plural)**: `"use cache"` / `"use cache: remote"`

Keep **both** enabled. The package comes from npm through the catalog and is maintained in [publira/next-cache-handlers](https://github.com/publira/next-cache-handlers); a change to the handlers themselves goes there. Details and env (`PNCH_REDIS_URL`, `PNCH_CACHE_APP`): [the package README](https://www.npmjs.com/package/@publira/next-cache-handlers).

## A cached read carries a tag, and every write clears it

Every `"use cache"`, `"use cache: private"`, and `"use cache: remote"` function in `lib/` calls `cacheTag`, and every Server Action that changes what such a read returns calls `updateTag` for it before it returns or redirects. Three rules make that hold:

- **A read carries a tag, exported beside it** (`platformTenantsCacheTag`, `genresCacheTag(tenantId)`), so the Action imports the name instead of retyping the string.
- **A detail read carries its list's tag as well**, and a per-record tag only where some write touches that record without changing the list. A write to the collection then reaches every detail through one tag.
- **An Action clears every tag whose read reports what it wrote**, not just the screen it was submitted from. Name the reads by what they return: a tenant rename changes the end-user rows that show the tenant's name, and a write the API records in the audit log changes the audit log. A create Action that ends in `redirect()` is no exception.

Do not reach for `revalidatePath` instead. Called from an Action it discards the client router cache wholesale, which is what currently refreshes a private read, but Next.js documents that as temporary behaviour that will narrow to the named path; and a path names a screen rather than the data, so a second screen reading the same records stays stale. A `"use cache: private"` entry lives in the router cache of the browser that filled it, which is why a reload always looks right: the stale copy is only served on a client navigation, and that is what an E2E test of a write has to follow.

No lint covers this. The unit tests of a `lib/` read assert the tag it carries, and the Action tests assert the tags each Action clears.

## A read is private only when its answer is about the caller

A `lib/` read is `"use cache: private"` only when its answer depends on who is asking: the operator's own account (`GetMe`, the MFA status, the notifications), an answer the API words by the caller's role, or one that embeds a per-user credential such as a media token. Next.js stores a private entry nowhere on the server, so such a read is replayed on every navigation of every operator.

A read whose answer is the tenant's or the platform's — the same for every operator of it — is `"use cache"`, keyed on what the data depends on (the tenant, the locale, the record) and called with the console's service credential (`withServiceHeaders()`, over `PUBLIRA_WEB_SERVICE_TOKEN` in web-admin and `PUBLIRA_PLATFORM_SERVICE_TOKEN` in web-platform), so one entry in the shared Redis cache serves all of them. A value the public API already answers, such as the tenant's name, time zone, and default locale, is read there instead, with no credential at all — but only where that RPC reports a failed read as a failure. One that answers a fallback to keep the storefront rendering, as `GetTenant` does for the site copy when the config row cannot be read, is no source for a form: the operator would save the fallback over the stored value.

A read the API gates on the caller's role stays private until that gate is the page's. The service credential is refused on such an RPC, and moving the read means the page checks the role itself before it renders the answer and the API admits the credential on that RPC.

A shared read says nothing about who is looking, so it cannot be what notices a rejected session, and its result carries no `requiresSignIn`. Its exported function checks the caller and then calls the cached body, the way `getPlaylists()` calls `verifyAuth()` and then `getPlaylistsForUser(userId)` in `vercel-labs/next-beats`, and it resolves what the body is keyed on itself rather than taking it from the caller: in `web-admin`, `listGenres()` awaits `verifyAdminPageSession()`, which resolves the tenant from the `[tenant_id]` segment and the locale from the `[locale]` segment and confirms the operator for that tenant, then calls `listGenresForTenant(tenantId, locale)`. A Server Action cannot read the tenant segment and is given the tenant by the client, so it awaits `verifyAdminSession(tenantId)` with that tenant before it calls a cached `*ForTenant` body directly — the service credential answers for any tenant, and without the check an Action would read another tenant's records through a field the client filled in.

`web-platform` has no tenant segment, and a page read resolves the locale from the `[locale]` root parameter: `listPlatformTenants()` awaits `verifyPlatformSession()`, resolves the locale with `getLocale()`, and calls `listPlatformTenantsForLocale(locale, query)`. A Server Action and a Route Handler cannot read that parameter, so they resolve the cookie with `getPlatformLocale()` — an Action passes it into the write, and the audit-log CSV export calls `getPlatformTenantForCookieLocale()`.

A shared entry is refreshed only when something clears its tag or its `cacheLife` runs out, and the default profile keeps it for a quarter of an hour. A read whose answer changes without a write through this app — `publiractl` writing a settings row or a tenant straight to Postgres, an end user signing up on the storefront, a tenant admin changing their members, an invitation expiring — and whose tag `publira server` does not revalidate declares `cacheLife("minutes")`, so the entry is refetched once it is a minute old. A value only this app's Actions change keeps the default and relies on its tag. In `web-platform` none does, so every read signed with `withServiceHeaders()` uses `SHARED_READ_CACHE_LIFE`.

No lint covers this.

## A private read takes the session as an argument

Only the session read (`getAccessTokenFromCookie`, with `cacheLife({ stale: Infinity })`) reads the session cookie inside a cache scope; every other private read takes the access token as an argument, resolved by its exported caller outside the scope.

No lint covers this.

## A call made for a signed-out person carries their address

The API holds a call to its per-client limits by the address in `Forwarded` / `X-Forwarded-For`, and a call that carries neither is, to the API, the app's own call for every reader at once rather than one client's. `createForwardedInterceptor` adds them only to a call that carries a session, so every RPC an app sends for one person without a session — a sign-in, a sign-up and the reads it makes past the cache, a link's token, a guest's contact message, a checkout a signed-out reader completes, a view beacon — passes `await buildClientAddressHeaders()` from the app's `lib/api-client.ts` as its call options. That holds inside `"use cache: private"` as well, which may read the request's headers. A `"use cache"` or `"use cache: remote"` read is the exception, because its entry answers every client alike and its scope cannot read the request.

No lint covers this. The unit test of each such call asserts the headers it was given.

## Tracing: register through `@publira/tracing`

Every app's `instrumentation.ts` `register()` calls `registerTracing("publira-<app>")`. Do not call `registerOTel` (or construct an OpenTelemetry SDK) in an app: the opt-in switch, the deployment tier attribute, and the parent-based sampler are one policy shared with the Go processes, and a second copy of it drifts.

Outbound RPC spans and `traceparent` come from `@publira/api-client`, so a call site needs no tracing code. Add a custom span only where a plain `@opentelemetry/api` tracer is genuinely warranted.

Details and env (`PUBLIRA_TRACING_ENABLED`, `OTEL_EXPORTER_OTLP_*`, `NEXT_OTEL_VERBOSE`): `packages/tracing/README.md`.

## RPC errors: classify by `Code`, never by message text

Connect errors are classified with `Code` only. `error.message.includes("not found")` breaks silently the day the server rewords its message, so it must not appear in app code.

Helpers and the shared copy live in `@publira/api-client/errors` and `@publira/api-client/error-messages`. Full API list and rationale: the Error classification section of `packages/api-client/README.md`.

The same rules apply to all three apps:

| Situation | Use |
| --- | --- |
| Record missing, or not visible to this caller | `isMissingResourceRpcError()` → treat as `notFound()`. Never distinguish the two — that leaks whether the record exists |
| Session-scoped read that may resolve to `null` | `isExpectedNullableRpcError()` |
| Tenant suspended | `isTenantSuspendedRpcError()`. Only the proxy's host lookup acts on it, with the page `@publira/utils/suspended-tenant` writes; never cache it, since resuming the tenant serves it again at once |
| Form submission the server rejected | `isRejectedRequestRpcError()` |
| Any `catch` that turns an error into a message | `rethrowUnclassifiedRpcError(error)` first, then `rpcErrorMessage(error, fallback, options?)` |

- Take the wording from `rpcErrorMessage`'s shared table and override only the categories a screen genuinely words differently. Do not build a per-file mapping table. `{ locale }` is required, so the shared categories always follow the UI locale; a `catch` that cannot name one has a locale to resolve before it has an error to report.
- When one `Code` covers multiple actionable cases, choose wording with `rpcErrorHasFieldViolation()` (`google.rpc.BadRequest`) or `rpcErrorHasReason()` (`google.rpc.ErrorInfo`) after `rpcErrorDisposition()` has selected the category. Never read the server message. Details are unavailable after a `"use cache"` serialization boundary, so complete detail-based wording inside that scope.
- **Never swallow an unclassifiable error** (`internal`, `unimplemented`, or a throw that is not an RPC error at all). A `catch` returning `null` / `false` / `[]` still calls `rethrowUnclassifiedRpcError(error)` first.
- The exceptions are logout (the cookie must clear either way), non-critical chrome such as footer links, and every `catch` inside a `"use cache"` scope — that one cannot rethrow, because the fill would fail the whole request (see **A `"use cache"` function must not throw** below). Each one records why in a comment.

## RPC responses: `Pick` the generated message, never restate it

A `lib/` mapper that turns an RPC response into an app-facing value declares its input as `Pick<GeneratedMessage, ...>`, naming exactly the fields that mapper reads. It must not restate the message shape as a hand-written structural type.

The generated messages come from `@publira/api-client`:

| What the mapper reads | Where the type comes from |
| --- | --- |
| A generated entity — shared `publira.types.v1` messages (`Series`, `Label`, `Creator`, `Episode`, `EpisodeImage`, `SeriesEyeCatchVariant`, `TenantImageVariant`, `TenantTheme`, `Page`, `User`) and the admin.v1 entities re-exported beside them (`AdminAccessTicket`, `AdminAnnouncement`, `AdminAuditLog`, `AdminNotification`, `AdminTenantUser`, `TenantEmailSettings`, `TenantPaymentSettings`) | `@publira/api-client/admin/types` (`web-admin`). Host-facing `publira.types.v1` messages also come from `@publira/api-client/public/types` (`web-storefront`). Import from the subpath that matches the API the app calls |
| A public service's own message — the `publira.v1` entities (`AnnouncementItem`, `MyFollow`, `MyPurchase`, `NotificationItem`, `PublishedCreator`) | `@publira/api-client/public/types` (`web-storefront`), beside the `publira.types.v1` messages |
| A platform service's own message — the `publira.platform.v1` entities (`Tenant`, `TenantMember`, `TenantAdminInvitation`, `EndUser`, `PlatformOperator`, `PlatformNotification`, `PlatformAuditLog`, `PlatformEmailSettings`, `PlatformSettings`, `DashboardRecentEvent`) | `@publira/api-client/platform/types` (`web-platform`) |

The reason is not brevity. A restated input type is looser than the response it describes — every field written optional — and nothing attaches it to the proto. Rename or remove a field and that type still compiles, so the mapper's `?? ""` / `?? 0` quietly stands in for a field that no longer exists. For the image variants that is invisible: the empty `label` / `url` fails the mapper's own emptiness check, every variant is dropped, and the screen renders its no-image placeholder with nothing pointing at the cause. Named against the message, the same rename fails at the mapper during `pnpm preflight` — `TS2344` on the `Pick` key list, or `TS2339` on the property the body reads.

Take the message from the `types` subpath by name. A subpath that does not exist yet is a missing re-export, not a reason to reach for `Awaited<ReturnType<PlatformApiClient["tenants"]["listTenants"]>>["tenants"][number]`: add the entity to `packages/api-client/src/<api>/types.ts` (plus the `exports` entry and the `tsdown` entry) and import it. Request and response wrappers stay on the per-service modules.

`Pick` rather than the message type itself, for two reasons. The generated messages carry `$typeName`, so a bare `Series` parameter makes every caller and every test fixture build a whole message. And the key list is the declaration of what this mapper actually depends on: a field the mapper stops reading leaves the list, and the dependency shrinks with it.

### NG (do not)

```ts
// NG: the message shape restated by hand — looser than the response, and
// unattached to the proto
const toEyeCatchImageVariants = (
  variants:
    | {
        variantType?: string;
        label?: string;
        url?: string;
        contentType?: string;
        width?: number;
        height?: number;
        fileSizeBytes?: bigint | number;
      }[]
    | undefined
): EyeCatchImageVariant[] | undefined => {
  /* ... */
};

// NG: the whole generated message — forces $typeName on every caller and
// fixture, and stops saying which fields this mapper reads
const toEyeCatchImageVariants = (
  variants: SeriesEyeCatchVariant[] | undefined
): EyeCatchImageVariant[] | undefined => {
  /* ... */
};

// NG: the message dug out of a client method's return type. It is the same
// type, reached through a function signature instead of the name the proto
// owns — and it hides that the `types` subpath is missing an entity
type RawTenant = Pick<
  Awaited<
    ReturnType<PlatformApiClient["tenants"]["listTenants"]>
  >["tenants"][number],
  "domain" | "name" | "publicId"
>;
```

### OK (preferred)

```ts
import type { SeriesEyeCatchVariant } from "@publira/api-client/public/types";

/**
 * The generated `SeriesEyeCatchVariant` fields {@link toEyeCatchImageVariants}
 * reads. Naming them against the message type is what makes a proto rename fail
 * here — a restated structural type keeps compiling, the empty string it
 * substitutes fails the check below, and the page then renders its no-image
 * placeholder with nothing pointing at the cause.
 */
type RawEyeCatchImageVariant = Pick<
  SeriesEyeCatchVariant,
  | "contentType"
  | "fileSizeBytes"
  | "height"
  | "label"
  | "url"
  | "variantType"
  | "width"
>;

const toEyeCatchImageVariants = (
  variants: RawEyeCatchImageVariant[] | undefined
): EyeCatchImageVariant[] | undefined => {
  /* ... */
};
```

Good in-repo examples: [`web-storefront` `catalog.ts`](web-storefront/lib/catalog.ts) (`RawEyeCatchImageVariant`, `RawEpisodeImage`), [`web-admin` `series.ts`](web-admin/lib/series.ts) (`RawSeries`), and [`web-platform` `tenants.ts`](web-platform/lib/tenants.ts) (`RawTenant`, `RawTenantAdminInvitation`).

### What stays in the mapper

The generated message is the mapper's **input** type only. The app-facing result type stays hand-written in the app, so screens are not coupled to the proto, and the conversion between the two stays in the mapper body:

- **An `int64` stays `bigint`.** protobuf-es generates every `int64` — a file size, a count, an amount, a revision — as `bigint`, and the app-facing field is `bigint` too: `fileSizeBytes: variant.fileSizeBytes ?? 0n`, never `Number(...)` or `String(...)`. See **`int64` values: `bigint` up to the boundary** below.
- **The `?? ""` / `?? 0` / `?? 0n` defaults.** They cover values that did not come through the deserializer — the partial mock responses the mappers' unit tests pass in. Deriving the input type does not make them redundant.
- **Adoption conditions** (dropping a variant with an empty `label` / `url`, zero-dimension checks) are the mapper's own rules and are unaffected.

A value that is not a generated message in the first place — an already-mapped app type, or JSON parsed out of a string field such as the platform notification `payload` — is outside this rule. Type it against whatever schema actually validates it.

### `int64` values: `bigint` up to the boundary

One shape for one value: an `int64` is a `bigint` from the mapper through the screen, and the arithmetic on it stays in `bigint` (`count + 1n`, `amount > 0n`). `Number(bigint)` silently rounds past 2^53-1, and a decimal string beside it gives the same value two shapes.

Inside a component or a hook, a `bigint` literal is a module-level constant instead (`const ZERO = 0n;` above the component, then `amount > ZERO`): React Compiler leaves a function that holds a `BigInt` literal uncompiled. `BigInt(0)` is no way around it, because `unicorn/prefer-bigint-literals` refuses it.

The formatting helpers take a `bigint` as it is, so a screen needs no conversion to show one: `formatPrice` (`@publira/utils`, exact for any amount), `Intl.NumberFormat#format`, `toLocaleString`, the apps' `formatCount`, the message values of `@publira/i18n`, and the `values` / `series` of `@publira/ui-components`' `Chart`. React Flight carries a `bigint` across Server Component → Client Component props, Server Action arguments and results, and `"use cache"`.

Convert only where the value leaves for something that cannot hold a `bigint`, and only there:

| Boundary | Conversion |
| --- | --- |
| JSON — `JSON.stringify`, `Response.json`, a JSON-LD document, `localStorage` | `JSON.stringify` throws a `TypeError` on a `bigint`, at runtime rather than in type checking: write the number or the decimal string the document expects at that line |
| A form field — a hidden `revision`, an amount sent back | `String(value)` in the `value` attribute; the action reads it back with a schema that validates the digits before `BigInt()`, so a malformed value is refused rather than throwing a `SyntaxError` |
| A ratio or a rate | `Number(a) / Number(b)` at the division: the result is a float anyway |
| CSV or other text | a template literal or `String(value)`, which is exact |

## `"use client"` in `@publira/ui-components` and `@publira/layouts`

Both packages emit one file per source module, so each keeps its own `"use client"`, and `requireClientDirectives` from `@publira/tsdown-config` fails the build when one does not. A module there carries the directive only when it uses a client feature itself — a hook, a context it creates, or a function it hands to a child — and a Server Component imports it straight from the package rather than through an app-side re-export.

## Failure display: `SectionError` and `SectionErrorBoundary`

A failure that only kills part of a page must not be hand-rolled into that page. Two shared pieces cover it, and which one a screen reaches for follows from what it is holding:

| What the screen has | Use |
| --- | --- |
| A classified `ok: false` result with a message | Render `SectionError` from `@publira/ui-components/section-error` with that message in `SectionError.Description` — this is the normal case, because a cached read reports failure as a value (see below) |
| An `ok: false` that leaves nothing to show around it — a detail route whose whole content is that one read | Render that app's `PageLoadError` |
| A throw it never sees — a bug, or an uncached read that failed | Wrap the section's `<Suspense>` in that app's `SectionErrorBoundary` (`components/section-error-boundary.tsx`) |
| A submission the server rejected | `FormMessage` next to the control — unchanged |
| A form whose own choices or initial values failed to load — a `<select>`'s options, a settings form's saved state | `FormMessage` next to that control. The form is still usable; the message says which input degraded, not that the section is gone |
| Nothing to show yet | `EmptyState` — unchanged |

The boundary goes **outside** the `<Suspense>`, not inside, so `retry()` puts that section's own skeleton back while the re-run is in flight:

```tsx
<SectionErrorBoundary
  title={
    <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
      <Message message="storefront.top.recommended_error" />
    </Suspense>
  }
>
  <Suspense fallback={<CardGridSkeleton />}>
    <RecommendedSeriesSection />
  </Suspense>
</SectionErrorBoundary>
```

Title the fallback after the section it replaces ("Could not show the recommended works"), so a reader can tell which part of the page is missing.

### NG (do not)

```tsx
// NG: page-local failure markup, duplicated per screen
<div className="rounded-lg border border-destructive/30 bg-destructive/10 p-6">
  <p>読み込みに失敗しました。</p>
  <Link href=".">再試行</Link>
</div>;

// NG: try/catch standing in for a boundary, with the behaviour split by env
try {
  series = await getCatalogTopRecommendedSeries(tenantId);
} catch (error) {
  if (process.env.NODE_ENV !== "production") {
    throw error;
  }
  return <SectionLoadError />;
}

// NG: `EmptyState` for a failure — it means "nothing yet", not "we could not load it"
<EmptyState.Root
  description={result.message}
  title="データの取得に失敗しました"
/>;
```

A list component that receives the failure as a prop (`listErrorMessage` and friends) renders `SectionError` itself, with the same title the pages use. The prop carries the message from `rpcErrorMessage`, so the component writes the title from its own catalog and renders the prop as the description:

```tsx
if (listErrorMessage) {
  return (
    <SectionError.Root>
      <SectionError.Heading>
        <SectionError.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.series.list_error" />
          </Suspense>
        </SectionError.Title>
        <SectionError.Description>{listErrorMessage}</SectionError.Description>
      </SectionError.Heading>
    </SectionError.Root>
  );
}
```

Two things follow from the list being gone rather than empty, and both are already true of every `*Manager`: the `EmptyState` is not rendered next to the error (a failed read still hands the component an empty array, and "No series have been registered yet." next to the error reads as "there is no data"), and the pager is hidden (its tokens are empty then, so "Previous / Next" chrome next to the error looks like the list exists).

Form components keep `FormMessage` for the row above: `creatorsErrorMessage`, `usersErrorMessage`, `loadErrorMessage` and friends stay where they are, next to the control they degrade.

`SectionErrorCatch`, the `catchError` boundary, comes from `@publira/ui-components/section-error-fallback` together with the two slots. Each app's `components/section-error-boundary.tsx` is the Server Component the pages import: it resolves the copy from its own catalog (see **UI locale**) and hands the finished `fallback` tree to `SectionErrorCatch.Root`.

## Live regions in a form: `<p role="status">`, never `<output>`

A live region rendered inside a form — `FormMessage` above all — must not be an `<output>`. `<output>` is a resettable element, and resetting a form replaces such an element's children with a single text node holding its default value. React resets a form on its own once the Action passed to it settles, so the elements React rendered inside the `<output>` are detached on the very first submission; every message written after that goes to nodes the document no longer holds. `className` sits on the element itself and keeps updating, which is what makes the symptom confusing: the border turns red while the body still reads "Saved."

Use `<p role="status">`. That is the role `<output>` carried implicitly, so `getByRole("status")` in unit tests and e2e keeps matching.

oxlint's `jsx-a11y/prefer-tag-over-role` asks for the opposite — `<output>` for any `role="status"` — and inside a form its advice is the bug. `packages/ui-components/src/form-message/form-message.tsx` turns that rule off through an `oxlint.config.ts` override, with the reason recorded there. Do not silence it with an inline `oxlint-disable`, and do not read the override as licence to bring `<output>` back.

## Filter forms: Reset is a link, never a submit button

A screen that keeps its filters in the query string renders a `method="GET"` form, and such a form replaces the query of the URL it submits to with its own serialized fields. A Reset written as `<Button formAction="?" type="submit">` therefore navigates straight back to the filters it was meant to drop: `?` strips the query that was there, and the browser appends the current fields again — the empty ones included, which is how the URL grows an `actor=` nobody typed.

Reset is a `LinkButton` pointing at the screen's own path (`/audit-logs`, `/access-tickets`, `/comments`). A link carries no form data, so the operator lands on the default view whatever the fields hold, and there is no `formAction` left for the mistake to return through.

No lint covers this: `formAction` is an ordinary React prop, and only the surrounding form's method makes it wrong. `e2e/tests/admin.reporting.spec.ts` asserts the behaviour on `/audit-logs`.

## A `"use cache"` function must not throw

Measured against the production build under Cache Components: **when a cache fill throws, Next.js fails the request that triggered it.** An awaiting `try` / `catch` does not save it, and neither does an outer cached function catching an inner one — both were measured returning a perfectly good element while the response was still a bare `500 Internal Server Error` document. The failure is only recoverable when a static shell has already been committed, and then only by a client error boundary (`SectionErrorBoundary`), which is why the catalog's `<Suspense>` sections survived an outage while its detail routes answered 500.

"Has a committed shell" is not something a `lib/` helper can assume: the same read is awaited by a section inside `<Suspense>` and by `generateMetadata`, which resolves before anything is flushed. So the rule is unconditional.

### Why a throw before the shell is fatal

The framework rule behind it, measured on the production standalone build by injecting a throw at each position:

| Where the throw happens | Direct hit |
| --- | --- |
| In the first synchronous pass — the top of a page body or of a suspended section, before any `await` | Bare `500 Internal Server Error`, 21-byte body |
| After any `await` — a failed RPC, a timer, `connection()` | `200`, static shell, the error streams into it and `error.tsx` / `SectionErrorBoundary` renders |

The static shell is flushed only once the render has yielded, so a throw in that first pass aborts the response before anything is committed. Next.js does not fall back to its own `__next_error__` recovery document there either — the error escapes the app render and the server answers plain text — which is why adding `app/global-error.tsx` changed nothing when it was measured, and why the reach notes in each `error.tsx` are worded around the flush rather than around direct hits versus client navigations.

This is a known Next.js behaviour, not something these apps configured. Two open issues report it, and they differ in what the reader ends up seeing rather than in how the error escapes:

| Issue | Trigger | What the response is |
| --- | --- | --- |
| [vercel/next.js#62046](https://github.com/vercel/next.js/issues/62046) | A route with `generateStaticParams` throwing while it is generated on demand | Neither `error.tsx` nor `global-error.tsx`; Next.js's built-in error page |
| [vercel/next.js#96567](https://github.com/vercel/next.js/issues/96567) | A `"use cache"` route throwing while it regenerates | Neither boundary; plain-text `Internal Server Error` |

The escape is the same in both: the error leaves the app render, and `base-server` falls back to `getFallbackErrorComponents()`. What that returns decides the ending — the pages-router `/_error` component when one exists, and otherwise the 21-byte plain-text body, because `NextNodeServer.getFallbackErrorComponents()` returns `null` outside dev. These apps are app-router-only in production, so they land on the plain-text row. Check both issues before re-investigating, and do not open a third.

The apps sit on the good side of that line by construction: every read crosses the network, so a failure that is left to throw lands after the flush, and the cached-read rule above keeps it from throwing at all. The bare 500 is what a bug that throws synchronously at the top of a component gets. That last row is a property of the tenant route structure, not something to work around per route — a minimal reproduction showed the same throw producing Next.js's `__next_error__` document only when the root layout sits above the top-level dynamic segment, which is not this app's shape. Do not add per-route escape hatches (a `connection()` call, a `try` / `catch` around a component body) to chase it.

## A component with one call site lives beside it

A component that only one route renders goes in that route's own `_components/`, reached with a relative import. `#components/` is for the ones more than one route uses — `<Message>`, `<LocaleLink>`, the notification bell.

Where a component sits is what says how far a change to it reaches. Putting a single-use component in `#components/` claims an audience it does not have, so the next reader has to search for the call sites before touching it; putting a shared one under a route hides it from the routes that should have reused it. Move a component up when its second call site appears, not in anticipation of one.

No lint covers this.

## A layout is named after the segment it governs

The default export of a `layout.tsx` takes the name of its own segment or route group — `RootLayout` for the root, `AuthLayout` under `(auth)`, `ProtectedLayout` under `(protected)`, `SettingsLayout` under `settings/` — because that name is the only thing that says which of an app's several layouts a reader is looking at.

Do not prefix it with something every route in the app already is. `web-storefront` and `web-admin` are tenant-scoped end to end, so a `Tenant` in front of a layout's name distinguishes it from nothing, and the two it leaves behind — a `(site)` layout and an `(auth)` layout both called `TenantLayout` — are indistinguishable in a stack trace, in a Next.js overlay, and in the editor's symbol list.

When the segment's name is already taken in that file — `(site)`'s layout wants to be `SiteLayout`, which is a `@publira/layouts` compound component it renders — move the chrome into a component of its own, in the segment's `_components/`, rather than inventing a longer name for the layout. The layout file is then the segment's providers and nothing else, which is the shape `web-admin`'s `(protected)/layout.tsx` already has.

No lint covers this.

## A dynamic segment is named `<resource>_id`

A dynamic route segment names the resource it identifies and nothing more: `[series_id]`, `[creator_id]`, `[reader_id]`, never `[creator_public_id]`. The name never reaches a URL — it lives only in the directory, the `PageProps` type argument, the `createPlaceholderStaticParams` arguments, and the key of the schema that parses `params` — and the value of a segment in a URL is a public id by definition, so `public` there lengthens the longest token in the tree without telling a reader anything.

The shortening stops at the segment. The `public_id` column and proto field and the `publicId` properties in `lib/` stay one word across DB, API, and client, which is what keeps a grep for the concept complete, and a `FormData` field or search parameter such as `creator_public_id` still names the identifier it submits.

No lint covers this: nothing can tell a route segment from any other identifier, so review enforces it.

## Never use `instant = false`

`export const instant = false` opts a segment out of Cache Components' static-shell validation. It is an escape hatch for codebases that cannot yet fix a blocking read, and it has no place in a product being built from scratch — **do not add it to any segment**, and do not treat an existing occurrence as licence to add another.

When the validation reports `blocking-prerender-dynamic`, the fix is the one it names: move the data access inside `<Suspense>` so the route keeps a non-empty static shell. A page whose whole body is one read becomes a `<Suspense>` with a skeleton around an async content component, which is also what lets a failed read render a fallback at all.

One consequence to know about, rather than to work around with the escape hatch: the HTTP status of a `notFound()` raised inside `<Suspense>` depends on when it runs. A lookup that depends on the path alone runs while the route is prerendered, and the response carries 404. One that awaits request data first — `searchParams`, `cookies()` — runs after the shell has been committed with a 200, so a missing record renders `not-found.tsx` without a 404. Where that status matters, the lookup has to come before the request data, not behind a blocking page body.

| Inside a `"use cache"` function | Do |
| --- | --- |
| The record is missing / not visible | Return the "nothing" value (`null`, `[]`) — that is an answer, and it is cacheable |
| The fetch failed | `return cachedReadFailure(rpcErrorMessage(error, fallback))` from `@publira/utils/cached-read` |
| The fetch failed and the caller has nothing to say about it (site chrome) | `dropFailedCacheEntry()`, then return the default (`null`) |
| The fetch failed and the caller tells failures apart | Classify here and return the verdict — a message, a flag, a string union — never the caught error or an object holding it |
| Anything at all | Never `throw`, and never `notFound()` — raise those in the caller, outside the cache scope |

`cachedReadFailure` marks the entry unstorable (`cacheLife({ expire: 0, revalidate: 0, stale: 0 })`), so the **failure is never cached**: a recovered API serves real content on the very next request instead of a fallback pinned for the cache's lifetime. Full API and rationale: `packages/utils/README.md`.

Classification stays inside the cache scope for a second reason. Next.js re-creates an error that crossed a `"use cache"` boundary from what React Flight carried over: its name and message in development, and nothing but a digest in production, where the outside `catch` receives React's generic `Error` with neither the `ConnectError` name nor Connect's `[code]` prefix — so `Code`, and with it `rpcErrorDisposition()` / `rpcErrorMessage()`, is gone by the time an outside `catch` runs. Build the message where the `ConnectError` is still intact.

Returning the caught error instead of throwing it loses even the digest. React Flight encodes an `Error` value as a bare placeholder, which production re-creates with React's generic message, no `Code`, and no digest, so classifying it outside answers `"unexpected"` for every failure. Rethrown from there, it reaches Next.js with nothing that names its origin, and Next.js digests the placeholder's own text: every such error, whatever failed, is logged as `An error occurred in the Server Components render` and shown on the error screen under one Error ID, `265885447` for as long as React words that message the same.

### NG (do not)

```ts
// NG: a throw inside a cache scope — the request 500s before any fallback runs
export const getSeriesDetail = async (tenantId: string, publicId: string) => {
  "use cache";
  try {
    return await apiClient.catalog.getSeriesDetail({
      publicId,
      tenant: { tenantId },
    });
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return null;
    }
    throw error; // ← fails the whole request, caller's catch never runs
  }
};

// NG: catching outside the cache scope. The fill already failed the request,
// and the error arrives digest-only, so it cannot be classified here either.
try {
  return await getSeriesDetail(tenantId, publicId);
} catch {
  return { message: "取得できませんでした。", ok: false };
}
```

## `proxy.ts` must not throw

The proxy answers before any page renders, so a proxy that rejects is a bare `500 Internal Server Error` on every path its matcher covers. `error.tsx`, `global-error.tsx`, and the login screen are all out of reach — the app has nothing at all to show. A backend read the proxy depends on must therefore still produce a routing decision when the API is unreachable.

| App | What the proxy reads | While the API is down |
| --- | --- | --- |
| `web-admin` / `web-storefront` | `resolveTenantId()` | An in-process LRU keeps serving the hosts it has already resolved; a host it cannot resolve gets `503` + `Retry-After` from the proxy's own `try` / `catch`. In `web-admin` the cached answer carries the tenant's stored default locale too, so a page request is still rewritten onto the console's language and `app/[tenant_id]/[locale]/error.tsx` renders the failure in it |
| `web-platform` | `resolveSetupState()` | Routing continues on the last state the platform API confirmed, so a protected path reaches the page and `app/[locale]/error.tsx` renders the failure. The saved default locale it also carries follows the same rule, so the request is still rewritten onto the console's language and that screen keeps it |

Two rules follow:

- **Answer the paths that must survive an outage above the read, or from a read that cannot fail.** `isHealthProbePath()` returns before any RPC is attempted, so a probe never reports the API's health as its own. `web-platform`'s `/setup` renders in a locale, so it waits for `resolveSetupState()`, which never throws and is the reason the setup form still opens while the API is down.
- **Never fall back to a value that changes what the operator is asked to do.** "Setup is not completed" during an outage re-opens the bootstrap form on a platform that was set up long ago. The fallback is the state the API last confirmed, and a fixed default only where it has never confirmed one.

No lint covers this. The `*.error-boundary` e2e specs measure it: each stops `publira server` and asserts the app answers `200` with its own error screen instead of a bare 500.

## UI locale

The UI renders in `ja` or `en`. No i18n library is added.

**Nothing turns a missing value into a locale.** `parseLocale` and `parseLocaleCookie` answer `undefined` for anything that is not one of `getLocales()`, and every API that renders copy — `loadMessages`, `sharedCatalog`, `sharedMessage`, `sharedRpcErrorMessage`, `formatDateTime`, `validationErrorMessage`, `toFormErrorMessage`, `rpcErrorMessage` — takes a required `Locale`. There is no repository-wide default to fall back on, and adding one back — under any name — is forbidden: a fixed `ja` shows Japanese to an English reader and hides the failure that produced it.

So a path that cannot resolve a locale **fails** — a type error at the call site, a thrown read, a `notFound()`, or a result that reports the failure instead of naming a language. What it must never do is pick one.

| Layer | Where it lives |
| --- | --- |
| Locale parsing, catalog loading, `{$name}` interpolation | `@publira/i18n` (`parseLocale` / `parseLocaleCookie` / `loadMessages` / `bindMessages`). It never reads request state |
| The `[locale]` root segment | `@publira/locale`. `getLocale()` reads `locale` from `next/root-params` and `notFound()`s an unsupported value. Each app re-exports it from `lib/locale.ts` |
| One string, where a node cannot go | The app's `getMessages()` in `lib/get-messages.ts`, from `@publira/locale`'s `createGetMessages`, or `getMessagesFor(locale)` in `lib/messages.ts` where the caller already holds a `Locale` |
| One string on the server | The app's `<Message>` in `components/message.tsx`, from `@publira/locale`'s `createMessage` |
| The catalog a Client Component reads | `@publira/locale`'s client catalog provider, bound in each app to one namespace: `AdminLocaleProvider`, `PlatformMessagesProvider`, `StorefrontMessagesProvider` |
| The messages themselves | The repo-root `locales/{locale}.json`, shared with Go and Flutter |
| Where the locale is resolved from | The `publira_locale` cookie in `web-platform` / `web-admin`, which each console's proxy rewrites onto the `[locale]` root segment; the URL's `locale` segment in `web-storefront` |
| What a missing cookie falls through to | The stored default: the platform's in `web-platform`, the tenant's in `web-admin`. The app resolves it. A read that fails is reported, not replaced |
| How the browser learns that default | The `publira_resolved_locale` cookie the proxy publishes — in `web-storefront` too, where an unprefixed URL is the tenant's default. `<html lang>` reads it in every app |
| The console locale cookie | `@publira/locale`. The switcher action writes it through `persistLocaleChoice`, and each `proxy.ts` turns that cookie, or the stored default the app resolved, into the segment through `consoleRequestLocale` and `consoleLocalePathname` |

`@publira/i18n` never reads request state. The three apps share one root-segment implementation in `@publira/locale`: `getLocale()` reads `locale` from `next/root-params` and `notFound()`s an unsupported value; `getMessages()` and `<Message>` bind one app's catalog; the client catalog provider carries that request's namespace as two unresolved reads, the catalog and the locale. What differs per app is an argument: the catalog namespace and its key types, and where a console's stored default comes from. `tenant_id` stays in the app. A session's `cookies()` stay in the app. The locale cookie is the exception the consoles share: the switcher action writes it through `@publira/locale`, and each proxy turns that cookie, or the stored default the app resolved, into the segment through the same helpers. A package typecheck cannot see the root-parameter exports Next.js generates per app. The package imports `locale` anyway: the compiler replaces `next/root-params` while it bundles the importing app, and the package declares the one export every root layout has.

- **A message is a MessageFormat 2 message.** Interpolation is `{$name}`, a literal brace is `\{` / `\}`, and a literal backslash is `\\` — the Unicode standard's syntax ([UTS #35 Part 9](https://www.unicode.org/reports/tr35/tr35-messageFormat.html)), parsed and formatted by the `messageformat` package rather than by anything hand-written here. Copy that depends on a count selects its variant in the message with `.input {$count :integer}` and `.match`, never by choosing between keys in code, and the count is passed as a number for `:integer` / `:number` to write out. Dates are formatted by `@publira/utils` with the resolved time zone and passed in already rendered. Full rules, including the functions the catalog allows: `locales/README.md`
- **`cookies()` inside `<Suspense>` only.** Under Cache Components a locale read above a boundary costs that route its static shell. Neither console calls `cookies()` while rendering a page: `proxy.ts` already resolved the locale onto the `[locale]` segment, and a Server Component, a layout, and `generateMetadata` read `getLocale()`. `getPlatformLocale()` stays for a Server Action and the `api/v1/audit-logs/csv` Route Handler, and `getAdminLocale(tenantId)` stays for a Server Action and a Route Handler. Neither has a root parameter. Calling either while rendering a page reads `cookies()` and makes that route request-time again
- **Never read the locale inside `"use cache"`.** Pass it in as an argument so it becomes part of the cache key
- **Waiting on a message means `Suspense` + `Skeleton`.** The catalog `import()` is what suspends the string, and a fallback holds no sentence
- **Never build an `import()` path with a template string.** Write one static path per locale (`loadMessages`'s importers)
- **Cookie apps resolve cookie → stored console default.** A supported cookie always wins, `ja` included; only an unset or unknown value falls through to the default. Both consoles' proxies resolve that default without a session — `web-admin` from the public `GetTenant`, `web-platform` from `CheckSetupStatus`, which reports the saved language beside the setup state — so a login screen is rewritten onto the same language the signed-in console is. Only a platform that has saved nothing yet negotiates from `Accept-Language`: a statement about the visitor, made where there is no stored answer to state instead. A read that cannot answer is a failure — `web-admin`'s proxy answers a page `503` and `getAdminLocale()` throws, `web-platform`'s proxy keeps the last language its API confirmed — never a fixed language stood in for it. Both consoles do that resolution once, in `proxy.ts`. The cookie-or-default choice and the pathname the rewrite uses are `consoleRequestLocale` and `consoleLocalePathname` in `@publira/locale`. `Accept-Language`, the tenant read, and the outage behavior stay in the app. A page reads the segment it was rewritten onto and does not resolve the cookie again; `getPlatformLocale()` and `getAdminLocale(tenantId)` repeat the same order only where there is no segment to read

- **Both consoles route the cookie onto a `[locale]` root segment.** `web-platform`'s pages live under `app/[locale]/`, and its `proxy.ts` rewrites every page request from `{path}` onto `/{locale}{path}`, resolving the locale in the order above: a supported cookie, then the saved default `resolveSetupState()` carries, and `Accept-Language` only while nothing is saved. `web-admin`'s pages live under `app/[tenant_id]/[locale]/`, and its `proxy.ts` rewrites them onto `/{tenantId}/{locale}{path}`: a supported cookie, then the tenant's stored default `resolveTenantRouting()` returns beside the tenant id, and a page neither names a language for is answered `503` there. The URL never names the locale. A path that already starts with one is rewritten like any other and matches no route, and every redirect names the public, unprefixed path. In both consoles every Server Component reads the answer with `getLocale()` from `@publira/locale`, re-exported from `lib/locale.ts` (`locale` from `next/root-params`, `notFound()` on an unsupported value), which reads no cookie, needs no `<Suspense>` of its own, and may be called inside `"use cache"`; `getMessages()`, `<Message>`, and the messages provider (`PlatformMessagesProvider`, `AdminLocaleProvider`) resolve from it, and none of them calls `getPlatformLocale()` or `getAdminLocale()`. A Route Handler cannot read a root parameter, so the Route Handlers stay outside the locale segment — at the root of `app/` in `web-platform`, under `app/[tenant_id]/` in `web-admin` — and the proxy rewrites them onto no locale; they and the Server Actions resolve the locale from the cookie with `getPlatformLocale()` and `getAdminLocale(tenantId)`. In a prerendered shell `usePathname()` reports the rewritten path, so `toConsolePathname` in `@publira/layouts` drops a leading tenant id and then a leading locale

### Localizing a screen

The shape a screen takes when its copy moves into the catalog. Worked example: `web-platform`'s auth and setup screens.

- **Give each string its own boundary, not each screen.** A `<Message>` component resolves one key, and the call site wraps it in the `<Suspense>` whose fallback stands in for that one string, so the card, the inputs, and the buttons around it stay in the static shell:

  ```tsx
  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
    <Message message="platform.auth.login.submit" />
  </Suspense>
  ```

  An async section that awaits the catalog and then renders a whole screen takes that structure down with it, and the reader waits on markup that never depended on a message. Write the `<Suspense>` out at the call site rather than hiding it inside the component: it is the standard React mechanism, it is what makes the fallback visible where the size is chosen, and a `fallbackClassName`-style prop forwarding classes into a child is one more name every Tailwind-aware tool has to be told about

- **Do not reach for `connection()` to make a section request-time.** A section that reads `searchParams`, `cookies()`, or a `"use cache: private"` function already defers on its own. Adding `connection()` on top only removes what Cache Components could still have prerendered
- **A section that branches picks the `<Message>`, not the key.** The setup gate and the confirmation screens still decide what to render before anything appears, and each branch writes its own `<Message message="…" />` with the key spelled out where it is rendered. A key that reaches `<Message>` as a variable, a prop, a lookup in a table of keys, or a `condition ? "a.b" : "a.c"` is invisible to anything that reads the source for the strings a screen uses — listing the copy, catching a key missing from `locales/*.json`, finding the keys nothing renders any more. Duplicating the element in both branches is the cost of that; duplicating the key is not an option. Never pass a loaded catalog into a component either: a `messages` prop makes the key an implicit attribute of whatever the caller happened to load, and a key built by interpolation (`platform.auth.confirm_password.${status}`) is not checked against the catalog at all. A provider that carries the request's catalog is not such a component: it carries the catalog rather than chosen strings, and each key is still spelled out at the `<ClientMessage>` or `t("…")` that renders it
- **A localized attribute suspends the control, not the screen.** `placeholder`, `aria-label`, and `title` cannot be nodes, so the one control that carries one resolves the catalog itself and sits behind a `<Suspense>` the size of that control. Never drop the copy to avoid this, and never let it pull the rest of the form in with it. A control inside a `Field` must not wait on anything the browser loads, though: Base UI registers the label and description ids from the `Field`'s own Effects, so a control whose boundary hydrates after them renders an `aria-labelledby` the server HTML does not have, and React reports a hydration mismatch. In a Client Component such an attribute comes from the catalog provider instead, with no boundary at all
- **A string that cannot be a node at all comes from the accessor.** `const t = await getMessages();` answers one bound to the request's locale, and `t("admin.auth.login.title")` is the string — for `generateMetadata`'s `title`, an HTML attribute, a zod schema's wording, and anything crossing into a Server Action. Code that is handed a `Locale` instead of resolving one — a `lib/` mapper called from inside `"use cache"`, a Server Action (`getActionMessages` in `web-admin`) — calls `getMessagesFor(locale)` for the same accessor. `getMessage` is `@publira/i18n`'s own primitive and is not called from an app
- **A Client Component never loads a catalog.** An `import()` of a catalog from the client fetches, after hydration, copy the server already rendered, and a static import ships every locale to the browser. A provider carries the catalog of the request's locale, and a Client Component below it reads its copy from there — `<ClientMessage>` and `useClientMessages()` over `AdminLocaleProvider` in `web-admin`, `PlatformMessagesProvider` in `web-platform`, and `StorefrontMessagesProvider` in `web-storefront` — one provider in `@publira/locale`, bound to that app's namespace — so the copy is present on the first client render. Each provider takes no props and hands down the unresolved read, so the layout that places it reads nothing itself: every route keeps its static shell, and a component that names a string waits, on the server, at the boundary its section already sits behind. All three place theirs in the root layout — `app/[locale]/layout.tsx` in `web-platform`, `app/[tenant_id]/[locale]/layout.tsx` in `web-admin` and `web-storefront` — so it is not remounted when a navigation crosses route groups. Each provider carries its own app's namespace alone — `admin`, `platform`, or `storefront` — because its value is written into the payload of every page below it, and copy a Client Component takes from another app's namespace is rendered on the server and passed down as a node instead. That read depends on nothing but the locale root parameter, so every route-level `error.tsx` below the root layout reads the provider like any other Client Component, and none of them loads a catalog in the browser
- **A copy prop takes a `ReactNode`, never a catalog key.** `title="admin.audit.section_error"` is a contract that the component must resolve the key itself, and it hides where the `<Suspense>` lands. Type the prop `ReactNode` and pass `<Suspense><Message /></Suspense>` from the caller
- **A copy prop is for copy that names the caller, and only where no slot can carry it.** `SectionErrorBoundary`'s `title` says which section is missing, so it differs per boundary and belongs to the page; and a boundary's `children` are the section it protects rather than its fallback, so the caller has no element inside the fallback to write that copy on. Everything else the fallback shows — what the reader can do about it, the retry button, the digest label — says the same thing at every boundary, so it is the frame rather than the section and the app's own component resolves it from the catalog instead of taking it as a prop. Judge that by what the copy is about, not by how many call sites happen to exist today. A shared package still takes everything from the caller: `@publira/ui-components` and `@publira/layouts` are used from both a URL-locale app and the cookie apps, so they cannot read a locale at all
- **A shared component holds no copy, not even as a default.** A component in `@publira/ui-components` or `@publira/layouts` cannot resolve a locale, so a default string there is a fixed language — one that reads as Japanese on an English console, and only where the caller forgot it, which is exactly where nobody looks. Every string the component renders therefore comes from the caller. The one exception is a string whose absence is itself a design: an omitted `placeholder` renders nothing, in every language. Autonyms — the language names in a switcher — come from `getLocaleLabel` rather than a catalog, because they are the same in every locale
- **Copy reaches a component through the element that renders it, never through a prop named after one.** This holds for every component that owns its DOM structure: those in `@publira/ui-components` and `@publira/layouts`, and an app's own under `components/` and `app/**/_components/` alike. Such a component follows the Compound Component Pattern: copy that comes from the caller lands in a named child slot the caller writes — visible text as that slot's `children`, an accessible name as a standard `aria-label` on it. An app's component still resolves its frame copy itself, as above. A prop whose only job is to carry a string into an element the call site cannot address (`removeLabel`, `retryLabel`, `digestLabel`, `submitLabel`, `actionText`, `triggerLabel`) says nothing about where it lands, so the caller guesses from the name or reads the component's source; `<MultiCombobox.ChipRemove aria-label={…} />` and `<ConfirmDialog.Cancel>{…}</ConfirmDialog.Cancel>` say it outright. A bag of strings (`copy: { ariaLabel, pending, submit }`) is several such props behind one name. What stays a prop is a value that cannot be a node at all, and it sits on the element that carries it: `href`, `placeholder`, `alt`, a Server Action, and an `aria-label` on the component's own root — spelled `aria-label` and passed through, never renamed `ariaLabel`. When a slot needs something only the framework knows — the digest and the retry callback of a caught error — the component hands that to its own slots through a context (`SectionErrorCatch.Digest`, `SectionErrorCatch.Retry`) rather than taking the copy instead
- **Wording that changes while a Server Action is in flight is two children of the submit control, not two strings.** Write `<ActionForm.Idle>` and `<ActionForm.Pending>` from `@publira/ui-components/action-form` inside the control, each around the copy it shows. Both read the pending state of the form they sit in through `useFormStatus()`, so neither the component nor its caller picks a string on `isPending`
- **Do not wrap that in a helper.** A function whose whole body is one `<Suspense><Message /></Suspense>`, or a factory returning a bag of them to spread onto a component, buys a little less repetition and costs the reader a jump to its definition to learn what the call site does. Write the JSX where it is used. Repetition that is the frame rather than the call site's own copy is answered by the component owning it, never by a helper the call sites spread
- **A route-level `error.tsx` reads the provider and writes `<ClientMessage>` with no `<Suspense>` around it.** The root layout already started that read, and the read depends on nothing but the locale root parameter, so the catalog is in the response. A boundary that loaded a catalog of its own would suspend with nothing above it to catch the suspend: a boundary directly under the root layout has no fallback to flush, and the streamed response is cut off mid-body — the browser shows its own network-error page instead of the error screen, after the 200 is already committed. `e2e/tests/admin.error-boundary.spec.ts` asserts the error screen still renders in the console's language while `publira server` is stopped
- **A string that has to be an attribute has no boundary.** `placeholder`, `aria-label`, and `title` cannot stream, so they come from a section that already blocks, resolved as a string
- **Keys live under the app's namespace.** Split by reader (`platform.*` / `admin.*` / `storefront.*`), then by screen. Lift a string into an area-wide section (`platform.auth.fields`) only once more than one screen uses it. The top-level list is in `locales/README.md`
- **A zod schema carrying user-facing messages is a function of the catalog, not a module constant.** Its wording depends on the request's locale, which only a Server Action or a suspended section can resolve. Pass the same locale to `toFormErrorMessage(parsed.error, { locale })` and `rpcErrorMessage(error, fallback, { locale, overrides })`
- **Never write a sentence into a `Suspense` fallback.** A fallback is part of the static shell and cannot follow the locale; use a `Skeleton` sized to the string it stands in for
- **`metadata` becomes `generateMetadata`.** `<title>` is screen copy too. It streams separately on a route whose body already reads request data (`node_modules/next/dist/docs/`, generate-metadata / With Cache Components)

### `<html lang>`

**A root layout reads nothing, in any of the three apps.** An `<html>` attribute has no child `<Suspense>` boundary a read could move into, so awaiting there settles the whole tree before anything below it can flush — and a `cookies()` read costs every route below it its static shell on top of that. The attribute is therefore written by a script rather than rendered, everywhere. Four pieces solve it.

1. Every root layout stays synchronous and renders **no** `lang` at all, with `suppressHydrationWarning`. A document that reaches the browser before a locale has been resolved names no language rather than guessing: a wrong `lang` tells a screen reader to pronounce the page in a language it is not written in, which is worse for that reader than an absent one
2. `<head>` carries an inline script, a constant of `@publira/i18n`. `LOCALE_LANG_SCRIPT` in the cookie consoles applies the first supported locale it finds in the order the server resolves them: `publira_locale`, the reader's own choice, then `publira_resolved_locale`. `PATH_LOCALE_LANG_SCRIPT` in `web-storefront` reads the URL's own locale segment first and `publira_resolved_locale` only for the unprefixed path that serves the tenant's default. Anything else leaves what the server rendered alone
3. The proxy publishes `publira_resolved_locale` — the stored default it read to route the request anyway. All three do this through `@publira/utils/resolved-locale`: `web-platform` from its `CheckSetupStatus` read, `web-admin` and `web-storefront` from the Host-to-tenant resolution that carries the tenant's saved language. The cookie is a copy of a server-resolved value, never a choice, so a chosen cookie always wins and no server path reads it back. Every app's error boundaries read the provider, which follows the segment the proxy already chose
4. The script runs once per document, so every app writes `document.documentElement.lang` itself for whatever changes the language without loading one. A cookie console's switcher does it **after its Action resolves** — writing it in the click handler would leave the document claiming a language that neither the cookie nor the copy on screen agrees with whenever the Action fails. In `web-storefront` the switcher is a `next/link`, so the choice is a client-side navigation: React re-renders the attribute-less root element and takes the attribute away with it, and a click handler would be overwritten by the very render that follows it. `<DocumentLocale>` sits under `<LocaleProvider>` in the `(site)` and `(auth)` layouts and synchronizes the attribute from an Effect, which runs after that commit. The consoles have the same problem for the one change that swaps their root parameter: switching the language mounts the root layout afresh, which clears the attribute the switcher had just written, so `<DocumentLocale>` in `app/[locale]/layout.tsx` (`web-platform`) and `app/[tenant_id]/[locale]/layout.tsx` (`web-admin`) applies the script's own rule to the cookies again from an Effect when the layout mounts

That fourth piece is why the chosen cookie is not `httpOnly`, and neither is the resolved one — the scripts read both from `document.cookie`. `instant = false` is not an option here (see **Never use `instant = false`**).

`global-not-found.tsx` is outside all of this in **all three apps**. It is a static page that never passes through a layout, and an unmatched URL carries neither a cookie the app has read nor a tenant whose saved default could word it, so its body cannot follow a locale either. So the locale is a decision the file states rather than resolves: each app names it once as a `NOT_FOUND_LOCALE` constant that both `lang` and the `sharedMessage` lookups read. Its copy comes from the shared catalog, which carries every locale, so the constant chooses a language rather than reporting one — it is `en`, the repository's default for a page with no reader-specific answer to give. Change it in one place or not at all: an attribute that disagrees with the lookups misreports the text below it.

### Switching

The switcher writes the cookie from a Server Action. Never write `document.cookie` from the client. Both consoles' actions check the request's origin, then call `persistLocaleChoice` in `@publira/locale`. The field name, the zod check against `getLocales()`, and the cookie options (`Path=/`, `SameSite=Lax`, `LOCALE_COOKIE_MAX_AGE`, not `httpOnly`) are that helper. An unknown value is dropped rather than stored.

Worked examples:

- `web-platform`: `lib/locale-action.ts` and the Display language switcher in the console header (`components/locale-switcher.tsx`). The screen the Action re-renders in its own round trip was routed onto the `[locale]` segment the old cookie named, so `components/locale-switcher-root.tsx` refreshes the route once the Action settles: the refresh goes back through the proxy on the new cookie, and since only the root parameter's value changes, the router swaps the screen in place rather than reloading the document
- `web-admin`: `lib/locale-action.ts` and the Display language switcher in the console header (`components/locale-switcher.tsx`), with `components/locale-switcher-root.tsx` refreshing the route once the Action settles for the same reason

### A URL-locale app (`web-storefront`)

The public site keeps the locale in the path, not in a cookie. A reader shares a URL and gets the language it names, and every cache key downstream — CDN, `"use cache"`, the prerendered shell — already separates the two languages. There is no `publira_locale` here and no switcher Action: the switcher is a link. What `web-storefront` does share with the consoles is `<html lang>`, written by `PATH_LOCALE_LANG_SCRIPT` because its root layout reads nothing either.

The route tree is `app/[tenant_id]/[locale]/...`, and `proxy.ts` rewrites a public `/{locale}{path}` onto it after resolving the tenant from the Host. These rules follow from that shape:

- **A path with no locale is served as the tenant's default, and only a prefix the unprefixed path stands for redirects.** `GetTenantByDomain` returns `default_locale` and `supported_locales` alongside the tenant id precisely so the proxy can name those languages in the round trip it already makes: an unprefixed path is rewritten onto the default, and a URL that spells the default out, or names a locale the tenant does not offer, is sent back to the unprefixed canonical with a 307 — temporary, so a browser caches neither a change to those settings nor a decision `Accept-Language` negotiation would later have to override. A bookmark or a search result in a language the tenant switched off therefore still opens the page. Nothing on this path names a language of its own: a stored code this build serves no catalog for, and a tenant read that fails outright, both end the request (503) rather than answering in a language the tenant never chose
- **`/theme.css` and the Route Handlers stay outside the locale tree.** They answer machines, and a Route Handler cannot read `next/root-params` anyway, so a locale segment there would be a value nothing could use. The exemption lives in `lib/locale-path.ts`
- **The locale is stripped before a path is classified.** `buildTenantRewritePathname` decides "published page or app route" on the locale-less remainder, so a tenant page whose slug happens to be `ja` still resolves under another locale's prefix
- **A published page takes the place of an app route at the same path.** The proxy rewrites a path to `/page/[...slug]` only when the tenant has a published page with that slug (`lib/published-page-slugs.ts`), so a new route under `app/[tenant_id]/[locale]` is served without being registered anywhere. The screens a reader cannot use the site without — signing in and up, a path a mail links to, the account settings — are kept out of a slug's reach by `server/internal/pageslug`, which the admin API refuses a slug by and the public API filters the published slugs by; a new route of that kind is added there
- **A Server Component that needs the tenant's default reads `getTenantDefaultLocale()`.** The setting rides on `getTenantSiteInfo`, next to the display time zone and under the same `tenant:<id>:site` tag, so the admin console's save reaches the site. The proxy is the one caller that cannot use it — it runs before any route renders, where a `"use cache"` read is unavailable — which is why the same value also comes back from `GetTenantByDomain`. The locales the tenant offers ride the same way: `getTenantSupportedLocales()` for a Server Component, and `supported_locales` from `GetTenantByDomain` for the proxy, which redirects a prefix outside them to the unprefixed URL. `generateStaticParams` calls `generateLocaleStaticParams` from `@publira/locale` and still emits every registry locale, since one shell serves every tenant and the narrowing happens per request in the proxy
- **A link reads the default through `getTenantLinkDefaultLocale()`, which answers `null` instead of throwing.** `getTenantDefaultLocale()` throws on an unavailable read because its caller is choosing a language; a link only decides whether to carry a prefix, and `withLocalePrefix` answers `null` by keeping the reader's own, which the proxy redirects to the bare path if it names the default. The site chrome builds every link from this read — directly, through `tenantDefaultLocale()` and the `<TenantLocalesProvider>` it feeds, or through `localePath()` — because it renders on every page under `(site)`, and a throw there replaces the whole site with the locale segment's error screen whenever the API is down and the tenant read is not cached
- **The root layout is the document shell and nothing else.** It is synchronous and reads nothing, so both locales enter the tree one level down, at the `(site)` and `(auth)` layouts. That is also what puts the tenant read behind `app/[tenant_id]/[locale]/error.tsx`: a stored default that cannot be read brings up that boundary instead of a bare 500 no boundary catches. The boundary stands in for those layouts and has no locale context, but its copy comes from `StorefrontMessagesProvider`, which the root layout places because that read needs no tenant
- **The `(site)` and `(auth)` layouts await nothing, and their locale providers take no props.** `<LocaleProvider>` and `<TenantLocalesProvider>` each start their own read and hand it down unresolved, so a layout this close to the root is written as `<Provider>{children}</Provider>` and never settles its tree first. For the tenant's stored default that is what keeps the static shell: `[tenant_id]` is a placeholder in `generateStaticParams`, so one prerendered shell is shared by every tenant, and awaiting the read settles that layout's whole tree — pages included — before anything flushes, which Cache Components reports as `blocking-prerender-runtime` on every route below. The provider therefore renders in the static shell with `children` beside it, and `useTenantDefaultLocale()` **suspends** the one component that names a prefix. Never wrap a whole layout — chrome plus `children` — in a single boundary to make the report go away: that trades every route's page body for the chrome, which is what Cache Components and Partial Prefetching were turned on to keep. A `<Suspense>` absorbs the wait and not the failure, so a read that throws still reaches `app/[tenant_id]/[locale]/error.tsx` — which is why the default this provider hands down is the link read, `null` while the tenant read is unavailable
- **A link whose href needs that default carries its own `<Suspense>`.** `withLocalePrefix` decides between `/series` and `/en/series` from the tenant's setting, so an anchor cannot be named before the read answers — the boundary goes **around** the `<LocaleLink>`, with a `SkeletonLine` the width of the label, rather than inside it around the `<Message>`. Everything else on the screen stays in the shell. Where the link already sits in a section that awaits the tenant anyway — a form, a list, a detail body — it needs nothing: that section's boundary is the one it suspends at

Reading the locale, by context:

| Context | How |
| --- | --- |
| Server Component | `getLocale()` from `lib/locale.ts`, the `@publira/locale` read of the `[locale]` root parameter (`notFound()` on an unsupported value) |
| Client Component | `useLocale()` from `components/locale-context.tsx` (React context, seeded by `<LocaleProvider>` in the `(site)` and `(auth)` layouts). The tenant's stored default travels beside it as `useTenantDefaultLocale()`, and the locales it offers as `useTenantSupportedLocales()`, from a provider of their own — those suspend |
| Server Action | An argument bound by the Server Component, or the `<LocaleField />` hidden field parsed with `localeFormSchema` |

- **Never read the locale with `useParams()` or `usePathname()`.** Both call Next.js's dynamic-route-param hook, which aborts the prerender of a **fallback shell** — a route whose own dynamic segment has no value yet, such as `/series/[series_id]` — by bailing out to client rendering. The build fails with an empty `Error occurred prerendering page` line, so the cause is not obvious from the output. A Client Component that genuinely needs the current path (the locale switcher) belongs inside a `<Suspense>` with a skeleton
- **In-app links go through `<LocaleLink>`**, or through `withLocalePrefix()` where an href is handed to a shared component that renders a plain `next/link` (`@publira/layouts` is shared with the cookie apps and cannot add the prefix itself). A bare `<Link href="/series">` drops the prefix and bounces the reader through the compatibility redirect. A `next/form` `action` is a path too — the search box in the site header carries the prefix the same way
- **`@publira/layouts` holds no copy.** Nav labels, the account actions from `getAuthActions(hasSession, labels)`, the sign-out button, and the footer link list's `aria-label` all arrive resolved from the caller, for the same reason the hrefs do: the package cannot read either app's locale
- **`returnTo` and other stored paths stay locale-less.** `sanitizeRedirectPath` strips the segment, so whoever performs the redirect decides the language and `/en/login?returnTo=/ja/my` cannot throw a reader back into the other one
- **A path that a Server Action redirects to needs the prefix applied at the `redirect()` call**, from the locale the action was given — including an operator-authored internal link, where `withLocalePrefix` leaves external URLs untouched

## Radius, shadow, and the face data is set in

Three of the design's decisions are a class away from being undone on any screen, so `apps/` and `packages/` are checked for them.

- **Two radii.** `rounded-control` (0.25rem) on inputs, buttons, chips, and small thumbnails; `rounded-surface` (0.5rem) on artwork and on floating layers — covers, dialogs, popovers, toasts. Nothing has a larger one, and an in-flow surface such as a card or a table has none unless it holds artwork.
- **One shadow.** `shadow-floating`, on a layer that floats above the page. An in-flow surface is separated from the page by a hairline or by a step from `background` to `card`, never by a shadow, and nothing lifts on hover.
- **One face for data.** The console's sans face sets every identifier, with `tabular-nums` where figures have to line up, and `Identifier` from `@publira/ui-components` puts a copy control beside the value where an operator needs it exactly. `font-mono` is for text that is code, and is allowed only on a `<code>` or a `<pre>`. An identifier belongs on a detail screen; a list column shows the name a person recognises.

Two more go with them and have no replacement: an all-caps eyebrow (`uppercase`) and per-screen letter-spacing (`tracking-[`). A label appears only when the content underneath needs the distinction, and it is set in sentence case.

`pnpm check` fails on `rounded-2xl`, `rounded-3xl`, `rounded-[`, `shadow-(sm|md|lg|xl|2xl)`, `uppercase`, `tracking-[`, and a `font-mono` outside a `<code>` or `<pre>`, in any string or template literal under `apps/` or `packages/` (`publira/design-tokens`, the repository's own oxlint rule from `@publira/oxlint-plugin`). Test files are outside it: a test names a class in order to assert about it. The stylesheets are outside it too, because oxlint reads only JavaScript and TypeScript; they hold the theme and the base layer, not a screen.

## Icons: `@publira/icons`, never inline `<svg>`

Icons come from `@publira/icons`, a thin wrapper around `lucide-react`. App and package code must not hand-write `<svg>` in JSX, and must not import `lucide-react` directly — `packages/icons` is the only place allowed to.

`pnpm check` fails on a `lucide-react` import (`no-restricted-imports`, with a `packages/icons/src/**` override). It also fails on an `<svg>` element in JSX (`publira/no-jsx-svg`, the repository's own oxlint rule from `@publira/oxlint-plugin`) outside `packages/icons` and the exceptions the rule's override in `oxlint.config.ts` lists with their reasons.

Third-party brand marks — a service's logo, a store badge, a sign-in provider's mark — are never committed, in code or in fixtures, and `@publira/icons` does not carry them. Each owner hands its mark out under its own guidelines to the party that displays it, which is the tenant, so a mark is a tenant-uploaded asset that the screen draws when present and replaces with its text label when absent.

The reason is not line count. A hand-written icon is drawn in its own coordinate system and stroke width, so it never matches the lucide icons standing next to it. And a path written into JSX gets copy-pasted instead of imported, so the same glyph drifts between files while the shared component that already covers it goes unused. Neither shows up in review — the markup looks fine on its own.

### NG (do not)

```tsx
// NG: hand-written icon in JSX
<svg
  aria-hidden="true"
  className="h-6 w-6"
  fill="none"
  stroke="currentColor"
  viewBox="0 0 24 24"
>
  <path
    d="M16 7a4 4 0 11-8 0 4 4 0 018 0z"
    strokeLinecap="round"
    strokeWidth={2}
  />
</svg>;

// NG: lucide imported straight into app / package code
import { ChevronDown } from "lucide-react";

// NG: porting a viewBox / strokeWidth off the markup you are replacing
<CheckIcon strokeWidth={1.5} viewBox="0 0 10 8" />;
```

### OK (preferred)

```tsx
// OK: apps import from the barrel
import { ImageIcon, UserIcon } from "@publira/icons";
// OK: packages/ui-components keeps its subpath imports
import { CheckIcon } from "@publira/icons/check-icon";

// OK: size via className, everything else left at lucide's defaults
<UserIcon className="h-6 w-6" />;
<CheckIcon className="size-3" />;
```

Barrel vs subpath is existing drift, not a rule — follow whatever the surrounding file does.

### Adding and excepting

- **Missing icon** → wrap it in `packages/icons` (component, `exports` subpath, `tsdown` entry, `index.ts` re-export, test). Steps: `packages/icons/README.md`.
- **Sizing** → lucide is always `viewBox="0 0 24 24"` at `strokeWidth={2}`. Pick a `size-*` / `h-* w-*` class that suits the layout and leave the rest at lucide's defaults. Do not carry dimensions or stroke widths over from markup you are deleting.
- **A genuine non-icon SVG** (decorative artwork, a chart, a generated image) is a real exception. Add its path to the grep step's exclusions in `.github/workflows/ci.yml`, with a comment saying why — the same way the `Date` boundary exemptions are handled in `oxlint.config.ts`.

## Reorderable lists: dnd-kit, dragged by a handle

A list whose order a person can change is a dnd-kit sortable list with a drag handle. Never build one on the native HTML5 drag and drop — `draggable`, `onDragStart`, and a `onDragOver` / `onDrop` pair standing in for a drop target — and never on a pair of move buttons. The native API fires no event from a touch screen and has no keyboard equivalent, so such a list cannot be reordered on a phone or without a pointer at all; dnd-kit binds a pointer sensor and a keyboard sensor, and the handle is a `button` the keyboard reaches. Move buttons are reachable but are a second control for the same job, so a console ends up with two ways to order a list.

`web-admin` builds every one of them from `#components/sortable-list`: `SortableList` around the rows, `SortableItem` for each one, and `SortableItemHandle` inside it carrying that row's own accessible name ("Reorder {$name}"). `withItemMoved` from the same module turns a drop into the next order, and returns the array it was given when the drop moved nothing.

A file drop zone is not a sortable list: it keeps `onDragOver` / `onDrop`, which is how a browser reports a dropped file.

No lint covers this — `draggable` is a legitimate attribute, and `draggable={false}` is how a pointer-dragged control such as the crop frame turns the native behaviour off. `git grep 'draggable\|onDragStart'` under `apps/` finds a regression.

## Global unmatched 404 (`global-not-found.tsx`)

All three apps enable `experimental.globalNotFound` and ship `app/global-not-found.tsx`.

| Concern | Where it lives |
| --- | --- |
| URL matches no route at all | `app/global-not-found.tsx` — full HTML document, **no** app layout, **no** tenant RPC |
| `notFound()` for a missing / invisible resource under a resolved tenant or session | Segment `not-found.tsx` inside `(site)` / `(protected)` — keeps site or console chrome |
| Browser `/favicon.ico` and `_next/*` | `proxy.ts` matcher exclusions (skip tenant / auth work), except `/favicon.ico` in the consoles, whose proxies answer it 404 because unrewritten it would reach the `[tenant_id]` or `[locale]` segment. A non-UUID segment that still reaches the tree is rejected by `isTenantIdFormat` / `getTenantId()` |

`global-not-found.tsx` bypasses every layout, so it must import `globals.css` (and any fonts it needs) itself. Do **not** link tenant `/theme.css` there: there is no tenant context on an unmatched URL; brand defaults from `@publira/brand` are the intended look.

### `experimental.globalNotFound` is experimental

The flag is still under `experimental` in Next.js (introduced in 15.4). If it is removed, renamed, or the default flips:

1. Drop or rename the flag in each app's `next.config.ts`.
2. Keep or delete `app/global-not-found.tsx` to match the then-current Next.js file convention (`node_modules/next/dist/docs/` for that app's Next version).
3. Re-check that URLs which match no route still return 404 **without** entering `app/[tenant_id]/[locale]/layout.tsx` on `web-storefront` / `web-admin`, or `app/[locale]/layout.tsx` on `web-platform` (none of the apps has a root layout above its dynamic segment — that is why this file exists).

Until the flag stabilises, do not build alternative "fake root layout" 404 schemes for the same job.

## Before coding in an app

1. Read this file (`apps/AGENTS.md`).
2. Read the **target** app's `AGENTS.md` (Next.js official rules only) and that app's `node_modules/next/dist/docs/` as needed.
3. Do **not** load other apps' `AGENTS.md` unless the change truly spans multiple apps.

## After changes

- Frontend / packages: `pnpm preflight` from the repo root.
