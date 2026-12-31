/**
 * Stands in for the keys Google signs ID tokens with during an E2E run.
 *
 * publira server reads the key set from `GET /keys` through
 * `PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL`, and a spec has `POST /id-tokens` sign the
 * ID token Google would have issued.
 */
import { serveSignInProvider } from "@publira/emulator-shared/sign-in";

serveSignInProvider({
  keyFileVariable: "PUBLIRA_E2E_GOOGLE_SIGN_IN_KEY_FILE",
  portVariable: "PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT",
});
