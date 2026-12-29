# web-storefront

The public tenant site. It serves the delivery catalog, authentication, and the member pages as a single Next.js app.

## Development

```bash
pnpm dev --filter @publira/web-storefront
```

The default port is `3000`.

### Secrets given as files

`PUBLIRA_AUTH_SECRET`, `PUBLIRA_REVALIDATE_TOKEN`, and `PUBLIRA_REDIS_URL` are each read from a file wherever the same name with `_FILE` added is set: `PUBLIRA_AUTH_SECRET_FILE=/run/secrets/auth-secret` in place of `PUBLIRA_AUTH_SECRET`. That is the form to deploy with, by the rules [`@publira/secret-env`](../../packages/secret-env/README.md) states, and both forms of one secret, or a file the app cannot read, fail its startup: it logs the variable's name and answers every request, `/livez` included, with `500`.

### URLs and locales

A public URL carries no locale prefix in the tenant's default locale (`/series/SR01`) and a `/{locale}/...` prefix in any other locale the tenant offers (`/en/series/SR01`). A prefix naming a locale the tenant does not offer redirects to the unprefixed URL. `proxy.ts` resolves the tenant from the Host and rewrites the request onto the `app/[tenant_id]/[locale]/...` route tree; `proxy.test.ts` is the specification of what it rewrites, redirects, and refuses.

| Where the locale is read | How |
| --- | --- |
| Server Component | `getLocale()` in `lib/locale.ts`, re-exported from `@publira/locale` |
| Client Component | `useLocale()` in `components/locale-context.tsx`, with the tenant's stored default beside it as `useTenantDefaultLocale()` and the locales it offers as `useTenantSupportedLocales()` |
| Server Action | An argument bound by the Server Component, or the `<LocaleField />` hidden field in `components/locale-field.tsx` |
| Server-side, the tenant's stored default | `getTenantDefaultLocale()` in `lib/tenant.ts` |
| Server-side, the locales the tenant offers | `getTenantSupportedLocales()` in `lib/tenant.ts` |
| The document element (`<html lang>`) | `PATH_LOCALE_LANG_SCRIPT` from `@publira/i18n` on a document load, then `<DocumentLocale>` in `components/document-locale.tsx` across client-side navigations |

The tenant id travels the same way: `getTenantId()` in `lib/tenant-id.ts`, `useTenantId()` in `lib/use-tenant-id.ts`, and `<TenantIdField />` in `components/tenant-id-field.tsx`. The root layout's `generateStaticParams` is `generateLocaleStaticParams` from `@publira/locale`: one shell per registry locale, beside the tenant placeholder.

In-app links carry the prefix through `<LocaleLink>` in `components/locale-link.tsx`, or through `withLocalePrefix()` in `lib/locale-path.ts` where a bare href is handed to a shared component. The header's language switcher is `app/[tenant_id]/[locale]/(site)/_components/locale-switcher.tsx`.

### Screen copy

Reader-facing copy comes from `storefront.*` in the repo-root [`locales/{locale}.json`](../../locales/README.md). `loadStorefrontMessages(locale)` in `lib/messages.ts` loads the catalog. `<Message>` in `components/message.tsx` (`createMessage` from `@publira/intl/server`) renders one string on the server, and `<ClientMessage>` / `useClientMessages()` in `components/client-message.tsx` render one in a Client Component, from the `storefront` namespace `<StorefrontMessagesProvider>` carries. The app configures `@publira/intl/client` in `components/storefront-messages-provider.tsx`; the root layout places it, so every route and both error boundaries read from it. A value that has to be a string — `aria-label`, `placeholder`, `generateMetadata`'s `title` — comes from an accessor bound to the locale rather than from the catalog: `getMessages()` in `lib/get-messages.ts` (`createGetMessages` from `@publira/intl/server`) resolves the request's locale and answers one, and `getMessagesFor(locale)` in `lib/messages.ts` answers the same for a caller that already holds a locale.

Series titles, synopses, episode bodies, and the contents of a published page are written by the tenant and are not translated. They stay as written whatever the locale. The stand-in label for a tenant with no name set comes from `getTenantSiteLabel(tenantId, locale)` in `lib/tenant.ts`.

