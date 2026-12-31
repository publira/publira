import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  X509Certificate,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
  startStorefront,
} from "@publira/emulators-shared/testing";
import type { Answer, JSONObject } from "@publira/emulators-shared/testing";

const directory = await mkdtemp(path.join(tmpdir(), "stores-"));

after(() => rm(directory, { recursive: true }));

const file = (name: string): string => path.join(directory, name);

// One self-signed certificate stands in for the whole chain, which the
// emulator only carries: publira server is what verifies its shape.
execFileSync(
  // oxlint-disable-next-line sonarjs/no-os-command-from-path
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-nodes",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-subj",
    "/CN=stores",
    "-keyout",
    file("leaf-key.pem"),
    "-out",
    file("leaf.pem"),
  ],
  { stdio: "ignore" }
);

await copyFile(file("leaf.pem"), file("intermediate.pem"));

await copyFile(file("leaf.pem"), file("root.pem"));

await writeFile(
  file("push-key.pem"),
  generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs8",
  })
);

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_STORES_PORT",
  { PUBLIRA_E2E_STORES_DIR: directory }
);

const storefront = await startStorefront();

const base64url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

const signJWT = (
  header: { alg: "ES256" | "RS256"; kid?: string },
  claims: JSONObject,
  key: string
): string => {
  const input = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;

  const signature = sign("sha256", Buffer.from(input), {
    dsaEncoding: "ieee-p1363",
    key,
  });

  return `${input}.${base64url(signature)}`;
};

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString());

/** The payload of a JWS, once its signature verified under the key of `keyOf`. */
const verified = (
  jws: string,
  keyOf: (header: { x5c?: string[] }) => KeyObject
) => {
  const [header = "", payload = "", signature = ""] = jws.split(".");
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      { dsaEncoding: "ieee-p1363", key: keyOf(decode(header)) },
      Buffer.from(signature, "base64url")
    )
  );

  return decode(payload);
};

/** The payload the App Store signed, under the leaf of the chain it carries. */
const signedByAppStore = (jws: string) =>
  verified(jws, ({ x5c = [] }) => {
    assert.equal(x5c.length, 3);

    return new X509Certificate(Buffer.from(x5c[0] ?? "", "base64")).publicKey;
  });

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
  const { body } = await post<Transaction>("/app-store/transactions", {
    appAccountToken: "intent",
    bundleId: "com.example.app",
    productId: "episode_300",
  });

  return body;
};

