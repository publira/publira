/**
 * Stands in for the keys Apple signs ID tokens with during an E2E run.
 *
 * publira server reads the key set from `GET /keys` through
 * `PUBLIRA_SIGN_IN_APPLE_KEYS_URL`, and a spec has `POST /id-tokens` sign the
 * ID token Apple would have issued.
 */
import { serveSignInProvider } from "@publira/emulator-shared/sign-in";

serveSignInProvider({
  keyFileVariable: "PUBLIRA_E2E_APPLE_SIGN_IN_KEY_FILE",
  portVariable: "PUBLIRA_E2E_APPLE_SIGN_IN_PORT",
});
