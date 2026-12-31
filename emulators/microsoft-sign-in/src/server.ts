/**
 * Stands in for the keys Microsoft signs ID tokens with during an E2E run.
 *
 * publira server reads the key set from `GET /keys` through
 * `PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL`, and a spec has `POST /id-tokens` sign
 * the ID token Microsoft would have issued. Microsoft names on each key the
 * issuer whose tokens it signs, here any directory's.
 */
import { serveSignInProvider } from "@publira/emulator-shared/sign-in";

serveSignInProvider({
  issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
  keyFileVariable: "PUBLIRA_E2E_MICROSOFT_SIGN_IN_KEY_FILE",
  portVariable: "PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT",
});
