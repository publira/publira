# email-renderer

A Node.js ConnectRPC service that serves `EmailRendererService.RenderEmail` and turns the templates of `@publira/email-templates` into HTML. The subject line and the plain-text alternative of the same mail are composed from `locales/*.json` by the server that sends it, and this service does not send anything over SMTP.

## Running it

```bash
pnpm dev --filter @publira/email-renderer
```

It listens on `0.0.0.0:8080` by default. `PORT` changes the port and `PUBLIRA_EMAIL_RENDERER_HOST` the bind address. In production, run `pnpm build --filter @publira/email-renderer` first and then `pnpm --filter @publira/email-renderer start`; `start` is not a turbo task, so it is the one script here invoked on the package directly.

## RPC

`publira.email.v1.EmailRendererService/RenderEmail` takes `template`, `locale`, `data`, and `time_zone`, and returns `html`.

- `time_zone` is an IANA time zone name. Always pass the display time zone resolved for the tenant.
- An unknown template ID, invalid data, or a `locale` the build does not serve returns `invalid_argument`; nothing falls back to another locale.

`GET /livez` always returns `200 ok`. `GET /readyz` has no dependency to check, so it returns `200` with `{ "status": "ok", "checks": {} }`.

## Production image

Build [`infra/docker/node/Dockerfile`](../../infra/docker/node/Dockerfile), the Dockerfile for long-running Node.js services, with the repository root as the build context.

```bash
PUBLIRA_DOCKER_APP=email-renderer PUBLIRA_DOCKER_PORT=8080 pnpm build:docker:node
PUBLIRA_DOCKER_APP=email-renderer PUBLIRA_DOCKER_PORT=8080 pnpm smoke:docker:node
```

The image runs as the distroless nonroot user and listens on `0.0.0.0` and `PORT` (8080) unless `PUBLIRA_EMAIL_RENDERER_HOST` says otherwise. It carries no shell, so it declares no `HEALTHCHECK`; configure the HTTP probes for `/livez` and `/readyz` in the orchestrator instead. For how the image is built, see [`infra/docker/README.md`](../../infra/docker/README.md).
