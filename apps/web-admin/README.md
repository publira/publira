# web-admin

The console where publishers and editors enter and operate their content.

## Responsibilities

- Registering and editing Series / Episode
- Publication settings (including scheduled publication)
- Per-tenant brand settings (theme, logo, and so on)
- Per-tenant payment settings: choosing the payment provider, and registering, replacing, and removing the credential fields it declares
- Analytics: revenue, audience, read-through, and the page-by-page drop-off of an episode, over a period of the tenant's days
- Comment moderation: approving, removing, restoring, and purging the comments readers leave on episodes
- The contact inbox: the messages readers sent the tenant, found by the reference a reader quotes, with the address to answer each at, a record of which ones have been dealt with, and links to the account of a sender who was signed in
- The tenant's comment policy: whether episodes take comments at all, whether a comment appears at once or waits for approval, and how many reader reports remove one without waiting for a moderator
- The tenant's age verification rule: which of its age ratings a reader has to prove a birth date for, from none through `r18` alone to `r15` and `r18` together

## UI locale

The locale is never in the URL the operator sees. It lives in the `publira_locale` cookie, and resolves cookie → the tenant's stored default locale. `proxy.ts` resolves it on every page request and rewrites `{path}` onto `/{tenantId}/{locale}{path}`, so the pages live under `app/[tenant_id]/[locale]/`; a page neither names a language for is answered `503`. The Route Handlers — `app/[tenant_id]/api/**`, `/theme.css`, `/.well-known/change-password`, and the top-level `app/api/**`, `/livez`, and `/readyz` — stay outside the locale segment.