### API connection

- `PUBLIRA_GRPC_URL` — the `/rpc` base URL on `publira server`, which every server-side RPC is made on (`http://localhost:8000/rpc` when unset)

### Request host

`proxy.ts` resolves the tenant from the host the request was sent to, and `lib/csrf.ts` compares a form submission's origin with the same host (`getRequestHost` in [`@publira/utils/request-host`](../../packages/utils/README.md#subpaths)): the rightmost `host=` of `Forwarded`, then the rightmost value of `X-Forwarded-Host`, then `Host`.

- `PUBLIRA_FORWARDED_HEADER_ENABLED` — `false` skips `Forwarded`, for an edge that writes `X-Forwarded-Host` and passes on a `Forwarded` header the caller sent. `true` when unset. It takes the values Go's `strconv.ParseBool` reads, as `publira server` does: `true`, `false`, `1`, `0`, `t`, and `f`, in lower, upper, or title case. Anything else is refused. The same variable as on `publira server`, which reads it for the client address.

### Absolute tenant URLs

Canonical links, language alternates, the Open Graph URL, and the share URL come from the tenant's stored domain (`getTenantPublicOrigin` in `lib/tenant.ts`).

- `PUBLIRA_TENANT_URL_SCHEME` — `http` or `https`. `https` when unset. Anything else is refused. It decides the cookies' `Secure` attribute too, as [`@publira/cookie-name`](../../packages/cookie-name/README.md#environment-variables) states.

### Session cookie (JWE)

Required environment variables:

