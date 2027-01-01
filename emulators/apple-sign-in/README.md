# @publira/apple-sign-in-emulator

Stands in for the keys Apple signs ID tokens with. The authorization endpoint is played by the spec, in `e2e/src/apple-sign-in.ts`.

| Call | Answers |
| --- | --- |
| `GET /keys` | The key set publira server verifies Apple's ID tokens with |
| `POST /id-tokens` | An ID token of the claims in the JSON body, signed as Apple would; it expires in ten minutes unless the claims name an `exp` |

The key is this emulator's own, so a token another provider's emulator signed does not verify as Apple's. It is kept in a file, so a restart signs with the key the server already fetched.

## Variables

| Variable | Purpose |
| --- | --- |
| `PORT` | The port to listen on; `8410` in the E2E stack |
| `PUBLIRA_E2E_APPLE_SIGN_IN_KEY_FILE` | Where the key is kept; written when it does not exist |

publira server reads the key set from the URL `PUBLIRA_SIGN_IN_APPLE_KEYS_URL` names.

## Running it on its own

From the repository root:

```bash
pnpm build --filter @publira/apple-sign-in-emulator
PORT=8410 PUBLIRA_E2E_APPLE_SIGN_IN_KEY_FILE=/tmp/apple-sign-in-key.pem \
  pnpm --filter @publira/apple-sign-in-emulator start
```
