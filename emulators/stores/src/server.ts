/**
 * Stands in for the App Store and Google Play during an E2E run: what each
 * store signs or answers for a purchase made in the app, the calls publira
 * server makes to confirm one, and the notifications each store sends a
 * tenant's storefront.
 *
 * `ensure_store_keys` in `e2e/scripts/lib.sh` keeps, in the directory
 * `PUBLIRA_E2E_STORES_DIR` names, a certificate chain of the shape Apple signs
 * with: a root, an intermediate carrying the marker extension of Apple's
 * Worldwide Developer Relations CA, and a leaf carrying the receipt signer's.
 * publira server trusts that root in place of Apple's through
 * `PUBLIRA_APP_STORE_ROOT_CERT_FILE`, so what the stand-in signs with the leaf
 * verifies as the App Store's. The same directory
 * keeps the RSA key the stand-in signs a Pub/Sub push's token with as Google,
 * whose public half `GET /google-play/certs` serves to the server through
 * `PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL`.
 *
 * The App Store: a spec asks `POST /app-store/keys` for an App Store Connect
 * API key, which the tenant stores in the console, then
 * `POST /app-store/transactions` for the transaction StoreKit would hand the
 * app once the reader paid, signed, which the spec confirms as the app does.
 * The server reads it back with `GET /inApps/v1/transactions/:id` through
 * `PUBLIRA_APP_STORE_API_URL`, under a token signed with that key.
 * `POST /app-store/notifications` signs an App Store Server Notification about
 * a transaction, a refund among them, and delivers it to the URL it names.
 *
 * Google Play: a spec asks `POST /google-play/service-accounts` for the key
 * file of a service account invited to an app, which the tenant stores, then
 * `POST /google-play/purchases` for the token of a purchase of a product in
 * that app, which the spec confirms as the app does. The server exchanges a
 * signed assertion for an access token at `POST /token` through
 * `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`, reads the purchase with
 * `GET .../purchases/productsv2/tokens/:token` and consumes it with
 * `POST .../purchases/products/:product/tokens/:token:consume` through
 * `PUBLIRA_GOOGLE_PLAY_API_URL`. `POST /google-play/notifications` delivers a
 * real-time developer notification about a purchase to the URL it names, as
 * a Pub/Sub push subscription authenticated as the service account would.
 *
 * Every call but the push's key set is checked against what the stand-in
 * issued, and everything but the keys `lib.sh` keeps is in memory.
 */
