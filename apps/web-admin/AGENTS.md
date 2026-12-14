# web-admin Agent Guide

Conventions for `web-admin` alone. The rules every app follows are in [`apps/AGENTS.md`](../AGENTS.md), and this file adds to them rather than repeating them. Keep this guide outside the `nextjs-agent-*` blocks at the end of the file: `next dev` rewrites what lies between their markers and nothing else.

## A Server Action checks the tenant it was given

A shared read resolves its tenant from the `[tenant_id]` segment (see [A read is private only when its answer is about the caller](../AGENTS.md#a-read-is-private-only-when-its-answer-is-about-the-caller)). A Server Action cannot read that segment and is given the tenant by the client, so it awaits `verifyAdminSession(tenantId)` with that tenant before it calls a cached `*ForTenant` body directly — the service credential answers for any tenant, and without the check an Action would read another tenant's records through a field the client filled in.

## Switching the display language

The Display language switcher in the console header is `components/locale-switcher.tsx`, its Server Action is `lib/locale-action.ts`, and `components/locale-switcher-root.tsx` refreshes the route once the Action settles (see [Switching](../AGENTS.md#switching)).

## Reorderable lists: `#components/sortable-list`

Every reorderable list (see [Reorderable lists](../AGENTS.md#reorderable-lists-dnd-kit-dragged-by-a-handle)) is built from `#components/sortable-list`: `SortableList` around the rows, `SortableItem` for each one, and `SortableItemHandle` inside it carrying that row's own accessible name ("Reorder {$name}"). `withItemMoved` from the same module turns a drop into the next order, and returns the array it was given when the drop moved nothing.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
