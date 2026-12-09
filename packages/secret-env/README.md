# `@publira/secret-env`

Reads a secret a Node.js process is configured with, by the rules [`server/internal/secretenv`](../../server/internal/secretenv/secretenv.go) reads the Go processes' secrets with, so a deployment hands every process of an install its secrets the same way.

## Usage

```ts
import { readSecretEnv } from "@publira/secret-env";

const token = readSecretEnv("PUBLIRA_WEB_SERVICE_TOKEN");
```

| Export | What it does |
| --- | --- |
| `readSecretEnv(name)` | The content of the file `name` + `_FILE` names, or else `name`'s own value, without the white space around it. `""` when neither is set, and when the one set is empty. Throws when both are set or the file cannot be read, with a message that names the variables and the path and never quotes the secret |
| `SECRET_FILE_SUFFIX` | `_FILE` |

A file is read once a process and kept, as the Go processes read theirs once at startup: a changed secret takes a restart.

## Secrets read through it

| Variable | Read by |
| --- | --- |
| `PUBLIRA_AUTH_SECRET` | [`@publira/web-session`](../web-session/README.md#environment-variables), in `web-storefront`, `web-admin`, and `web-platform` |
| `PUBLIRA_REVALIDATE_TOKEN` | [`@publira/utils/revalidate`](../utils/README.md), in every app |
| `PUBLIRA_WEB_SERVICE_TOKEN` | `web-admin` |
| `PUBLIRA_PLATFORM_SERVICE_TOKEN` | `web-platform` |
| `PUBLIRA_REDIS_URL` | `web-storefront`'s rate limits |

Each app's `instrumentation.ts` reads its own at startup, so a secret given both ways, or as a file the process cannot read, fails the startup, and the app answers every request, `/livez` included, with `500` rather than serving without it.