import {
  X509Certificate,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

import {
  answer,
  answerJSON,
  isObject,
  isString,
  parseJSON,
  portFromEnv,
  post,
  readBody,
  readJSON,
} from "@publira/emulators-shared/stand-in";

const port = portFromEnv("PUBLIRA_E2E_STORES_PORT");
const origin = `http://127.0.0.1:${port}`;

const directory = process.env.PUBLIRA_E2E_STORES_DIR;

if (!directory) {
  throw new Error(
    "PUBLIRA_E2E_STORES_DIR must name where the stores' keys are kept"
  );
}

const readPEM = (name: string): string =>
  readFileSync(path.join(directory, name), "utf-8");

/** The chain every App Store payload carries, leaf first, as DER in Base64. */
const x5c = ["leaf.pem", "intermediate.pem", "root.pem"].map((name) =>
  new X509Certificate(readPEM(name)).raw.toString("base64")
);

const appStoreKey = createPrivateKey(readPEM("leaf-key.pem"));
const pushKey = createPrivateKey(readPEM("push-key.pem"));

/** The id Google names the push key by. */
const PUSH_KEY_ID = "e2e-stores-push";

/** Where Pub/Sub's tokens say they were issued, as Google's do. */
const GOOGLE_ISSUER = "https://accounts.google.com";

/** The header of a compact JWS the stores sign or are sent. */
interface JWSHeader {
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

/** The algorithm and key options `header.alg` names, for node:crypto. */
const signingOf = (alg: JWSHeader["alg"], key: KeyObject) =>
  alg === "ES256"
    ? { algorithm: "sha256", key: { dsaEncoding: "ieee-p1363" as const, key } }
    : { algorithm: "RSA-SHA256", key };

/** A compact JWS of `payload` under `header`, signed with `key`. */
const signJWS = <Payload>(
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
const verifyJWS = <Claims>(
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

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/** The claims every token the stand-in is sent has to carry. */
interface TokenClaims {
  aud: string;
  exp: number;
  iss: string;
}

/** Whether `value` is a token's claims, and the token has not expired. */
const isCurrentClaims = (value: unknown): value is TokenClaims =>
  isObject(value) &&
  "aud" in value &&
  isString(value.aud) &&
  "iss" in value &&
  isString(value.iss) &&
  "exp" in value &&
  typeof value.exp === "number" &&
  value.exp >= nowSeconds();

/** An App Store Server API request token: the claims, and the bundle. */
interface AppStoreTokenClaims extends TokenClaims {
  bid: string;
}

const isAppStoreTokenClaims = (value: unknown): value is AppStoreTokenClaims =>
  isCurrentClaims(value) &&
  value.aud === "appstoreconnect-v1" &&
  "bid" in value &&
  isString(value.bid);

/** A service account's assertion, for the token endpoint at this origin. */
const isAssertionClaims = (value: unknown): value is TokenClaims =>
  isCurrentClaims(value) && value.aud === `${origin}/token`;

const bearerOf = (request: IncomingMessage): string =>
  /^Bearer (?<token>\S+)$/u.exec(request.headers.authorization ?? "")?.groups
    ?.token ?? "";

const randomDigits = (length: number): string =>
  Array.from(randomBytes(length), (byte) => String(byte % 10)).join("");

/** Refuse a request whose body is not what the call takes. */
const refuse = (response: ServerResponse, requirement: string): void =>
  answerJSON(response, 400, { error: requirement });

// The App Store.

/** An App Store Connect API key the stand-in issued, by its key ID. */
const appStoreKeys = new Map<string, KeyObject>();

interface AppStoreTransaction {
  appAccountToken: string;
  bundleId: string;
  environment: "Production" | "Sandbox";
  productId: string;
  purchaseDate: number;
  /** Milliseconds since the epoch; when Apple refunded it, or 0. */
  revocationDate: number;
  transactionId: string;
}

const appStoreTransactions = new Map<string, AppStoreTransaction>();

const signAppStore = <Payload>(payload: Payload): string =>
  signJWS({ alg: "ES256", x5c }, payload, appStoreKey);

/** What the App Store signs of a transaction, as JWSTransactionDecodedPayload. */
interface SignedTransactionPayload {
  appAccountToken: string;
  bundleId: string;
  currency: string;
  environment: AppStoreTransaction["environment"];
  inAppOwnershipType: "PURCHASED";
  originalTransactionId: string;
  productId: string;
  purchaseDate: number;
  quantity: number;
  revocationDate?: number;
  revocationReason?: number;
  signedDate: number;
  transactionId: string;
  type: "Consumable";
}

const signedTransaction = (transaction: AppStoreTransaction): string => {
  const payload: SignedTransactionPayload = {
    appAccountToken: transaction.appAccountToken,
    bundleId: transaction.bundleId,
    currency: "JPY",
    environment: transaction.environment,
    inAppOwnershipType: "PURCHASED",
    originalTransactionId: transaction.transactionId,
    productId: transaction.productId,
    purchaseDate: transaction.purchaseDate,
    quantity: 1,
    signedDate: Temporal.Now.instant().epochMilliseconds,
    transactionId: transaction.transactionId,
    type: "Consumable",
  };

  if (transaction.revocationDate !== 0) {
    payload.revocationDate = transaction.revocationDate;
    payload.revocationReason = 0;
  }

  return signAppStore(payload);
};

/** Issue an App Store Connect API key, its private half as the .p8 file. */
const issueAppStoreKey = (response: ServerResponse): void => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });

  const keyId = randomBytes(5).toString("hex").toUpperCase();

  appStoreKeys.set(keyId, publicKey);
  answerJSON(response, 200, {
    keyId,
    issuerId: randomUUID(),
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
  });
};

/** The body of `POST /app-store/transactions`, as `e2e/src/stores.ts` sends it. */
interface AppStoreTransactionRequest {
  appAccountToken: string;
  bundleId: string;
  environment?: AppStoreTransaction["environment"];
  productId: string;
}

const isAppStoreTransactionRequest = (
  body: unknown
): body is AppStoreTransactionRequest =>
  isObject(body) &&
  "appAccountToken" in body &&
  isString(body.appAccountToken) &&
  "bundleId" in body &&
  isString(body.bundleId) &&
  "productId" in body &&
  isString(body.productId) &&
  (!("environment" in body) ||
    body.environment === "Production" ||
    body.environment === "Sandbox");

/** The transaction StoreKit hands the app once the reader has paid. */
const makeAppStoreTransaction = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isAppStoreTransactionRequest);

  if (!body) {
    refuse(response, "bundleId, productId, and appAccountToken are required");

    return;
  }

  const transaction: AppStoreTransaction = {
    appAccountToken: body.appAccountToken,
    bundleId: body.bundleId,
    environment: body.environment ?? "Production",
    productId: body.productId,
    purchaseDate: Temporal.Now.instant().epochMilliseconds,
    revocationDate: 0,
    transactionId: `2${randomDigits(14)}`,
  };

  appStoreTransactions.set(transaction.transactionId, transaction);
  answerJSON(response, 200, {
    signedTransaction: signedTransaction(transaction),
    transactionId: transaction.transactionId,
  });
};

