# web-admin Agent Guide

Conventions for `web-admin` alone.

## A Server Action checks the tenant it was given

A shared read resolves its tenant from the `[tenant_id]` segment. A Server Action cannot read that segment and is given the tenant by the client, so it awaits `verifyAdminSession(tenantId)` with that tenant before it calls a cached `*ForTenant` body directly — the service credential answers for any tenant, and without the check an Action would read another tenant's records through a field the client filled in.

## Switching the display language

The Display language switcher in the console header is `components/locale-switcher.tsx`, its Server Action is `lib/locale-action.ts`, and `components/locale-switcher-root.tsx` refreshes the route once the Action settles.

## Reorderable lists: `#components/sortable-list`

Every reorderable list is built from `#components/sortable-list`: `SortableList` around the rows, `SortableItem` for each one, and `SortableItemHandle` inside it carrying that row's own accessible name ("Reorder {$name}"). `withItemMoved` from the same module turns a drop into the next order, and returns the array it was given when the drop moved nothing.

## Every screen links to its documentation

Every `page.tsx` renders `<HelpLink>` from `#components/help-link` beside its title, after the `ConsolePage.Title` in a `ConsolePage.TitleRow`, or the `AuthScreen.Title` in an `AuthScreen.TitleRow` on a signed-out screen, naming its route as `topic` and its title as `screen`. `lib/help-topics.json` names the page under `docs/<locale>/` that covers the screen and, where the screen is one part of that page, the anchor of its heading in each locale. A screen no page covers yet gets its instructions, in every locale, in the same pull request. `pnpm help-links:check` fails on a screen without a link or a target, on a link outside the title's row, and on a target the documentation does not have.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
