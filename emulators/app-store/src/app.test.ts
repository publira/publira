import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import {
  callsThrough,
  signJWT,
  startStorefront,
  verifiedJWS,
} from "@publira/emulator-shared/testing";
import type { Answer, JSONObject } from "@publira/emulator-shared/testing";

import { createApp } from "./app.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});

const X5C = ["leaf", "intermediate", "root"];
const origin = "http://app-store.test";

const { callJSON, callText } = callsThrough(
  createApp({ key: privateKey, x5c: X5C }).request
);

const storefront = await startStorefront();

/** The payload the App Store signed, under the chain it was given. */
const signedByAppStore = (jws: string) =>
  verifiedJWS(jws, ({ x5c }) => {
    assert.deepEqual(x5c, X5C);

    return publicKey;
  }).payload;

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

const post = <Body>(
  pathname: string,
  json: JSONObject
): Promise<Answer<Body>> => callJSON<Body>(`${origin}${pathname}`, { json });

interface AppStoreKey {
  issuerId: string;
  keyId: string;
  privateKey: string;
}

interface Transaction {
  signedTransaction: string;
  transactionId: string;
}

const makeTransaction = async (): Promise<Transaction> => {
  const { body } = await post<Transaction>("/transactions", {
    appAccountToken: "intent",
    bundleId: "com.example.app",
    productId: "episode_300",
  });

  return body;
};

/** Read a transaction under a request token for `bundleId`. */
const readTransaction = (
  key: AppStoreKey,
  id: string,
  { bundleId = "com.example.app", exp = nowSeconds() + 60 } = {}
) =>
  callText(`${origin}/inApps/v1/transactions/${id}`, {
    headers: {
      authorization: `Bearer ${signJWT(
        { alg: "ES256", kid: key.keyId },
        { exp, aud: "appstoreconnect-v1", bid: bundleId, iss: key.issuerId },
        key.privateKey
      )}`,
    },
  });

describe("the App Store", () => {
  it("signs the transaction a purchase hands the app", async () => {
    const { signedTransaction, transactionId } = await makeTransaction();
    const payload = signedByAppStore(signedTransaction);

    assert.equal(payload.transactionId, transactionId);
    assert.equal(payload.appAccountToken, "intent");
    assert.equal(payload.productId, "episode_300");
    assert.equal(payload.environment, "Production");
    assert.equal(payload.revocationDate, undefined);
  });

  it("answers a transaction to a token of a key it issued", async () => {
    const { body: key } = await post<AppStoreKey>("/keys", {});
    const { transactionId } = await makeTransaction();
    const { body, status } = await readTransaction(key, transactionId);

    assert.equal(status, 200);
    assert.equal(
      signedByAppStore(JSON.parse(body).signedTransactionInfo).transactionId,
      transactionId
    );
  });

  it("refuses an expired token, another key's, and another bundle's", async () => {
    const { body: key } = await post<AppStoreKey>("/keys", {});
    const { body: other } = await post<AppStoreKey>("/keys", {});
    const { transactionId } = await makeTransaction();

    const expired = await readTransaction(key, transactionId, {
      exp: nowSeconds() - 60,
    });

    assert.equal(expired.status, 401);

    const forged = await readTransaction(
      { ...key, privateKey: other.privateKey },
      transactionId
    );

    assert.equal(forged.status, 401);

    const elsewhere = await readTransaction(key, transactionId, {
      bundleId: "com.example.other",
    });

    assert.equal(elsewhere.status, 404);
  });

  it("revokes a transaction it notifies a refund of", async () => {
    const { transactionId } = await makeTransaction();

    storefront.answers.push({ body: "taken", status: 200 });

    const { body } = await post("/notifications", {
      transactionId,
      notificationType: "REFUND",
      url: storefront.url,
    });

    assert.deepEqual(body, { body: "taken", status: 200 });

    const { signedPayload } = JSON.parse(
      storefront.notifications.at(-1)?.body ?? ""
    );

    const notification = signedByAppStore(signedPayload);

    assert.equal(notification.notificationType, "REFUND");

    const transaction = signedByAppStore(
      notification.data.signedTransactionInfo
    );

    assert.equal(transaction.transactionId, transactionId);
    assert.ok(transaction.revocationDate > 0);
  });
});
