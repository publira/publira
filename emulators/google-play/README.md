# @publira/google-play-emulator

Stands in for Google Play: what it answers for a purchase made in the app, the calls publira server and the worker make to confirm one, and the notifications it sends a tenant's storefront.

| Call | Does |
| --- | --- |
| `POST /service-accounts` | Issues the key file of a service account invited to an app |
| `POST /purchases` | Answers the token of a purchase |
| `POST /notifications` | Delivers the notification of a voided purchase, as an authenticated Pub/Sub push |
| `GET /certs` | The key set the push's token is signed with |
| `POST /token`, `/androidpublisher/v3/…` | Google's token endpoint and the Google Play Developer API |

The key the push's token is signed with is kept in a file, so a restart signs with the key the server already fetched. Everything else is kept in memory.

## Variables

| Variable | Purpose |
| --- | --- |
| `PORT` | The port to listen on; `8930` in the E2E stack |
| `PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE` | Where the key of the push's token is kept; written when it does not exist |

publira server and the worker call it in place of Google Play through `PUBLIRA_GOOGLE_PLAY_API_URL` and `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`, and the server reads the key set through `PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL`. Specs call it through `e2e/src/google-play.ts`.

## Running it on its own

From the repository root:

```bash
pnpm build --filter @publira/google-play-emulator
PORT=8930 PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE=/tmp/google-play-key.pem \
  pnpm --filter @publira/google-play-emulator start
```
