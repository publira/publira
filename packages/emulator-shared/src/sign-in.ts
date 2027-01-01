/**
 * What the sign-in providers' emulators share: publishing the key set publira
 * server verifies a provider's ID tokens with, and signing the ID token the
 * provider would have issued.
 */
import { serve } from "@hono/node-server";

import { nowSeconds, signJWS } from "./jws.ts";
import { signingKeyFromEnv } from "./signing-key.ts";
import type { SigningKey } from "./signing-key.ts";
import { isObject, parseJSON, portFromEnv, standIn } from "./stand-in.ts";

/** How long a token signed without an `exp` of its own stays valid. */
const TOKEN_LIFETIME_SECONDS = 600;

/**
 * The key set and the ID tokens of a provider that signs with `signingKey`
 * and names `issuer` on its keys as the issuer they sign for, if any.
 */
export const createSignInApp = (
  { privateKey, published }: SigningKey,
  issuer?: string
) => {
  const keySet = { keys: [issuer ? { ...published, issuer } : published] };

  return standIn()
    .get("/keys", (c) => c.json(keySet))
    .post("/id-tokens", async (c) => {
      const claims = parseJSON(await c.req.text(), isObject);

      if (!claims) {
        return c.json({ error: "the claims must be a JSON object" }, 400);
      }

      const now = nowSeconds();

      return c.text(
        signJWS(
          { alg: "RS256", kid: published.kid, typ: "JWT" },
          { exp: now + TOKEN_LIFETIME_SECONDS, iat: now, ...claims },
          privateKey
        )
      );
    });
};

export interface SignInProvider {
  /** What the provider names on its keys as the issuer they sign for. */
  issuer?: string;
  /** The variable that names the file the provider's key is kept in. */
  keyFileVariable: string;
  /** The variable that names the port to listen on. */
  portVariable: string;
}

/** Serve the key set and the ID tokens of the provider described. */
export const serveSignInProvider = ({
  issuer,
  keyFileVariable,
  portVariable,
}: SignInProvider): void => {
  const port = portFromEnv(portVariable);
  const app = createSignInApp(signingKeyFromEnv(keyFileVariable), issuer);

  serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
};
