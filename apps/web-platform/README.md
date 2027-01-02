# web-platform

The cross-tenant operations console for platform operators. Its responsibilities are kept separate from web-admin, which covers operations inside a single tenant.

## Information architecture

### Authentication and authorization

- `proxy.ts` protects every path that is not in `PUBLIC_PATHS` (`/.well-known/change-password`, `/login`, `/mfa`, `/livez`, `/readyz`, `/confirm-email`, `/confirm-password`, `/reset-password`, `/reset-password/requested`, `/setup`, and the callback route of each sign-in provider, `/api/v1/auth/<provider>/callback`)
- There is no `/logout` route. Signing out goes through the header's Server Action only
- Session cookie: `__Host-publira_web_platform_auth`. This and the console's other sign-in cookies are named with `hostCookieName` from `@publira/cookie-name`, which leaves the prefix off under `next dev`
- Login device cookie: `__Host-publira_web_platform_login_device` (`lib/login-device-cookie.ts`), the token a right password earns so the next password sign-in from the same browser is rate-limited on its own. Signing out leaves it in place
- Reset request cookie: `__Host-publira_web_platform_reset_password_email` (`app/[locale]/reset-password/_lib/requested-email-cookie.ts`), the address a password reset was just requested for, which `/reset-password/requested` names. It lasts one minute and is written under the prefixed name alone
- Provider sign-in cookies: `__Host-publira_web_platform_sign_in` (`lib/provider-sign-in.ts`), the state, the nonce, and the purpose of a sign-in at Google or Microsoft, and `__Host-publira_web_platform_pending_link` (`lib/pending-link.ts`), the ID token of an account waiting for the operator to confirm it's them before it is linked. A token too large for one cookie continues in `__Host-publira_web_platform_pending_link_2`, and one too large for both is not linked. All are sealed and expire within minutes. The first is `SameSite=None`, because the provider posts the operator back from its own site
- Roles: `platform_super_admin`, `platform_operator`, `platform_auditor` (`server/internal/auth/roles.go`; their permissions are in `server/cmd/publira/README.md`)
- `proxy.ts` checks the session cookie locally: that it decrypts and has not expired. The API checks the session itself, for the console shell (`PlatformUser` in `components/platform-layout.tsx`) and for each read a signed-in screen makes, which either sends the operator's access token or, when it uses the service credential, awaits `verifyPlatformSession()` first. `app/[locale]/(protected)/layout.tsx` draws the shell and guards nothing itself

### Shared layout (app shell)

- Left: sidebar (main navigation plus a note on the responsibility split)
- Top: header (the current operator plus the main actions)
- Body: `ConsolePage` from `@publira/layouts/admin/console-page` gives every page the same page header and content container
- Mobile: the sidebar is reused as a drawer

### UI locale

The locale is never in the URL. It lives in the `publira_locale` cookie, and resolves cookie → the saved platform default locale → `Accept-Language` before setup has saved one. `proxy.ts` resolves it on every page request and rewrites the request onto the `app/[locale]/` root segment, so the URLs an operator sees carry no locale, and one that starts with a locale answers 404. The Route Handlers (`app/api/`, `app/.well-known/change-password/`) and the health probes stay at the root of `app/` and are not rewritten.