/**
 * The bundle the request token of a call of the App Store Server API is for,
 * or `""` when the token does not verify under a key the stand-in issued.
 */
const appStoreBundleOf = (request: IncomingMessage): string =>
  verifyJWS(bearerOf(request), isAppStoreTokenClaims, (header) =>
    header.alg === "ES256" ? appStoreKeys.get(header.kid ?? "") : undefined
  )?.bid ?? "";

const getTransactionInfo = (
  request: IncomingMessage,
  response: ServerResponse,
  id: string
): void => {
  const bundleId = appStoreBundleOf(request);

  if (!bundleId) {
    answer(response, 401, "text/plain", "Unauthenticated");

    return;
  }

  const transaction = appStoreTransactions.get(id);

  if (transaction?.bundleId !== bundleId) {
    answerJSON(response, 404, {
      errorCode: 4_040_010,
      errorMessage: "Transaction id not found.",
    });

    return;
  }

  answerJSON(response, 200, {
    signedTransactionInfo: signedTransaction(transaction),
  });
};

/** The body of `POST /app-store/notifications`, as `e2e/src/stores.ts` sends it. */
interface AppStoreNotificationRequest {
  notificationType: string;
  transactionId: string;
  url: string;
}

const isAppStoreNotificationRequest = (
  body: unknown
): body is AppStoreNotificationRequest =>
  isObject(body) &&
  "notificationType" in body &&
  isString(body.notificationType) &&
  "transactionId" in body &&
  isString(body.transactionId) &&
  "url" in body &&
  isString(body.url);

/**
 * Sign a notification of `notificationType` about a transaction and deliver
 * it to `url`, answering what the storefront answered. A `REFUND` revokes the
 * transaction first, as Apple's does.
 */
const notifyAppStore = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isAppStoreNotificationRequest);
  const transaction = appStoreTransactions.get(body?.transactionId ?? "");

  if (!body || !transaction) {
    refuse(
      response,
      "a known transactionId, url, and notificationType are required"
    );

    return;
  }

  if (body.notificationType === "REFUND") {
    transaction.revocationDate = Temporal.Now.instant().epochMilliseconds;
  }

  const signedPayload = signAppStore({
    data: {
      bundleId: transaction.bundleId,
      environment: transaction.environment,
      signedTransactionInfo: signedTransaction(transaction),
    },
    notificationType: body.notificationType,
    notificationUUID: randomUUID(),
    signedDate: Temporal.Now.instant().epochMilliseconds,
    version: "2.0",
  });

  answerJSON(
    response,
    200,
    await post(body.url, JSON.stringify({ signedPayload }))
  );
};

// Google Play.

interface ServiceAccount {
  key: KeyObject;
  packageName: string;
}

/** The service accounts the stand-in issued, by email. */
const serviceAccounts = new Map<string, ServiceAccount>();

/** The service account each access token was issued to. */
const accessTokens = new Map<string, string>();

interface PlayPurchase {
  consumed: boolean;
  obfuscatedExternalAccountId: string;
  orderId: string;
  packageName: string;
  productId: string;
}

/** Purchases by purchase token. */
const playPurchases = new Map<string, PlayPurchase>();

/** The body of `POST /google-play/service-accounts`. */
interface ServiceAccountRequest {
  packageName: string;
}

const isServiceAccountRequest = (
  body: unknown
): body is ServiceAccountRequest =>
  isObject(body) && "packageName" in body && isString(body.packageName);

/** Issue the key file of a service account invited to the app `packageName`. */
const issueServiceAccount = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isServiceAccountRequest);

  if (!body) {
    refuse(response, "packageName is required");

    return;
  }

  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const id = randomBytes(6).toString("hex");
  const clientEmail = `play-${id}@e2e-stores.iam.gserviceaccount.com`;

  serviceAccounts.set(clientEmail, {
    key: publicKey,
    packageName: body.packageName,
  });
  answerJSON(response, 200, {
    auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    client_email: clientEmail,
    client_id: randomDigits(21),
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
    private_key_id: randomBytes(20).toString("hex"),
    project_id: "e2e-stores",
    token_uri: "https://oauth2.googleapis.com/token",
    type: "service_account",
  });
};

