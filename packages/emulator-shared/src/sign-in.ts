/**
 * What the sign-in providers' emulators share: publishing the key set publira
 * server verifies a provider's ID tokens with, and signing the ID token the
 * provider would have issued.
 */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { nowSeconds, signJWS } from "./jws.ts";
import { signingKeyFromEnv } from "./signing-key.ts";
import {
  answer,
  answerJSON,
  isObject,
  portFromEnv,
  readJSON,
  refuse,
} from "./stand-in.ts";

/** How long a token signed without an `exp` of its own stays valid. */
const TOKEN_LIFETIME_SECONDS = 600;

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
  const { privateKey, published } = signingKeyFromEnv(keyFileVariable);
  const keySet = { keys: [issuer ? { ...published, issuer } : published] };

  const handle = async (
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> => {
    switch (`${request.method} ${request.url}`) {
      case "GET /readyz": {
        answerJSON(response, 200, { status: "ok" });
        break;
      }

      case "GET /keys": {
        answerJSON(response, 200, keySet);
        break;
      }

      case "POST /id-tokens": {
        const claims = await readJSON(request, isObject);

        if (!claims) {
          refuse(response, "the claims must be a JSON object");
          break;
        }

        const now = nowSeconds();

        const token = signJWS(
          { alg: "RS256", kid: published.kid, typ: "JWT" },
          { exp: now + TOKEN_LIFETIME_SECONDS, iat: now, ...claims },
          privateKey
        );

        answer(response, 200, "text/plain", token);
        break;
      }

      default: {
        answer(response, 404, "text/plain", "not found");
      }
    }
  };

  createServer(async (request, response) => {
    try {
      await handle(request, response);
    } catch (error) {
      answer(response, 500, "text/plain", String(error));
    }
  }).listen(port, "127.0.0.1");
};
