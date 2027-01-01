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
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import type { KeyObject } from "node:crypto";

import {
  isCurrentClaims,
  signJWS,
  verifyJWS,
} from "@publira/emulator-shared/jws";
import type { TokenClaims } from "@publira/emulator-shared/jws";
import {
  bearerOf,
  isObject,
  isString,
  parseJSON,
  post,
  randomDigits,
  standIn,
} from "@publira/emulator-shared/stand-in";

/** What the App Store signs with. */
export interface Signer {
  key: KeyObject;
  /** The chain every payload carries, leaf first, as DER in Base64. */
  x5c: string[];
}

/** An App Store Server API request token: the claims, and the bundle. */
interface RequestTokenClaims extends TokenClaims {
  bid: string;
}

const isRequestTokenClaims = (value: unknown): value is RequestTokenClaims =>
  isCurrentClaims(value) &&
  value.aud === "appstoreconnect-v1" &&
  "bid" in value &&
  isString(value.bid);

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

const transactionPayload = (
  transaction: Transaction
): SignedTransactionPayload => {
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

  return payload;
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

/** A stand-in that signs with `signer` and holds nothing yet. */
export const createApp = ({ key, x5c }: Signer) => {
  /** The App Store Connect API keys the stand-in issued, by key ID. */
  const keys = new Map<string, KeyObject>();

  const transactions = new Map<string, Transaction>();

  const signPayload = <Payload>(payload: Payload): string =>
    signJWS({ alg: "ES256", x5c }, payload, key);

  const signedTransaction = (transaction: Transaction): string =>
    signPayload(transactionPayload(transaction));

  return standIn()
    /** Issue an App Store Connect API key, its private half as the .p8 file. */
    .post("/keys", (c) => {
      const { privateKey, publicKey } = generateKeyPairSync("ec", {
        namedCurve: "P-256",
      });

      const keyId = randomBytes(5).toString("hex").toUpperCase();

      keys.set(keyId, publicKey);

      return c.json({
        keyId,
        issuerId: randomUUID(),
        privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
      });
    })
    /** The transaction StoreKit hands the app once the reader has paid. */
    .post("/transactions", async (c) => {
      const body = parseJSON(await c.req.text(), isTransactionRequest);

      if (!body) {
        return c.json(
          { error: "bundleId, productId, and appAccountToken are required" },
          400
        );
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

      return c.json({
        signedTransaction: signedTransaction(transaction),
        transactionId: transaction.transactionId,
      });
    })
    /**
     * Sign a notification of `notificationType` about a transaction and
     * deliver it to `url`, answering what the storefront answered. A
     * `REFUND` revokes the transaction first, as Apple's does.
     */
    .post("/notifications", async (c) => {
      const body = parseJSON(await c.req.text(), isNotificationRequest);
      const transaction = transactions.get(body?.transactionId ?? "");

      if (!body || !transaction) {
        return c.json(
          {
            error:
              "a known transactionId, url, and notificationType are required",
          },
          400
        );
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

      return c.json(await post(body.url, JSON.stringify({ signedPayload })));
    })
    /**
     * The transaction, for the bundle the call's request token is for, once
     * the token verifies under a key the stand-in issued.
     */
    .get("/inApps/v1/transactions/:id", (c) => {
      const claims = verifyJWS(
        bearerOf(c.req),
        isRequestTokenClaims,
        (header) =>
          header.alg === "ES256" ? keys.get(header.kid ?? "") : undefined
      );

      if (!claims?.bid) {
        return c.text("Unauthenticated", 401);
      }

      const transaction = transactions.get(c.req.param("id"));

      return transaction?.bundleId === claims.bid
        ? c.json({ signedTransactionInfo: signedTransaction(transaction) })
        : c.json(
            {
              errorCode: 4_040_010,
              errorMessage: "Transaction id not found.",
            },
            404
          );
    });
};