/** Read a transaction under a request token for `bundleId`. */
const readTransaction = (
  { issuerId, keyId, privateKey }: AppStoreKey,
  id: string,
  { bundleId = "com.example.app", exp = nowSeconds() + 60 } = {}
) =>
  callText(`${origin}/inApps/v1/transactions/${id}`, {
    headers: {
      authorization: `Bearer ${signJWT(
        { alg: "ES256", kid: keyId },
        { exp, aud: "appstoreconnect-v1", bid: bundleId, iss: issuerId },
        privateKey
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
    const { body: key } = await post<AppStoreKey>("/app-store/keys", {});
    const { transactionId } = await makeTransaction();
    const { body, status } = await readTransaction(key, transactionId);

    assert.equal(status, 200);
    assert.equal(
      signedByAppStore(JSON.parse(body).signedTransactionInfo).transactionId,
      transactionId
    );
  });

  it("refuses an expired token, another key's, and another bundle's", async () => {
    const { body: key } = await post<AppStoreKey>("/app-store/keys", {});
    const { body: other } = await post<AppStoreKey>("/app-store/keys", {});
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

    const { body } = await post("/app-store/notifications", {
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

const APP = "com.example.play";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

const issueServiceAccount = async (
  packageName = APP
): Promise<ServiceAccount> => {
  const { body } = await post<ServiceAccount>("/google-play/service-accounts", {
    packageName,
  });

  return body;
};

const requestToken = (account: ServiceAccount, aud = `${origin}/token`) =>
  callJSON<{ access_token: string; error?: string }>(`${origin}/token`, {
    form: {
      assertion: signJWT(
        { alg: "RS256" },
        { aud, exp: nowSeconds() + 60, iss: account.client_email },
        account.private_key
      ),
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    },
  });

const accessTokenOf = async (account: ServiceAccount): Promise<string> => {
  const { body } = await requestToken(account);

  return body.access_token;
};

const makePurchase = async (): Promise<string> => {
  const { body } = await post<{ purchaseToken: string }>(
    "/google-play/purchases",
    {
      obfuscatedExternalAccountId: "intent",
      packageName: APP,
      productId: "episode_300",
    }
  );

  return body.purchaseToken;
};

interface Purchase {
  acknowledgementState: string;
  obfuscatedExternalAccountId: string;
  productLineItem: { productId: string }[];
}

const readPurchase = (accessToken: string, purchaseToken: string) =>
  callJSON<Purchase>(
    `${origin}/androidpublisher/v3/applications/${APP}/purchases/productsv2/tokens/${purchaseToken}`,
    { headers: { authorization: `Bearer ${accessToken}` } }
  );

const consumePurchase = (
  accessToken: string,
  purchaseToken: string,
  productId: string
) =>
  callJSON(
    `${origin}/androidpublisher/v3/applications/${APP}/purchases/products/${productId}/tokens/${purchaseToken}:consume`,
    { headers: { authorization: `Bearer ${accessToken}` }, method: "POST" }
  );

describe("Google Play", () => {
  it("answers a purchase, pending until it is consumed", async () => {
    const accessToken = await accessTokenOf(await issueServiceAccount());
    const purchaseToken = await makePurchase();
    const { body } = await readPurchase(accessToken, purchaseToken);

    assert.equal(body.acknowledgementState, "ACKNOWLEDGEMENT_STATE_PENDING");
    assert.equal(body.obfuscatedExternalAccountId, "intent");
    assert.deepEqual(body.productLineItem, [{ productId: "episode_300" }]);

    const other = await consumePurchase(accessToken, purchaseToken, "other");

    assert.equal(other.status, 404);

    const consumed = await consumePurchase(
      accessToken,
      purchaseToken,
      "episode_300"
    );

    assert.equal(consumed.status, 200);

    const { body: acknowledged } = await readPurchase(
      accessToken,
      purchaseToken
    );

    assert.equal(
      acknowledged.acknowledgementState,
      "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
    );
  });

  it("refuses an assertion for another audience or signed with another key", async () => {
    const account = await issueServiceAccount();
    const other = await issueServiceAccount();

    const refused = await Promise.all([
      requestToken(account, "https://oauth2.googleapis.com/token"),
      requestToken({ ...account, private_key: other.private_key }),
    ]);

    assert.deepEqual(
      refused.map(({ body, status }) => ({ error: body.error, status })),
      [
        { error: "invalid_grant", status: 400 },
        { error: "invalid_grant", status: 400 },
      ]
    );
  });

  it("refuses a purchase to no token and to an account of another app", async () => {
    const purchaseToken = await makePurchase();
    const elsewhere = await issueServiceAccount("com.example.other");

    const unknown = await readPurchase("unknown", purchaseToken);

    const forbidden = await readPurchase(
      await accessTokenOf(elsewhere),
      purchaseToken
    );

    assert.equal(unknown.status, 401);
    assert.equal(forbidden.status, 403);
  });

  it("notifies a voided purchase under a token its key set verifies", async () => {
    const { client_email: email } = await issueServiceAccount();
    const purchaseToken = await makePurchase();

    await post("/google-play/notifications", {
      purchaseToken,
      serviceAccountEmail: email,
      url: storefront.url,
    });

    const { body: certs } = await callJSON<{ keys: JsonWebKey[] }>(
      `${origin}/google-play/certs`
    );

    const [key] = certs.keys;

    assert.ok(key);

    const received = storefront.notifications.at(-1);

    const claims = verified(
      received?.headers.authorization?.replace("Bearer ", "") ?? "",
      () => createPublicKey({ format: "jwk", key })
    );

    assert.equal(claims.aud, storefront.url);
    assert.equal(claims.email, email);

    const { message } = JSON.parse(received?.body ?? "");

    const { packageName, voidedPurchaseNotification: voided } = JSON.parse(
      Buffer.from(message.data, "base64").toString()
    );

    assert.equal(packageName, APP);
    assert.equal(voided.purchaseToken, purchaseToken);
  });
});
