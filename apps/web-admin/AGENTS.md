# web-admin Agent Guide

Conventions for `web-admin` alone.

## A Server Action checks the tenant it was given

A shared read resolves its tenant from the `[tenant_id]` segment. A Server Action cannot read that segment and is given the tenant by the client, so it awaits `verifyAdminSession(tenantId)` with that tenant before it calls a cached `*ForTenant` body directly — the service credential answers for any tenant, and without the check an Action would read another tenant's records through a field the client filled in.

## Switching the display language

The Display language switcher in the console header is `components/locale-switcher.tsx`, its Server Action is `lib/locale-action.ts`, and `components/locale-switcher-root.tsx` refreshes the route once the Action settles.

## Reorderable lists: `#components/sortable-list`

Every reorderable list is built from `#components/sortable-list`: `SortableList` around the rows, `SortableItem` for each one, and `SortableItemHandle` inside it carrying that row's own accessible name ("Reorder {$name}"). `withItemMoved` from the same module turns a drop into the next order, and returns the array it was given when the drop moved nothing. A list that shows every record and writes their order as soon as a row is dropped is `ReorderList` from `#components/reorder-list`, given the rows and an Action that reads the order with `parseReorderForm`.

## Every screen links to its documentation

Every `page.tsx` renders `<ConsoleHelpLink>` from `#components/console-help-link` at the end of its title's row, after the `ConsolePage.Title` in a `ConsolePage.TitleRow`, or the `AuthScreen.Title` in an `AuthScreen.TitleRow` on a signed-out screen, inside a `<Suspense>` whose fallback is `<SkeletonButton size="icon" />`. Its `href` is the English page on the website that covers the screen, below `/docs/<version>`, with the anchor of the screen's heading where the screen is one part of the page (`/console/catalog/labels#creating-a-label`), and its child is the `<Message>` of the screen's title, which the link's accessible name names. `lib/help-anchors.json` gives that anchor in each translation, since a translated heading has an anchor of its own. A screen no page covers yet gets its instructions, in every locale, in the same pull request. `pnpm help-links:check` fails on a screen without a link, on a link outside the title's row, and on a page or an anchor the documentation does not have in some locale.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
