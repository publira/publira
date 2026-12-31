/**
 * The compact JWS the emulators sign as a service does, and verify as one
 * verifies what it is sent.
 */
import { sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";

import { isObject, isString, parseJSON } from "./stand-in.ts";

/** The header of a compact JWS an emulator signs or is sent. */
export interface JWSHeader {
  alg: "ES256" | "RS256";
  kid?: string;
  typ?: string;
  x5c?: string[];
}

const isJWSHeader = (value: unknown): value is JWSHeader =>
  isObject(value) &&
  "alg" in value &&
  (value.alg === "ES256" || value.alg === "RS256") &&
  (!("kid" in value) || isString(value.kid));

const base64url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

/** The algorithm and key options `alg` names, for node:crypto. */
const signingOf = (alg: JWSHeader["alg"], key: KeyObject) =>
  alg === "ES256"
    ? { algorithm: "sha256", key: { dsaEncoding: "ieee-p1363" as const, key } }
    : { algorithm: "RSA-SHA256", key };

/** A compact JWS of `payload` under `header`, signed with `key`. */
export const signJWS = <Payload>(
  header: JWSHeader,
  payload: Payload,
  key: KeyObject
): string => {
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signing = signingOf(header.alg, key);

  const signature = sign(
    signing.algorithm,
    Buffer.from(signingInput),
    signing.key
  );

  return `${signingInput}.${base64url(signature)}`;
};

/**
 * The claims of a compact JWS when they are what `isClaims` takes and its
 * signature verifies under the key `keyOf` names for its header and claims,
 * and `null` otherwise.
 */
export const verifyJWS = <Claims>(
  token: string,
  isClaims: (value: unknown) => value is Claims,
  keyOf: (header: JWSHeader, claims: Claims) => KeyObject | undefined
): Claims | null => {
  const [encodedHeader = "", encodedClaims = "", signature = ""] =
    token.split(".");

  const header = parseJSON(
    Buffer.from(encodedHeader, "base64url").toString(),
    isJWSHeader
  );

  const claims = parseJSON(
    Buffer.from(encodedClaims, "base64url").toString(),
    isClaims
  );

  const key = header && claims ? keyOf(header, claims) : undefined;

  if (!header || !claims || !key) {
    return null;
  }

  const signing = signingOf(header.alg, key);

  const verified = verify(
    signing.algorithm,
    Buffer.from(`${encodedHeader}.${encodedClaims}`),
    signing.key,
    Buffer.from(signature, "base64url")
  );

  return verified ? claims : null;
};

/** The time as the claims of a token carry it. */
export const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/** The claims every token an emulator is sent has to carry. */
export interface TokenClaims {
  aud: string;
  exp: number;
  iss: string;
}

/** Whether `value` is a token's claims, and the token has not expired. */
export const isCurrentClaims = (value: unknown): value is TokenClaims =>
  isObject(value) &&
  "aud" in value &&
  isString(value.aud) &&
  "iss" in value &&
  isString(value.iss) &&
  "exp" in value &&
  typeof value.exp === "number" &&
  value.exp >= nowSeconds();
