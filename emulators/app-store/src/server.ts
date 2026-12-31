/**
 * Stands in for the App Store during an E2E run: what the store signs of a
 * purchase made in the app, the calls publira server makes to confirm one, and
 * the notifications the store sends a tenant's storefront.
 *
 * `ensure_app_store_chain` in `e2e/scripts/lib.sh` keeps, in the directory
 * `PUBLIRA_E2E_APP_STORE_DIR` names, a certificate chain of the shape Apple
 * signs with: a root, an intermediate carrying the marker extension of Apple's
 * Worldwide Developer Relations CA, and a leaf carrying the receipt signer's.
 * publira server trusts that root in place of Apple's through
 * `PUBLIRA_APP_STORE_ROOT_CERT_FILE`, so what the stand-in signs with the leaf
 * verifies as the App Store's.
 *
 * A spec asks `POST /keys` for an App Store Connect API key, which the tenant
 * stores in the console, then `POST /transactions` for the transaction
 * StoreKit would hand the app once the reader paid, signed, which the spec
 * confirms as the app does. The server reads it back with
 * `GET /inApps/v1/transactions/:id` through `PUBLIRA_APP_STORE_API_URL`, under
 * a token signed with that key. `POST /notifications` signs an App Store
 * Server Notification about a transaction, a refund among them, and delivers
 * it to the URL it names.
 *
 * Every call is checked against what the stand-in issued, and everything but
 * the chain `lib.sh` keeps is in memory.
 */
import {
  X509Certificate,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

import {
  isCurrentClaims,
  signJWS,
  verifyJWS,
} from "@publira/emulator-shared/jws";
import type { TokenClaims } from "@publira/emulator-shared/jws";
import {
  answer,
  answerJSON,
  bearerOf,
  isObject,
  isString,
  portFromEnv,
  post,
  randomDigits,
  readJSON,
  refuse,
} from "@publira/emulator-shared/stand-in";

const port = portFromEnv("PUBLIRA_E2E_APP_STORE_PORT");
const directory = process.env.PUBLIRA_E2E_APP_STORE_DIR;

if (!directory) {
  throw new Error(
    "PUBLIRA_E2E_APP_STORE_DIR must name where the certificate chain is kept"
  );
}

const readPEM = (name: string): string =>
  readFileSync(path.join(directory, name), "utf-8");

/** The chain every payload carries, leaf first, as DER in Base64. */
const x5c = ["leaf.pem", "intermediate.pem", "root.pem"].map((name) =>
  new X509Certificate(readPEM(name)).raw.toString("base64")
);

const leafKey = createPrivateKey(readPEM("leaf-key.pem"));

/** An App Store Server API request token: the claims, and the bundle. */
interface RequestTokenClaims extends TokenClaims {
  bid: string;
}

const isRequestTokenClaims = (value: unknown): value is RequestTokenClaims =>
  isCurrentClaims(value) &&
  value.aud === "appstoreconnect-v1" &&
  "bid" in value &&
  isString(value.bid);

/** An App Store Connect API key the stand-in issued, by its key ID. */
const keys = new Map<string, KeyObject>();

interface Transaction {
  appAccountToken: string;
  bundleId: string;
  environment: "Production" | "Sandbox";
  productId: string;
  purchaseDate: number;
  /** Milliseconds since the epoch; when Apple refunded it, or 0. */
  revocationDate: number;
  transactionId: string;
}

const transactions = new Map<string, Transaction>();

const signPayload = <Payload>(payload: Payload): string =>
  signJWS({ alg: "ES256", x5c }, payload, leafKey);

/** What the App Store signs of a transaction, as JWSTransactionDecodedPayload. */
interface SignedTransactionPayload {
  appAccountToken: string;
  bundleId: string;
  currency: string;
  environment: Transaction["environment"];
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

const signedTransaction = (transaction: Transaction): string => {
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

  return signPayload(payload);
};

/** Issue an App Store Connect API key, its private half as the .p8 file. */
const issueKey = (response: ServerResponse): void => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });

  const keyId = randomBytes(5).toString("hex").toUpperCase();

  keys.set(keyId, publicKey);
  answerJSON(response, 200, {
    keyId,
    issuerId: randomUUID(),
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
  });
};

/** The body of `POST /transactions`, as `e2e/src/app-store.ts` sends it. */
interface TransactionRequest {
  appAccountToken: string;
  bundleId: string;
  environment?: Transaction["environment"];
  productId: string;
}

const isTransactionRequest = (body: unknown): body is TransactionRequest =>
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
const makeTransaction = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isTransactionRequest);

  if (!body) {
    refuse(response, "bundleId, productId, and appAccountToken are required");

    return;
  }

  const transaction: Transaction = {
    appAccountToken: body.appAccountToken,
    bundleId: body.bundleId,
    environment: body.environment ?? "Production",
    productId: body.productId,
    purchaseDate: Temporal.Now.instant().epochMilliseconds,
    revocationDate: 0,
    transactionId: `2${randomDigits(14)}`,
  };

  transactions.set(transaction.transactionId, transaction);
  answerJSON(response, 200, {
    signedTransaction: signedTransaction(transaction),
    transactionId: transaction.transactionId,
  });
};

/**
 * The bundle the request token of a call of the App Store Server API is for,
 * or `""` when the token does not verify under a key the stand-in issued.
 */
const bundleOf = (request: IncomingMessage): string =>
  verifyJWS(bearerOf(request), isRequestTokenClaims, (header) =>
    header.alg === "ES256" ? keys.get(header.kid ?? "") : undefined
  )?.bid ?? "";

const getTransactionInfo = (
  request: IncomingMessage,
  response: ServerResponse,
  id: string
): void => {
  const bundleId = bundleOf(request);

  if (!bundleId) {
    answer(response, 401, "text/plain", "Unauthenticated");

    return;
  }

  const transaction = transactions.get(id);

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

/** The body of `POST /notifications`, as `e2e/src/app-store.ts` sends it. */
interface NotificationRequest {
  notificationType: string;
  transactionId: string;
  url: string;
}

const isNotificationRequest = (body: unknown): body is NotificationRequest =>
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
const notify = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isNotificationRequest);
  const transaction = transactions.get(body?.transactionId ?? "");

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

  const signedPayload = signPayload({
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

/** The calls the stand-in serves at a fixed path, by method and path. */
const routes = new Map<
  string,
  (request: IncomingMessage, response: ServerResponse) => Promise<void> | void
>([
  ["GET /readyz", (_, response) => answerJSON(response, 200, { status: "ok" })],
  ["POST /keys", (_, response) => issueKey(response)],
  ["POST /transactions", makeTransaction],
  ["POST /notifications", notify],
]);

const handle = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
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

  answer(response, 404, "text/plain", "not found");
};

createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    answer(response, 500, "text/plain", String(error));
  }
}).listen(port, "127.0.0.1");
