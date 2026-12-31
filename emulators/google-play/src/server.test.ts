import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  callJSON,
  callText,
  signJWT,
  startEmulator,
  startStorefront,
  verifiedJWS,
} from "@publira/emulator-shared/testing";
import type { Answer, JSONObject } from "@publira/emulator-shared/testing";

const directory = await mkdtemp(path.join(tmpdir(), "google-play-"));

after(() => rm(directory, { recursive: true }));

const start = (): Promise<string> =>
  startEmulator(
    path.join(import.meta.dirname, "server.ts"),
    "PUBLIRA_E2E_GOOGLE_PLAY_PORT",
    { PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE: path.join(directory, "key.pem") }
  );

const origin = await start();
const storefront = await startStorefront();

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

const post = <Body>(
  pathname: string,
  json: JSONObject
): Promise<Answer<Body>> => callJSON<Body>(`${origin}${pathname}`, { json });

const APP = "com.example.play";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

const issueServiceAccount = async (
  packageName = APP
): Promise<ServiceAccount> => {
  const { body } = await post<ServiceAccount>("/service-accounts", {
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
  const { body } = await post<{ purchaseToken: string }>("/purchases", {
    obfuscatedExternalAccountId: "intent",
    packageName: APP,
    productId: "episode_300",
  });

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

    await post("/notifications", {
      purchaseToken,
      serviceAccountEmail: email,
      url: storefront.url,
    });

    const { body: certs } = await callJSON<{ keys: JsonWebKey[] }>(
      `${origin}/certs`
    );

    const [key] = certs.keys;

    assert.ok(key);

    const received = storefront.notifications.at(-1);

    const { payload: claims } = verifiedJWS(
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

  it("keeps the key of its push tokens across a restart", async () => {
    const certs = await callText(`${origin}/certs`);
    const restarted = await callText(`${await start()}/certs`);

    assert.equal(restarted.body, certs.body);
  });
});