/** Exchange a service account's signed assertion for an access token. */
const issueAccessToken = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));

  const claims = verifyJWS(
    form.get("assertion") ?? "",
    isAssertionClaims,
    (header, { iss }) =>
      header.alg === "RS256" ? serviceAccounts.get(iss)?.key : undefined
  );

  if (
    form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer" ||
    !claims
  ) {
    answerJSON(response, 400, { error: "invalid_grant" });

    return;
  }

  const accessToken = `ya29.${randomBytes(24).toString("base64url")}`;
  accessTokens.set(accessToken, claims.iss);
  answerJSON(response, 200, {
    access_token: accessToken,
    expires_in: 3600,
    token_type: "Bearer",
  });
};

/** The body of `POST /google-play/purchases`, as `e2e/src/stores.ts` sends it. */
interface PlayPurchaseRequest {
  obfuscatedExternalAccountId: string;
  packageName: string;
  productId: string;
}

const isPlayPurchaseRequest = (body: unknown): body is PlayPurchaseRequest =>
  isObject(body) &&
  "obfuscatedExternalAccountId" in body &&
  isString(body.obfuscatedExternalAccountId) &&
  "packageName" in body &&
  isString(body.packageName) &&
  "productId" in body &&
  isString(body.productId);

/** The token of a purchase of `productId` in `packageName`. */
const makePlayPurchase = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isPlayPurchaseRequest);

  if (!body) {
    refuse(
      response,
      "packageName, productId, and obfuscatedExternalAccountId are required"
    );

    return;
  }

  const purchaseToken = randomBytes(32).toString("base64url");

  playPurchases.set(purchaseToken, {
    consumed: false,
    obfuscatedExternalAccountId: body.obfuscatedExternalAccountId,
    orderId: `GPA.${randomDigits(4)}-${randomDigits(4)}-${randomDigits(4)}-${randomDigits(5)}`,
    packageName: body.packageName,
    productId: body.productId,
  });
  answerJSON(response, 200, { purchaseToken });
};

/**
 * The purchase a call of the Developer API names, once its access token is
 * one of a service account invited to the purchase's app; the call is
 * answered and `null` returned otherwise.
 */
const playPurchaseOf = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  token: string
): PlayPurchase | null => {
  const account = serviceAccounts.get(
    accessTokens.get(bearerOf(request)) ?? ""
  );

  if (!account) {
    answerJSON(response, 401, {
      error: { code: 401, status: "UNAUTHENTICATED" },
    });

    return null;
  }

  if (account.packageName !== packageName) {
    answerJSON(response, 403, {
      error: { code: 403, status: "PERMISSION_DENIED" },
    });

    return null;
  }

  const purchase = playPurchases.get(token);

  if (purchase?.packageName !== packageName) {
    answerJSON(response, 404, { error: { code: 404, status: "NOT_FOUND" } });

    return null;
  }

  return purchase;
};

const getPlayPurchase = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  token: string
): void => {
  const purchase = playPurchaseOf(request, response, packageName, token);

  if (!purchase) {
    return;
  }

  answerJSON(response, 200, {
    acknowledgementState: purchase.consumed
      ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
      : "ACKNOWLEDGEMENT_STATE_PENDING",
    kind: "androidpublisher#productPurchaseV2",
    obfuscatedExternalAccountId: purchase.obfuscatedExternalAccountId,
    orderId: purchase.orderId,
    productLineItem: [{ productId: purchase.productId }],
    purchaseCompletionTime: Temporal.Now.instant().toString(),
    purchaseStateContext: { purchaseState: "PURCHASED" },
  });
};

const consumePlayPurchase = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  productId: string,
  token: string
): void => {
  const purchase = playPurchaseOf(request, response, packageName, token);

  if (!purchase) {
    return;
  }

  if (purchase.productId !== productId) {
    answerJSON(response, 404, { error: { code: 404, status: "NOT_FOUND" } });

    return;
  }

  purchase.consumed = true;
  answerJSON(response, 200, {});
};

/** The key set Google signs a push's token with, as JWKS. */
const pushCerts = (response: ServerResponse): void => {
  const jwk = createPublicKey(pushKey).export({ format: "jwk" });

  response.writeHead(200, {
    "cache-control": "public, max-age=3600",
    "content-type": "application/json",
  });
  response.end(
    JSON.stringify({
      keys: [{ ...jwk, alg: "RS256", kid: PUSH_KEY_ID, use: "sig" }],
    })
  );
};