| Part | Where it lives |
| --- | --- |
| The locale a page renders in | `getLocale()` in `lib/locale.ts`, re-exported from `@publira/locale`, over the `[locale]` root parameter |
| The same answer from the cookie, for a Route Handler | `getAdminLocale(tenantId)` in `lib/locale.ts` |
| The same answer for a Server Action, beside the tenant ID it checked | `getActionContext(formData)` in `lib/action-messages.ts` |
| The tenant's stored default, without a session | `getTenantDisplayLocale()` in `lib/public-api.ts`, over the public `GetTenant` |
| The tenant's stored default and the languages its site offers, as a setting to read and save | `lib/tenant-locales.ts`, behind the Languages card on `/settings`; the page editor's language tabs read the same set |
| The catalog | `loadAdminMessages(locale)` in `lib/messages.ts`, over the repo-root [`locales/*.json`](../../locales/README.md) |
| One string, where a node cannot go | `getMessages()` in `lib/get-messages.ts` (`createGetMessages` from `@publira/intl/server`) for the request's locale, `getMessagesFor(locale)` in `lib/messages.ts` where the caller holds one, as a Server Action does |
| One string on the server | `<Message>` in `components/message.tsx` (`createMessage` from `@publira/intl/server`) |
| One string in a Client Component | `<ClientMessage>` / `useClientMessages()` in `components/client-message.tsx`, over the `admin` namespace `AdminLocaleProvider` carries. The app configures `@publira/intl/client` in `components/admin-locale-provider.tsx` and placed by `app/[tenant_id]/[locale]/layout.tsx`. `loadAdminClientMessages(locale)` loads the namespace. `useAdminLocale()` in `components/admin-locale-context.tsx` reads the locale without waiting on the catalog |
| One string in a route-level `error.tsx` | `<ClientMessage>` in `components/client-message.tsx`, over `AdminLocaleProvider` in `app/[tenant_id]/[locale]/layout.tsx`, for `app/[tenant_id]/[locale]/error.tsx` and `app/[tenant_id]/[locale]/(protected)/error.tsx` |
| `<html lang>` | The inline `<head>` script in `app/[tenant_id]/[locale]/layout.tsx` (`LOCALE_LANG_SCRIPT` in `@publira/i18n`), and `<DocumentLocale>` from [`@publira/locale/document-locale`](../../packages/locale/README.md#subpaths) when a change of language remounts that layout |
| The default the browser learns from | The `publira_resolved_locale` cookie `proxy.ts` publishes (`@publira/utils/resolved-locale`) |

An individual operator switches locale from the Display language switcher in the console header (`components/locale-switcher.tsx`), through the `setAdminLocaleAction` Server Action in `lib/locale-action.ts`, which checks the request's origin and calls `persistLocaleChoice` in `@publira/locale`. `components/locale-switcher-root.tsx` refreshes the route once it settles, so the screen is routed again on the new cookie. The root layout's `generateStaticParams` is `generateLocaleStaticParams` from `@publira/locale`: one shell per registry locale, beside the tenant placeholder.

## Development

```bash
pnpm dev --filter @publira/web-admin
```

### Secrets given as files

`PUBLIRA_AUTH_SECRET`, `PUBLIRA_REVALIDATE_TOKEN`, and `PUBLIRA_WEB_SERVICE_TOKEN` are each read from a file wherever the same name with `_FILE` added is set: `PUBLIRA_AUTH_SECRET_FILE=/run/secrets/auth-secret` in place of `PUBLIRA_AUTH_SECRET`. That is the form to deploy with, by the rules [`@publira/secret-env`](../../packages/secret-env/README.md) states, and both forms of one secret, or a file the app cannot read, fail its startup: it logs the variable's name and answers every request, `/livez` included, with `500`.

### Internal cache revalidation

`POST /api/v1/revalidate` is the revalidation entry point reserved for the Go server. It checks `PUBLIRA_REVALIDATE_TOKEN`, the same value as the server's, against the `X-Revalidate-Token` header and calls `revalidateTag(tag, "max")` on the tags it receives (`@publira/utils/revalidate`), without restricting them by tenant ID. This path bypasses the Host-based tenant resolution in `proxy.ts` and the session authentication. The destination is `PUBLIRA_WEB_ADMIN_INTERNAL_URL` on the private network.

### API connection

- `PUBLIRA_GRPC_URL` — the `/rpc` base URL on `publira server`, which every server-side RPC is made on (`http://localhost:8000/rpc` when unset), except the public API's when `PUBLIRA_PUBLIC_GRPC_URL` is set
- `PUBLIRA_PUBLIC_GRPC_URL` — the `/rpc` base URL the public API, `publira.v1`, is called on: the tenant's name, theme, and locales the console's chrome is drawn with, and the tag vocabulary (`PUBLIRA_GRPC_URL` when unset). Setting it to a `publira server --role storefront` lets `PUBLIRA_GRPC_URL` name a `publira server --role admin,platform`, which does not serve `publira.v1`. `/readyz` checks it as `public-api` when it is set
- `PUBLIRA_WEB_SERVICE_TOKEN` (required) — the server's `PUBLIRA_WEB_SERVICE_TOKEN`, which the console reads what every operator of the tenant sees alike with, as itself rather than as an operator: the catalog, the dashboard, pages, announcements, campaign banners, coin packs, the theme and brand marks, and the settings every member of staff may see, each cached once per tenant. The app refuses to start without it. See [Console service credentials](../../server/README.md#console-service-credentials)

### Request host

`proxy.ts` resolves the tenant from the host the request was sent to, and `lib/csrf.ts` compares a form submission's origin with the same host (`getRequestHost` in [`@publira/utils/request-host`](../../packages/utils/README.md#subpaths)): the rightmost `host=` of `Forwarded`, then the rightmost value of `X-Forwarded-Host`, then `Host`.

- `PUBLIRA_FORWARDED_HEADER_ENABLED` — `false` skips `Forwarded`, for an edge that writes `X-Forwarded-Host` and passes on a `Forwarded` header the caller sent. `true` when unset. It takes the values Go's `strconv.ParseBool` reads, as `publira server` does: `true`, `false`, `1`, `0`, `t`, and `f`, in lower, upper, or title case. Anything else is refused. The same variable as on `publira server`, which reads it for the client address.

### Storefront URLs

The payment webhook URL on Payment settings is the tenant's storefront (`storefrontOrigin` in `lib/storefront-url.ts`).

- `PUBLIRA_TENANT_URL_SCHEME` — `http` or `https`. `https` when unset. Anything else is refused. It decides the cookies' `Secure` attribute too, as [`@publira/cookie-name`](../../packages/cookie-name/README.md#environment-variables) states.

### Server cache (Redis)

`next.config.ts` wires `@publira/next-cache-handlers`, as web-storefront does.

- `PNCH_REDIS_URL` (the same value as the server's `PUBLIRA_REDIS_URL`)
- `PNCH_CACHE_APP=web-admin` (set by the `dev` and `start` scripts; it separates the key space)

### E2E build

- `PUBLIRA_EXPOSE_TESTING_API` — `1` builds the console with the Next.js instant navigation testing API that `instant()` from `@next/playwright` drives. Set only by `pnpm build:e2e`; it takes effect at `next build`, not at `next start`, and a deployment never sets it.

### Session cookie (JWE)

Required environment variables:

- `PUBLIRA_AUTH_SECRET` (32 bytes or more) — the key that seals the console's session cookie. There is no fallback: an unset or too short value raises. For the details and how to issue one, see [`@publira/web-session`](../../packages/web-session/README.md#environment-variables)

### `/.well-known/change-password`

The [change-password URL](https://www.w3.org/TR/change-password-url/) a password manager opens for the console, served by `app/[tenant_id]/.well-known/change-password/route.ts` as a `302` to the **Change password** card of `/settings/account` on the same host. A member who is signed out signs in there first, as for any other link to that screen.

### Signing in with Google and Microsoft

The buttons follow the clients the console signs members in with: the console's own, registered under **Sign-in to this console** on `/integrations/sign-in`, or else the one the tenant's readers use. The password form is there unless a Tenant admin has turned the password sign-in off on the same screen. No environment variable configures them, and the callback URL a provider is given is the request host under `PUBLIRA_TENANT_URL_SCHEME`. Each provider answers with an ID token the API verifies, so no client secret is used.

Two values carry a sign-in through, each in a cookie, sealed and expiring within minutes: `__Host-publira_web_admin_sign_in`, the state, the nonce, and the purpose of a sign-in at a provider, which is `SameSite=None` because the provider posts the member back from its own site, and `__Host-publira_web_admin_pending_link`, the ID token of an account waiting for the member to confirm it's them before it is linked. A token too large for one cookie continues in `__Host-publira_web_admin_pending_link_2`, and one too large for both is not linked.

| Part | Where it lives |
| --- | --- |
| The providers the console has a client for, and whether a password signs in | `lib/sign-in-providers.ts` |
| Leaving for a provider, and the request cookie that ties its answer to this browser | `lib/provider-sign-in.ts` |
| The callback, which signs in, accepts an invitation, links, or confirms it's the member, by the purpose in that cookie | `app/[tenant_id]/api/v1/auth/[provider]/callback/route.ts` |
| The member's linked accounts | `lib/identities.ts`, `lib/pending-link.ts`, and `app/[tenant_id]/[locale]/(protected)/settings/_components/linked-accounts-card.tsx` |
| Confirm it's you through a provider, in a window of its own that reports back over a `BroadcastChannel` | `components/reauthentication.tsx`, `lib/reauthentication-channel.ts`, and `app/[tenant_id]/[locale]/reauthenticated/` |
| The console's own clients, the second factor left to the providers, and the password sign-in turned off and on | `lib/tenant-console-sign-in-settings.ts`, and `console-client-section.tsx`, `provider-mfa-section.tsx`, and `password-sign-in-section.tsx` in `app/[tenant_id]/[locale]/(protected)/integrations/sign-in/_components/` |

### Signing in with a passkey

**Sign in with a passkey** and the suggestions of the email field sign a member in with a passkey alone, without the challenge the next section describes. The screen offers neither in a browser without WebAuthn, or while the password sign-in is turned off. The API refuses a passkey that has not been used together with the account's current password yet, and the screen then asks for that.

| Part | Where it lives |
| --- | --- |
| The RPCs, and the wording of a refusal | `lib/passkey-login.ts` |
| The button and the autofill, which submit the same form | `app/[tenant_id]/[locale]/login/_components/passkey-sign-in.tsx` |
| The Server Actions, which write the session cookie | `app/[tenant_id]/[locale]/login/_lib/passkey-actions.ts` |

### Second factor (MFA)

While the account still owes a second factor, a password that is accepted, or a sign-in with Google or Microsoft, earns a short-lived challenge instead of a session. `/mfa` is the screen that spends it — a public path in `proxy.ts`, because it is reached without a session — and an administrator manages their own factor from the Multi-factor authentication card on `/settings/account`.

| Part | Where it lives |
| --- | --- |
| The challenge and its `__Host-publira_web_admin_mfa` cookie | `lib/mfa-challenge.ts` |
| The console's MFA RPCs | `lib/mfa.ts` |
| The `verify` and `enroll` screens | `app/[tenant_id]/[locale]/mfa/` |
| The operator's own factor | `app/[tenant_id]/[locale]/(protected)/settings/_components/mfa-settings-card.tsx` |
| The enrollment QR code | `components/mfa-enrollment.tsx`, drawn by `@publira/ui-components/qr-code` |

### Distributed tracing

`instrumentation.ts` calls `registerTracing("publira-web-admin")` from `@publira/tracing`, which emits Next.js inbound spans and client spans for the Connect RPCs made during SSR. It is off by default and only registers when `PUBLIRA_TRACING_ENABLED` is set. In the Dev Container, look for the `publira-web-admin` service in the Jaeger UI (`http://localhost:16686`).

For the environment variables and how `NEXT_OTEL_VERBOSE` is handled, see [`packages/tracing/README.md`](../../packages/tracing/README.md).

### Image delivery (`next/image`)

`images.loader: "custom"` / `loaderFile: "./lib/image-loader.ts"` in `next.config.ts` point `next/image` at the resizing of the server's image routes, which the edge serves on this console's own host under `/images`. `lib/image-loader.ts` re-exports the shared loader; its specification is in [`packages/utils/README.md`](../../packages/utils/README.md). An `<Image>` whose source does not go through `/images` — a temporary `blob:` preview, for instance — is `unoptimized`.