| Part | Where it lives |
| --- | --- |
| The locale a page renders in | `getLocale()` in `lib/locale.ts`, re-exported from `@publira/locale`, the `[locale]` root parameter |
| The locale where there is no root parameter | `getPlatformLocale()` in `lib/locale.ts`, from the cookie, for the Server Actions and the `api/v1/audit-logs/csv` Route Handler |
| The saved platform default | `lib/platform-settings.ts`, behind the Default language card on `/general` |
| `Accept-Language`, where nothing is saved yet | `getInitialLocaleCandidate()` in `lib/initial-locale.ts`: the option the default-language selector on `/setup` opens on, and the locale the setup Action words its failures in when no supported `publira_locale` cookie is set |
| The catalog | `loadPlatformMessages(locale)` in `lib/messages.ts`, over the repo-root [`locales/*.json`](../../locales/README.md); this app's copy is the `platform.*` namespace |
| One string, where a node cannot go | `getMessages()` in `lib/get-messages.ts` (`createGetMessages` from `@publira/intl/server`) for the request's locale, `getMessagesFor(locale)` in `lib/messages.ts` where the caller holds one |
| One string on the server | `<Message>` in `components/message.tsx` (`createMessage` from `@publira/intl/server`) |
| One string in a Client Component | `<ClientMessage>` / `useClientMessages()` in `components/client-message.tsx`, over the `platform` namespace `PlatformMessagesProvider` carries. The app configures `@publira/intl/client` in `components/platform-messages-provider.tsx` and placed by `app/[locale]/layout.tsx`. `loadPlatformClientMessages(locale)` loads the namespace |
| One string in a route-level `error.tsx` | `<ClientMessage>` in `components/client-message.tsx`, over `PlatformMessagesProvider` in `app/[locale]/layout.tsx`, for `app/[locale]/error.tsx` and `app/[locale]/(protected)/error.tsx` |
| `<html lang>` | The inline `<head>` script in `app/[locale]/layout.tsx` (`LOCALE_LANG_SCRIPT` in `@publira/i18n`), and `<DocumentLocale>` from [`@publira/locale/document-locale`](../../packages/locale/README.md#subpaths), which applies it again when a change of language remounts that layout |
| The default the browser learns from | The `publira_resolved_locale` cookie `proxy.ts` publishes (`@publira/utils/resolved-locale`) |

An operator switches locale from the Display language switcher in the console header (`components/locale-switcher.tsx`), through the `setPlatformLocaleAction` Server Action in `lib/locale-action.ts`, which checks the request's origin and calls `persistLocaleChoice` in `@publira/locale`. `components/locale-switcher-root.tsx` refreshes the route once it settles, which sends the screen back through `proxy.ts` on the new cookie. The root layout's `generateStaticParams` is `generateLocaleStaticParams` from `@publira/locale`, one shell per registry locale.

A new tenant's default language is chosen on `/tenants/new`, in a selector that opens on the platform default, beside the languages the new tenant's site offers (`_components/tenant-locales-fields.tsx`), and `/setup` saves the platform's first one from the selector on that screen.

## Development

```bash
pnpm dev --filter @publira/web-platform
```

### Secrets given as files

`PUBLIRA_AUTH_SECRET`, `PUBLIRA_REVALIDATE_TOKEN`, and `PUBLIRA_PLATFORM_SERVICE_TOKEN` are each read from a file wherever the same name with `_FILE` added is set: `PUBLIRA_AUTH_SECRET_FILE=/run/secrets/auth-secret` in place of `PUBLIRA_AUTH_SECRET`. That is the form to deploy with, by the rules [`@publira/secret-env`](../../packages/secret-env/README.md) states, and both forms of one secret, or a file the app cannot read, fail its startup: it logs the variable's name and answers every request, `/livez` included, with `500`.

### API connection

- `PUBLIRA_GRPC_URL` — the `/rpc` base URL on `publira server`, which every server-side RPC is made on (`http://localhost:8000/rpc` when unset)
- `PUBLIRA_PLATFORM_SERVICE_TOKEN` (required) — the server's `PUBLIRA_PLATFORM_SERVICE_TOKEN`, which the console reads platform-level data with as itself rather than as an operator: the tenants and their members and invitations, the platform settings and policies, the email, storage, and search settings, the dashboard, the operators, and the end users, each cached once for every operator. A tenant's members and invitations are the exception, read on every request. The app refuses to start without it. It is a value of its own, not web-admin's `PUBLIRA_WEB_SERVICE_TOKEN`, which the platform API does not accept. See [Console service credentials](../../server/README.md#console-service-credentials)

### Request host

`lib/csrf.ts` compares a form submission's origin with the host the request was sent to (`getRequestHost` in [`@publira/utils/request-host`](../../packages/utils/README.md#subpaths)): the rightmost `host=` of `Forwarded`, then the rightmost value of `X-Forwarded-Host`, then `Host`.

- `PUBLIRA_FORWARDED_HEADER_ENABLED` — `false` skips `Forwarded`, for an edge that writes `X-Forwarded-Host` and passes on a `Forwarded` header the caller sent. `true` when unset. It takes the values Go's `strconv.ParseBool` reads, as `publira server` does: `true`, `false`, `1`, `0`, `t`, and `f`, in lower, upper, or title case. Anything else is refused. The same variable as on `publira server`, which reads it for the client address.

### Server cache (Redis)

`next.config.ts` wires `@publira/next-cache-handlers`, as web-storefront does.

- `PNCH_REDIS_URL` (the same value as the server's `PUBLIRA_REDIS_URL`)
- `PNCH_CACHE_APP=web-platform` (set by the `dev` and `start` scripts; it separates the key space)

### Internal cache revalidation

`POST /api/v1/revalidate` is the revalidation entry point reserved for the Go server. It checks `PUBLIRA_REVALIDATE_TOKEN`, the same value as the server's, against the `X-Revalidate-Token` header and calls `revalidateTag(tag, "max")` on the tags it receives (`@publira/utils/revalidate`), without restricting them by tenant ID. This path bypasses the setup check and the session authentication in `proxy.ts`. The destination is `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` on the private network.

### Mail event webhook

`POST /api/v1/webhook/mail-events/<provider>` receives the bounces and complaints the platform's mail provider reports (`ses`, `sendgrid`, or `mailgun`) and forwards the raw body, up to 960 KiB, and the request headers to `PlatformMailEventWebhookService.ProcessPlatformMailEventWebhook` with the provider id (`lib/mail-event-webhook.ts`); the token and the signature are verified only on the API server. A request the API server refuses as unauthenticated is answered 401 with a `WWW-Authenticate: Basic` challenge, which is what has SNS send the credentials in an `ses` subscription URL. This path bypasses the session authentication in `proxy.ts`. The providers, and what each has to be set up with, are in [`server/README.md`](../../server/README.md#sendgrid-events).

### Distributed tracing

`instrumentation.ts` calls `registerTracing("publira-web-platform")` from `@publira/tracing`, which emits Next.js inbound spans and client spans for the Connect RPCs made during SSR. It is off by default and only registers when `PUBLIRA_TRACING_ENABLED` is set. In the Dev Container, look for the `publira-web-platform` service in the Jaeger UI (`http://localhost:16686`).

For the environment variables and how `NEXT_OTEL_VERBOSE` is handled, see [`packages/tracing/README.md`](../../packages/tracing/README.md).

### Session cookie (JWE)

Required environment variables:

- `PUBLIRA_AUTH_SECRET` (32 bytes or more) — the key that seals the platform console's session cookie. There is no fallback: an unset or too short value raises. For the details and how to issue one, see [`@publira/web-session`](../../packages/web-session/README.md#environment-variables)

Optional:

- `PUBLIRA_TENANT_URL_SCHEME` — `http` or `https`, the scheme browsers open the install on, as on the other processes. `https` when unset. Anything else is refused. With `http`, the console writes its cookies without `Secure`, which a browser would drop on a plain HTTP address other than `localhost`. The link to a tenant's console on its Members screen is built on it too

### Signing in with Google and Microsoft

The buttons follow the clients a Super admin registers on `/services/sign-in`, and the password form is there unless one has turned the password sign-in off on the same screen. No environment variable configures them, and the callback URL a provider is given is the request host under `PUBLIRA_TENANT_URL_SCHEME`. Each provider answers with an ID token the API verifies, so no client secret is used.

| Part | Where it lives |
| --- | --- |
| The providers the platform has a client for, and whether a password signs in | `lib/sign-in-providers.ts` |
| Leaving for a provider, and the request cookie that ties its answer to this browser | `lib/provider-sign-in.ts` |
| The callback, which signs in, sets up an account, links, unlinks, or confirms it's the operator, by the purpose in that cookie | `app/api/v1/auth/[provider]/callback/route.ts` |
| The operator's linked accounts | `lib/identities.ts` and `app/[locale]/(protected)/account/_components/linked-accounts-card.tsx` |
| Confirm it's you through a provider, in a window of its own that reports back over a `BroadcastChannel` | `components/reauthentication.tsx`, `lib/reauthentication-channel.ts`, and `app/[locale]/reauthenticated/` |
| The platform's clients, the second factor left to the providers, and the password sign-in turned off and on | `lib/sign-in-settings.ts` and `app/[locale]/(protected)/services/sign-in/` |

### Signing in with a passkey

**Sign in with a passkey** and the suggestions of the email field sign an operator in with a passkey alone, without the challenge the next section describes. The screen offers neither in a browser without WebAuthn, or while the password sign-in is turned off. The API refuses a passkey that has not been used together with the account's current password yet, and the screen then asks for that.

| Part | Where it lives |
| --- | --- |
| The RPCs, and what the screen says when one is refused | `lib/passkey-login.ts` |
| The button, and the passkeys among the email field's suggestions | `app/[locale]/login/_components/passkey-sign-in.tsx` |
| The Actions | `app/[locale]/login/_lib/passkey-actions.ts` |

### Second factor (MFA)

While the account still owes a second factor, a password that is accepted, or a sign-in with Google or Microsoft, earns a short-lived challenge instead of a session. `/mfa` is the screen that spends it, with a code or a passkey — a public path in `proxy.ts`, because it is reached without a session — and an operator manages their own factors, the authenticator app and the passkeys, from the Multi-factor authentication card on `/account`. The console leaves passkeys out while `publira server` has no `PUBLIRA_PLATFORM_APP_URL` to bind them to.

| Part | Where it lives |
| --- | --- |
| The challenge and its `__Host-publira_web_platform_mfa` cookie | `lib/mfa-challenge.ts` |
| The session cookie both sign-in steps write | `lib/session-cookie.ts` |
| The console's MFA RPCs | `lib/mfa.ts` |
| The `verify` and `enroll` screens | `app/[locale]/mfa/` |
| The browser's side of registering and using a passkey | `components/passkey-ceremony.ts` |
| The operator's own factors | `app/[locale]/(protected)/account/_components/mfa-settings-card.tsx` |
| The operator's passkeys: adding, naming, renaming, removing | `app/[locale]/(protected)/account/_components/passkey-settings.tsx` |
| A passkey as the answer where a change asks for a factor | `lib/passkey-confirmation-actions.ts` and `components/operator-proof-passkey.tsx` |
| The enrollment QR code | `components/mfa-enrollment-secret.tsx`, drawn by `@publira/ui-components/qr-code` |
