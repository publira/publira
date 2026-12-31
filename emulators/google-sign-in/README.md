# @publira/google-sign-in-emulator

Stands in for the keys Google signs ID tokens with. The authorization endpoint is played by the spec, in `e2e/src/google-sign-in.ts`.

| Call | Answers |
| --- | --- |
| `GET /keys` | The key set publira server verifies Google's ID tokens with |
| `POST /id-tokens` | An ID token of the claims in the JSON body, signed as Google would; it expires in ten minutes unless the claims name an `exp` |

The key is this emulator's own, so a token another provider's emulator signed does not verify as Google's. It is kept in a file, so a restart signs with the key the server already fetched.

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT` | The port to listen on; `8410` in the E2E stack |
| `PUBLIRA_E2E_GOOGLE_SIGN_IN_KEY_FILE` | Where the key is kept; written when it does not exist |

publira server reads the key set from the URL `PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL` names.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT=8410 PUBLIRA_E2E_GOOGLE_SIGN_IN_KEY_FILE=/tmp/google-sign-in-key.pem \
  pnpm --filter @publira/google-sign-in-emulator start
```
