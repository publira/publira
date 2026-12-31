# @publira/microsoft-sign-in-emulator

Stands in for the keys Microsoft signs ID tokens with. The authorization endpoint is played by the spec, in `e2e/src/microsoft-sign-in.ts`.

| Call | Answers |
| --- | --- |
| `GET /keys` | The key set publira server verifies Microsoft's ID tokens with, naming on its key the issuer it signs for |
| `POST /id-tokens` | An ID token of the claims in the JSON body, signed as Microsoft would; it expires in ten minutes unless the claims name an `exp` |

The key is this emulator's own, so a token another provider's emulator signed does not verify as Microsoft's. It is kept in a file, so a restart signs with the key the server already fetched.

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT` | The port to listen on; `8420` in the E2E stack |
| `PUBLIRA_E2E_MICROSOFT_SIGN_IN_KEY_FILE` | Where the key is kept; written when it does not exist |

publira server reads the key set from the URL `PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL` names.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT=8420 PUBLIRA_E2E_MICROSOFT_SIGN_IN_KEY_FILE=/tmp/microsoft-sign-in-key.pem \
  pnpm --filter @publira/microsoft-sign-in-emulator start
```
