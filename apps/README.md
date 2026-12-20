# apps

The web frontends. Turborepo manages one Next.js app per host.

## Apps

| App | Port | Purpose |
| --- | --- | --- |
| `web-storefront/` | 3000 | Public tenant site (catalog, authentication, member pages, static public pages) |
| `web-admin/` | 4000 | Content entry and operations console for publishers and editors |
| `web-platform/` | 4100 | Cross-tenant operations console for platform operators |
| `email-renderer/` | 8080 | ConnectRPC service that renders React Email templates into HTML and text |

## Development commands

```bash
# Start every app, including email-renderer (Turbo runs each app's dev script)
pnpm dev

# Start every app together with the Go server
pnpm dev:all

# Start one app
pnpm dev --filter @publira/web-storefront
pnpm dev --filter @publira/web-admin
pnpm dev --filter @publira/web-platform
pnpm dev --filter @publira/email-renderer
```

With a worktree profile, run `eval "$(pnpm --silent export:dev-env)"` before the usual command. `pnpm dev` of `web-storefront`, `web-admin`, and `web-platform` honors `PORT`, so each one listens on the port the profile assigned.