- `PUBLIRA_AUTH_SECRET` (32 bytes or more) — the key that seals the `__Host-publira_web_storefront_auth` cookie. There is no fallback: an unset or too short value raises. For the details and how to issue one, see [`@publira/web-session`](../../packages/web-session/README.md#environment-variables)

### Rate limits

`proxy.ts` limits the search page per client (`lib/search-page-rate-limit.ts`), and the `/api/v1/views` Route Handler the view beacon (`lib/view-beacon-rate-limit.ts`), with counters every instance shares (`lib/request-rate-limit.ts`).

- `PUBLIRA_REDIS_URL` — the Valkey or Redis the counters are kept in, the same value as the server's. Unset, empty, `disabled`, `off`, or `false` keeps them in each process alone, and so does a `redis://` URL carrying a password, which is refused; use `rediss://`.

### Server cache (Redis)

`next.config.ts` wires `@publira/next-cache-handlers`.

- `cacheHandlers` (plural): `"use cache"` / `"use cache: remote"`
- `cacheHandler` (singular): ISR / Route Handler / `fetch` / `unstable_cache`

Environment variables:

- `PNCH_REDIS_URL` (`redis://redis:6379` in the Dev Container, the same value as the server's `PUBLIRA_REDIS_URL`)
- `PNCH_CACHE_APP=web-storefront` (set by the `dev` and `start` scripts; it separates the key space)

The rest are in the [package README](https://www.npmjs.com/package/@publira/next-cache-handlers).

### Internal cache revalidation

`POST /api/v1/revalidate` is the revalidation entry point reserved for the Go server. It checks `PUBLIRA_REVALIDATE_TOKEN`, the same value as the server's, against the `X-Revalidate-Token` header and revalidates the tags it receives (`@publira/utils/revalidate`), without restricting them by tenant ID. This path bypasses the Host-based tenant resolution in `proxy.ts`. The destination is `PUBLIRA_WEB_STOREFRONT_INTERNAL_URL` on the private network, and each tag is exported as `*CacheTag` beside the read in `lib/` that carries it.

### Distributed tracing

`instrumentation.ts` calls `registerTracing("publira-web-storefront")` from `@publira/tracing`, which emits Next.js inbound spans and client spans for the Connect RPCs made during SSR. It is off by default and only registers when `PUBLIRA_TRACING_ENABLED` is set. In the Dev Container, look for the `publira-web-storefront` service in the Jaeger UI (`http://localhost:16686`).

For the environment variables and how `NEXT_OTEL_VERBOSE` is handled, see [`packages/tracing/README.md`](../../packages/tracing/README.md).

### `/theme.css`

The per-tenant stylesheet, served by `app/[tenant_id]/theme.css/route.ts` over the `getTenantTheme()` read in `lib/tenant.ts` and its own cache tag, `tenantThemeCacheTag`. The document shell links it, so every page picks up the tenant's colors. A tenant with a dark palette gets it under `prefers-color-scheme: dark` unless `<html>` carries `data-theme="light"`, and under `data-theme="dark"`; the header's theme switch (`app/[tenant_id]/[locale]/(site)/_components/theme-switch.tsx`) stores the reader's choice as `publira.theme` in `localStorage`, and `THEME_PREFERENCE_SCRIPT` in `lib/theme-preference.ts` puts it on `<html>` before the first paint.

### `/og/…`

The 1200×630 PNG cards a page's `og:image` and `twitter:image` point at, served by the Route Handlers under `app/[tenant_id]/[locale]/og/` at the page's own path behind `/og` (`/og` for the tenant itself, `/og/series/{id}`, `/og/labels/{id}`, `/ja/og/page/{slug}`, and so on) and drawn by `lib/open-graph-card.tsx` with `ImageResponse` from `next/og`. Each reads its subject through the page's own `"use cache"` reads, so `POST /api/v1/revalidate` drops a card with its page. A series or an episode with an uploaded `og` eye-catch points at that instead. The faces are the 700 weight of the `@fontsource/noto-sans*` packages. Before a build, development server or test run, `prepare-card-fonts.mjs` converts their WOFF2 files to TrueType and indexes each subset by the characters it draws. The cards import the required subsets as bytes through the `?bytes` rule in `next.config.ts` (and its counterpart in `vitest.config.ts`), so they are part of the build and no request fetches a font. A subject the page would answer 404 for answers 404, and an unavailable API answers 503.

### `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association`

The documents that let the tenant's Android and iOS apps open its links, built in `lib/mobile-app-association.ts` from the identities saved in the tenant console and served as `application/json` by the Route Handlers under `app/[tenant_id]/.well-known/`. A platform the tenant has no app on answers 404, and an unavailable API answers 503.

### `/.well-known/change-password`

The [change-password URL](https://www.w3.org/TR/change-password-url/) a password manager opens for the site, served by `app/[tenant_id]/.well-known/change-password/route.ts` as a `302` to `/settings/security` on the same host.

### `/robots.txt`, `/sitemap.xml`, and `/sitemap/{n}.xml`

The documents a crawler reads. `robots.txt` (`lib/robots.ts`) opens the catalogue, disallows `/api/` and the reader-only paths in `lib/reader-paths.ts`, and names the sitemap. A published page that takes a reader-only path's place is allowed again. The crawlers and paths the tenant excludes under **Settings**, read from `TenantService.GetTenantCrawlerSettings` under the `tenant:<id>:crawler-settings` tag, are written in too: each crawler as a group of its own refused every path, and each path among the reader-only ones. The sitemap (`lib/sitemap.ts`) lists every page `ListSitemapEntries` returns: a series, an episode, or a page once in each offered locale it has a translation in, and not at all when it has none, and anything else once in each locale the tenant offers, each `<url>` naming the alternates the page at that URL names itself. Every file holds the same number of entries, as many as keep the longest entry there can be within the protocol's 50,000 URLs and 50 MB, so the sitemap is one file while the catalogue fits in one, and a `sitemapindex` of `/sitemap/{n}.xml` files once it does not. `ListSitemapFileStarts` names where each file starts, so a file reads only its own entries, and the index reads none; a server of the previous release, which has no such RPC, has its files read in turn instead. An unavailable API answers 503.

### Google tag

Every page but sign-in, sign-up, the account flows a mail leads through, `/settings`, and `/pay` loads the GA4 and Tag Manager IDs the tenant enters under **Integrations** › **Google tag**, read from `TenantService.GetTenantAnalyticsSettings` under the `tenant:<id>:analytics-settings` tag. The loaders come from `https://www.googletagmanager.com`, from the tenant's server container, or from `/<gateway path>/` on the site's own origin, by the serving mode. A tenant that has set neither ID loads nothing.

The tenant's consent mode decides when the loaders run. `NOT_REQUIRED` runs them at once. `EXTERNAL` puts Consent Mode v2 defaults of `denied` in front of them for the consent tool inside the tenant's container to update. `OPT_IN` does the same, shows a banner at the end of the `(site)` chrome, and runs the loaders only after the reader accepts; the answer is kept in the `publira_web_storefront_analytics_consent` cookie (`lib/analytics-consent.ts`), and a signed-out reader's view beacon waits for it too. A browser that sends Global Privacy Control is taken as having declined.

In `GATEWAY` mode, `proxy.ts` answers `/<gateway path>/…` itself (`lib/google-tag-gateway.ts` and `lib/google-tag-gateway-proxy.ts`) before anything that reads the session. It forwards the request, path and query unchanged, to `https://<tag ID>.fps.goog` with that host as `Host`, the Tag Manager container ID being the tag ID when the tenant has one and the GA4 measurement ID otherwise, or to the tenant's server container when one is set, and streams the answer back without caching it. Only Google's first-party cookies (`_ga`, `_ga_*`, `_gid`, `_gat*`, `_gcl_*`, `_gac_*`, `_dc_gtm_*`, `FPID`, `FPLC`, `FPAU`, `FPGSID`, `FPGCL*`) travel, in either direction. `Authorization`, the forwarded headers, and every other header the module does not list stay behind, `X-Forwarded-For` names the reader's address alone, and `X-Forwarded-CountryRegion` the reader's region when the edge handed one over in that header as an ISO 3166-2 code, such as `JP-13`, and nothing otherwise. A server container is connected to only on a public address, and a redirect is passed back rather than followed. Any other path of that shape, such as one the tenant has since regenerated, is the site's 404. The loaders are requested with the path's trailing slash, so `next.config.ts` sets `skipTrailingSlashRedirect` and `proxy.ts` sends every other path that ends in `/` to the path without it with a `308`, as Next.js would.

- `PUBLIRA_TRUSTED_PROXIES` — the proxies the reader's address is read past (`@publira/utils/client-address`), the same value as on `publira server`; loopback, private, and link-local when unset. `PUBLIRA_FORWARDED_HEADER_ENABLED`, under [Request host](#request-host), decides which header the address is read from. A value that is not an address or a CIDR range fails every request to the gateway.
- `PUBLIRA_GOOGLE_TAG_GATEWAY_URL` — unset in every deployment. Replaces `https://<tag ID>.fps.goog` as the origin the gateway connects to, keeping the `Host`, which is how the E2E stack has it reach its stand-in for Google. A value that is not an absolute `http` or `https` URL fails every request to the gateway.

### Image delivery (`next/image`)

`images.loader: "custom"` / `loaderFile: "./lib/image-loader.ts"` in `next.config.ts` point `next/image` at the Manael conversion of the server's image routes. `lib/image-loader.ts` re-exports the shared loader; its specification is in [`packages/utils/README.md`](../../packages/utils/README.md). An `<Image>` whose source does not go through `/images` — a temporary `blob:` preview, for instance — is `unoptimized`.

The images of series, labels, genres, episodes, and volumes and the campaign banners are drawn by `components/eye-catch-picture.tsx` instead, from the sizes they are stored in. On a screen that matches `(dynamic-range: high)` the browser asks for them with `hdr=1`, for which [HDR renditions](../../server/README.md#hdr-renditions) says what the server answers. The pages of an episode are asked for in SDR on every screen.

### Episode viewer (Canvas)

`@publira/comic-viewer` draws the episode body on a Canvas and owns fetching, decoding, and prefetching the pages. It emits no `<img>`. [`@publira/comic-viewer-shell`](../../packages/comic-viewer-shell/README.md) is the layout around it that this app shares with `web-admin`: it also turns the episode's body images into the viewer's page list, and holds the fetch plugin, which sets the `Accept` the pages are requested with and decrypts an `X-Publira-Image-Encryption` response in the browser. What this app supplies sits under `app/[tenant_id]/[locale]/(site)/series/[series_id]/episodes/[episode_id]/`:

| File | What it holds |
| --- | --- |
| `_lib/viewer-layout.ts` | `VIEWER_HEIGHT_CLASS`, the height the reader and the body skeleton share |
| `_components/episode-comic-viewer.tsx` | The toolbar, the paging, wide-viewer, and full-screen controls, and the per-page reload |

Zooming and resetting have no on-screen control; they are the library's own gestures.

Which read supplies the pages depends on the episode's access, and so does the token their URLs carry:

| Body | Read | `t` on its image URLs |
| --- | --- | --- |
| Free | `getEpisodeDetail()` in `lib/catalog.ts` — `"use cache"`, one entry shared by every reader, revalidated after 15 minutes and expiring after an hour | A media token naming no reader: the same bytes for every reader of that episode until it rotates the next day |
| Entitled | `getEpisodeViewer()` in `lib/catalog.ts` — `"use cache: private"`, one entry per reader | A media token naming that reader, which expires 15 minutes after the read. A page refused after that is fetched again at the URL `renewEpisodeImageUrls()` in `lib/catalog.ts` reads past the cache, through the episode route's `renewEpisodePageUrlsAction` |

The shell's fetch plugin derives the decryption key from that token and its subject, the same way for both, and decrypting a free body therefore needs no session. A page whose stream cannot be reversed fails on its own and keeps the reader's reload control; the rest of the body still draws.

The server encrypts every body it serves, free and entitled alike. A page that still arrives as an ordinary image is passed through untouched, which is what answers a reader a rolling deploy is still routing to an instance it has not replaced yet. What each body is bound to on the server side, and the `Cache-Control` it keeps, is in the [server README](../../server/README.md#image-delivery-manael).

`e2e/tests/storefront.viewer-performance.spec.ts` holds the drawing budget — time to the first page, the response and the drawn page of a page turn, and a cumulative layout shift of zero — against a seeded episode served through the server's image routes. The numbers, what each one covers, and how to measure them again are in [`e2e/README.md`](../../e2e/README.md).

### Brand images

`link rel="icon"` and `link rel="apple-touch-icon"` are resolved by `lib/tenant-icon.ts`, and the header's brand mark by `lib/tenant-logo.ts`. Both read the tenant's branding variants from `getTenantSiteInfo()`, and the server delivers them (`/images/tenants/{media_id}/icon`, `/images/tenants/{media_id}/logo`).

### Browser notifications (Web Push)

A signed-in reader can be told in the browser when a new episode is published. `/settings/notifications` carries the switch that registers this browser for pushes at all, beside the notification preferences grid whose **Browser** column chooses which kinds of notification are pushed; the switch appears only where the public API answers `GetTenant` with a VAPID public key — `getTenantWebPushPublicKey()` in `lib/tenant.ts`, over [the platform's Web Push settings](../../server/README.md#web-push).

| File | What it holds |
| --- | --- |
| `lib/service-worker.ts` | The worker's entry point, which Next.js compiles and serves from `_next/static/service-worker/` |
| `lib/service-worker-handlers.ts` | `activate`, `push`, and `notificationclick`: taking control of the open tabs, what is drawn, and where a tap lands |
| `lib/browser-push.ts` | The registration, the permission prompt, the subscription, and the shape `RegisterPushDevice` is given |
| `lib/push.ts` / `lib/push-actions.ts` | `RegisterPushDevice` / `UnregisterPushDevice`, and the Server Actions the switch and sign-out call |

### Episode purchase

The checkout button on a paid episode sends the reader to the URL `StartEpisodeCheckout` answers, which is the checkout of the payment provider the tenant chose. The reader comes back to the episode with `checkout=success` or `checkout=cancelled`, which the episode says once and takes off the URL, as every page a checkout returns to does. The return opens nothing: the purchase the provider's notification records grants access to the body images. web-storefront holds no provider credentials. The return URL and the webhook are received on the tenant's public domain; each provider's setup is in the [server README](../../server/README.md#episode-purchases).

**Tip the Authors** on the page after an episode's last page starts a checkout the same way, through `StartTipCheckout`, and only for a site that takes payments and a tenant that takes tips. The reader comes back with `tip=success` or `tip=cancelled`, which the episode says once and takes off the URL; the provider's notification records the tip, which opens nothing.

`POST /api/v1/webhook/payment/<provider>` receives every payment provider's notifications and forwards the raw body and the request headers to `ProcessPaymentWebhook` with the provider id; signatures are verified only on the API server. `POST /api/v1/webhook/payment/app-store` receives App Store Server Notifications V2 and forwards the raw body to `ProcessAppStoreNotification`. `POST /api/v1/webhook/payment/google-play` receives the Google Play real-time developer notifications Cloud Pub/Sub pushes and forwards the raw body and the request headers to `ProcessGooglePlayNotification`, which verifies the push's OIDC token. These webhooks and the inbound email and mail event ones below are outside the matcher of `proxy.ts` and resolve the tenant from the host themselves (`resolveWebhookTenantId` in `lib/webhook.ts`).

### Inbound email

`POST /api/v1/webhook/email/<provider>` receives a reader's emailed reply from the tenant's inbound email provider (`sendgrid`, `resend`, `ses`, or `mime`, and `mailgun` at `/api/v1/webhook/email/mailgun/json`, the URL a Mailgun Route posts JSON to) and forwards the raw body and the request headers to `ContactService.ProcessInboundEmailWebhook` with the provider id; the token and the signature are verified only on the API server. A request the API server refuses as unauthenticated is answered 401 with a `WWW-Authenticate: Basic` challenge, which is what has SNS send the credentials in an `ses` subscription URL. How the reply is matched to its contact message is in the RPC's comment in [`contact.proto`](../../proto/publira/v1/contact.proto).

### Bounces and complaints of notification mail

`POST /api/v1/webhook/mail-events/<provider>` receives the bounces and complaints that the provider behind a tenant's own SMTP settings (`mailgun`, `sendgrid`, or `ses`) reports, and forwards the raw body and the request headers to `NotificationService.ProcessMailEventWebhook` with the provider id. The token and the signature are verified only on the API server, and a request it refuses as unauthenticated is answered 401 with a `WWW-Authenticate: Basic` challenge, for SNS as above. What a report does to the reader it names is in the [server README](../../server/README.md#bounces-and-complaints-of-notification-mail).

### Sign in with Apple, Google, and Microsoft

`/login` and `/signup` offer a button for each provider `GetTenant` answers a client ID for, and `/settings/security` lists the providers linked to the account. A button sends the reader to the provider's authorization endpoint, which posts its answer to `POST /api/v1/auth/apple/callback`, `POST /api/v1/auth/google/callback`, or `POST /api/v1/auth/microsoft/callback` on the tenant's public domain; that is the redirect URI a tenant registers with Apple's Services ID, Google's web client, and Microsoft's app registration. A first sign-in on a tenant that asks for consent to its terms continues on `/signup/continue`, and a sign-in to an account that holds an authenticator continues on `/login/two-step`, as a password sign-in does. An account without a password confirms its deletion on `/settings`, and an email change or turning two-step verification off on `/settings/security`, with a fresh sign-in through the same callback, and `/settings/security` points it to `/reset-password` to set a first password. The flow is in `lib/social-sign-in.ts`.

### Agreeing to revised terms

A signed-in reader who has not agreed to a version of the terms of service or the privacy policy that asks every reader again is sent to `/settings/agreement` from whichever page under `(site)` they open, except the pages they are asked to read and `/settings`, where the account can be deleted instead, and comes back to that page once they agree. The layout reads the reader's agreements for the page it is rendered on, and after a client-side navigation, which keeps the layout, the page asks again through `checkLegalPageAgreementAction`. A Server Action or a render that the public API refuses with `LEGAL_PAGE_AGREEMENT_REQUIRED` is sent there by `withPublicSessionReauth` in `lib/auth-session.ts`. The reads are in `lib/legal-page-agreements.ts`.

## What it covers

- Public pages (privacy policy, terms of service, and so on)
- Catalog (series, episodes, creators, labels, genres, tags)
- Announcements, including the pinned one drawn as a banner above every page
- Campaign banners, drawn at the top of the top page while their window is open
- Authentication (sign in, sign up, password reset)
- Member area (my page, settings)
