/**
 * The RSA key an emulator signs its service's tokens with, and publishes the
 * public half of as a key set.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** A key of a key set, as a JWKS endpoint publishes it. */
export interface PublishedKey extends JsonWebKey {
  alg: "RS256";
  kid: string;
  use: "sig";
}

export interface SigningKey {
  privateKey: KeyObject;
  published: PublishedKey;
}

/** `privateKey`, and the public half of it as a key set names it. */
export const signingKeyOf = (privateKey: KeyObject): SigningKey => {
  const publicKey = createPublicKey(privateKey);

  return {
    privateKey,
    published: {
      ...publicKey.export({ format: "jwk" }),
      alg: "RS256",
      kid: createHash("sha256")
        .update(publicKey.export({ format: "der", type: "spki" }))
        .digest("base64url"),
      use: "sig",
    },
  };
};

/**
 * The key in the file the variable `variable` names, made when the file does
 * not exist. It is kept in a file because publira server keeps the key set it
 * fetched, so a restarted emulator has to sign with the same key.
 */
export const signingKeyFromEnv = (variable: string): SigningKey => {
  const file = process.env[variable];

  if (!file) {
    throw new Error(`${variable} must name where the signing key is kept`);
  }

  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

    writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), {
      mode: 0o600,
    });
  }

  return signingKeyOf(createPrivateKey(readFileSync(file, "utf-8")));
};
