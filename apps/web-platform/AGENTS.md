# web-platform Agent Guide

Conventions for `web-platform` alone.

## A shared read has no tenant to resolve

`web-platform` has no tenant segment, so a shared read is keyed on the locale and the record alone. A page read resolves the locale from the `[locale]` root parameter: `listPlatformTenants()` awaits `verifyPlatformSession()`, resolves the locale with `getLocale()`, and calls `listPlatformTenantsForLocale(locale, query)`. A Server Action and a Route Handler cannot read that parameter, so they resolve the cookie with `getPlatformLocale()` — an Action passes it into the write, and the audit-log CSV export calls `getPlatformTenantForCookieLocale()`.

No value this app reads is changed only by its own Actions, so every cached read signed with `withServiceHeaders()` uses `SHARED_READ_CACHE_LIFE` rather than the default cache profile. The first visit after a quiet spell is still shown an entry up to an hour old, so a read whose stale answer would have the operator repeat something is not cached at all: `listPlatformTenantMembers()` and `listPlatformTenantAdminInvitations()` call the API on every request, since an accepted invitation shown as pending invites a resend.

## Switching the display language

The Display language switcher in the console header is `components/locale-switcher.tsx`, its Server Action is `lib/locale-action.ts`, and `components/locale-switcher-root.tsx` refreshes the route once the Action settles.

## Every screen links to its documentation

Every `page.tsx` renders `<ConsoleHelpLink>` from `#components/console-help-link` at the end of its title's row, after the `ConsolePage.Title` in a `ConsolePage.TitleRow`, or the `AuthScreen.Title` in an `AuthScreen.TitleRow` on a signed-out screen, inside a `<Suspense>` whose fallback is `<SkeletonButton size="icon" />`. Its `href` is the English page on the website that covers the screen, below `/docs/<version>`, with the anchor of the screen's heading where the screen is one part of the page (`/operations/tenants#creating-a-tenant`), and its child is the `<Message>` of the screen's title, or of the tagline that names a signed-out screen. `lib/help-anchors.json` gives that anchor in each translation, since a translated heading has an anchor of its own. The link follows the Help policy saved in the platform's settings, and shows nothing before setup, when the policy cannot be read, or when it turns Help off. A screen no page covers yet gets its instructions, in every locale, in the same pull request. `pnpm help-links:check` fails on a screen without a link, on a link outside the title's row, and on a page or an anchor the documentation does not have in some locale.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
