# @publira/emulators-sign-in-provider

Stands in for the signing keys Apple, Google, and Microsoft publish, and for the maintained disposable-domain list a platform operator names.

| Call | Answers |
| --- | --- |
| `GET /keys` | The key set publira server verifies Apple's and Google's ID tokens with |
| `GET /keys/microsoft` | The same key, naming Microsoft as its issuer |
| `POST /id-tokens` | An ID token of the claims in the JSON body, signed as a provider would; it expires in ten minutes unless the claims name an `exp` |
| `GET /disposable-email-domains` | The disposable domains, one per line |

The key pair is kept in a file, so a restart signs with the key the server already fetched.

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT` | The port to listen on; `8400` in the E2E stack |
| `PUBLIRA_E2E_SIGN_IN_PROVIDER_KEY_FILE` | Where the key pair is kept; written when it does not exist |

publira server reads the key sets from the URLs `PUBLIRA_SIGN_IN_APPLE_KEYS_URL`, `PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL`, and `PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL` name. In the E2E stack, `pnpm setup:e2e:db` names the disposable-domain list in the platform policy, and `e2e/scripts/server.sh` allows its loopback address through `PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES`. Specs call it through `e2e/src/sign-in-provider.ts`.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT=8400 PUBLIRA_E2E_SIGN_IN_PROVIDER_KEY_FILE=/tmp/sign-in-provider-key.pem \
  pnpm --filter @publira/emulators-sign-in-provider start
```
