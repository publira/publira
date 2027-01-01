# @publira/google-tag-gateway-emulator

Stands in for Google's tag gateway, `https://<tag ID>.fps.goog`, so that no reader's request reaches Google.

| Call | Answers |
| --- | --- |
| A path ending in `/` | A loader that marks the page with the tag it loaded and sends one hit back through the same path |
| `…/g/collect` | A hit: `204` with two of Google's first-party cookies, beside a cookie and a `Clear-Site-Data` the storefront must not pass on |
| `…/healthy` | `ok` |
| `GET /__e2e/requests` | Every request the storefront forwarded, oldest first |
| `DELETE /__e2e/requests` | Forgets them |

## Variables

| Variable | Purpose                                        |
| -------- | ---------------------------------------------- |
| `PORT`   | The port to listen on; `8600` in the E2E stack |

web-storefront forwards a tenant's gateway path to it in place of Google through `PUBLIRA_GOOGLE_TAG_GATEWAY_URL`. Specs call it through `e2e/src/google-tag-gateway.ts`.

## Running it on its own

From the repository root:

```bash
pnpm build --filter @publira/google-tag-gateway-emulator
PORT=8600 pnpm --filter @publira/google-tag-gateway-emulator start
```