/** The body of `POST /google-play/notifications`, as `e2e/src/stores.ts` sends it. */
interface PlayNotificationRequest {
  purchaseToken: string;
  serviceAccountEmail: string;
  url: string;
}

const isPlayNotificationRequest = (
  body: unknown
): body is PlayNotificationRequest =>
  isObject(body) &&
  "purchaseToken" in body &&
  isString(body.purchaseToken) &&
  "serviceAccountEmail" in body &&
  isString(body.serviceAccountEmail) &&
  "url" in body &&
  isString(body.url);

/**
 * Deliver a real-time developer notification that a purchase was voided to
 * `url`, as a push subscription authenticated as the service account
 * `serviceAccountEmail` posts one: the Pub/Sub message, and a token Google
 * signed for that account with `url` as its audience.
 */
const notifyGooglePlay = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isPlayNotificationRequest);
  const purchase = playPurchases.get(body?.purchaseToken ?? "");

  if (!body || !purchase) {
    refuse(
      response,
      "a known purchaseToken, url, and serviceAccountEmail are required"
    );

    return;
  }

  const now = nowSeconds();

  const token = signJWS(
    { alg: "RS256", kid: PUSH_KEY_ID, typ: "JWT" },
    {
      aud: body.url,
      email: body.serviceAccountEmail,
      email_verified: true,
      exp: now + 3600,
      iat: now,
      iss: GOOGLE_ISSUER,
      sub: randomDigits(21),
    },
    pushKey
  );

  const notification = {
    eventTimeMillis: String(Temporal.Now.instant().epochMilliseconds),
    packageName: purchase.packageName,
    version: "1.0",
    voidedPurchaseNotification: {
      orderId: purchase.orderId,
      productType: 2,
      purchaseToken: body.purchaseToken,
      refundType: 1,
    },
  };

  const messageId = randomDigits(16);

  const delivered = await post(
    body.url,
    JSON.stringify({
      message: {
        messageId,
        data: Buffer.from(JSON.stringify(notification)).toString("base64"),
        publishTime: Temporal.Now.instant().toString(),
      },
      subscription: "projects/e2e-stores/subscriptions/play-notifications",
    }),
    { authorization: `Bearer ${token}` }
  );

  answerJSON(response, 200, delivered);
};

/** The calls the stand-in serves at a fixed path, by method and path. */
const routes = new Map<
  string,
  (request: IncomingMessage, response: ServerResponse) => Promise<void> | void
>([
  ["GET /readyz", (_, response) => answerJSON(response, 200, { status: "ok" })],
  ["POST /app-store/keys", (_, response) => issueAppStoreKey(response)],
  ["POST /app-store/transactions", makeAppStoreTransaction],
  ["POST /app-store/notifications", notifyAppStore],
  ["POST /google-play/service-accounts", issueServiceAccount],
  ["POST /google-play/purchases", makePlayPurchase],
  ["POST /google-play/notifications", notifyGooglePlay],
  ["GET /google-play/certs", (_, response) => pushCerts(response)],
  ["POST /token", issueAccessToken],
]);

const handle = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const { pathname } = new URL(request.url ?? "/", origin);
  const route = `${request.method} ${pathname}`;
  const fixed = routes.get(route);

  if (fixed) {
    await fixed(request, response);

    return;
  }

  const transaction = /^GET \/inApps\/v1\/transactions\/(?<id>[^/]+)$/u.exec(
    route
  )?.groups?.id;

  if (transaction) {
    getTransactionInfo(request, response, transaction);

    return;
  }

  const read =
    /^GET \/androidpublisher\/v3\/applications\/(?<app>[^/]+)\/purchases\/productsv2\/tokens\/(?<token>[^/]+)$/u.exec(
      route
    )?.groups;

  if (read?.app && read.token) {
    getPlayPurchase(
      request,
      response,
      decodeURIComponent(read.app),
      decodeURIComponent(read.token)
    );

    return;
  }

  const consume =
    /^POST \/androidpublisher\/v3\/applications\/(?<app>[^/]+)\/purchases\/products\/(?<product>[^/]+)\/tokens\/(?<token>[^/]+):consume$/u.exec(
      route
    )?.groups;

  if (consume?.app && consume.product && consume.token) {
    consumePlayPurchase(
      request,
      response,
      decodeURIComponent(consume.app),
      decodeURIComponent(consume.product),
      decodeURIComponent(consume.token)
    );

    return;
  }

  answer(response, 404, "text/plain", "not found");
};

createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    answer(response, 500, "text/plain", String(error));
  }
}).listen(port, "127.0.0.1");
