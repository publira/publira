# web-platform Agent Guide

Conventions for `web-platform` alone. The rules every app follows are in [`apps/AGENTS.md`](../AGENTS.md), and this file adds to them rather than repeating them. Keep this guide outside the `nextjs-agent-*` blocks at the end of the file: `next dev` rewrites what lies between their markers and nothing else.

## A shared read has no tenant to resolve

`web-platform` has no tenant segment, so a shared read (see [A read is private only when its answer is about the caller](../AGENTS.md#a-read-is-private-only-when-its-answer-is-about-the-caller)) is keyed on the locale and the record alone. A page read resolves the locale from the `[locale]` root parameter: `listPlatformTenants()` awaits `verifyPlatformSession()`, resolves the locale with `getLocale()`, and calls `listPlatformTenantsForLocale(locale, query)`. A Server Action and a Route Handler cannot read that parameter, so they resolve the cookie with `getPlatformLocale()` — an Action passes it into the write, and the audit-log CSV export calls `getPlatformTenantForCookieLocale()`.

No value this app reads is changed only by its own Actions, so every read signed with `withServiceHeaders()` uses `SHARED_READ_CACHE_LIFE` rather than the default cache profile.

## Switching the display language

The Display language switcher in the console header is `components/locale-switcher.tsx`, its Server Action is `lib/locale-action.ts`, and `components/locale-switcher-root.tsx` refreshes the route once the Action settles (see [Switching](../AGENTS.md#switching)).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
