/**
 * Stands in for Google Play during an E2E run: what the store answers for a
 * purchase made in the app, the calls publira server makes to confirm one, and
 * the notifications the store sends a tenant's storefront.
 *
 * A spec asks `POST /service-accounts` for the key file of a service account
 * invited to an app, which the tenant stores in the console, then
 * `POST /purchases` for the token of a purchase of a product in that app,
 * which the spec confirms as the app does. The server exchanges a signed
 * assertion for an access token at `POST /token` through
 * `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`, reads the purchase with
 * `GET .../purchases/productsv2/tokens/:token` and consumes it with
 * `POST .../purchases/products/:product/tokens/:token:consume` through
 * `PUBLIRA_GOOGLE_PLAY_API_URL`. `POST /notifications` delivers a real-time
 * developer notification about a purchase to the URL it names, as a Pub/Sub
 * push subscription authenticated as the service account would.
 *
 * The key the push's token is signed with is kept in the file
 * `PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE` names, and the server reads its public
 * half from `GET /certs` through `PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL`. Every
 * other call is checked against what the stand-in issued, which is in memory.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  isCurrentClaims,
  nowSeconds,
  signJWS,
  verifyJWS,
} from "@publira/emulator-shared/jws";
import type { TokenClaims } from "@publira/emulator-shared/jws";
import { signingKeyFromEnv } from "@publira/emulator-shared/signing-key";
import {
  answer,
  answerJSON,
  bearerOf,
  isObject,
  isString,
  portFromEnv,
  post,
  randomDigits,
  readBody,
  readJSON,
  refuse,
} from "@publira/emulator-shared/stand-in";

const port = portFromEnv("PUBLIRA_E2E_GOOGLE_PLAY_PORT");
const origin = `http://127.0.0.1:${port}`;

const pushKey = signingKeyFromEnv("PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE");

/** Where Pub/Sub's tokens say they were issued, as Google's do. */
const GOOGLE_ISSUER = "https://accounts.google.com";

/** A service account's assertion, for the token endpoint at this origin. */
const isAssertionClaims = (value: unknown): value is TokenClaims =>
  isCurrentClaims(value) && value.aud === `${origin}/token`;

interface ServiceAccount {
  key: KeyObject;
  packageName: string;
}

/** The service accounts the stand-in issued, by email. */
const serviceAccounts = new Map<string, ServiceAccount>();

/** The service account each access token was issued to. */
const accessTokens = new Map<string, string>();

interface Purchase {
  consumed: boolean;
  obfuscatedExternalAccountId: string;
  orderId: string;
  packageName: string;
  productId: string;
}

/** Purchases by purchase token. */
const purchases = new Map<string, Purchase>();

/** The body of `POST /service-accounts`. */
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
  const clientEmail = `play-${id}@e2e-google-play.iam.gserviceaccount.com`;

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
    project_id: "e2e-google-play",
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

/** The body of `POST /purchases`, as `e2e/src/google-play.ts` sends it. */
interface PurchaseRequest {
  obfuscatedExternalAccountId: string;
  packageName: string;
  productId: string;
}

const isPurchaseRequest = (body: unknown): body is PurchaseRequest =>
  isObject(body) &&
  "obfuscatedExternalAccountId" in body &&
  isString(body.obfuscatedExternalAccountId) &&
  "packageName" in body &&
  isString(body.packageName) &&
  "productId" in body &&
  isString(body.productId);

/** The token of a purchase of `productId` in `packageName`. */
const makePurchase = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isPurchaseRequest);

  if (!body) {
    refuse(
      response,
      "packageName, productId, and obfuscatedExternalAccountId are required"
    );

    return;
  }

  const purchaseToken = randomBytes(32).toString("base64url");

  purchases.set(purchaseToken, {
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
const purchaseOf = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  token: string
): Purchase | null => {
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

  const purchase = purchases.get(token);

  if (purchase?.packageName !== packageName) {
    answerJSON(response, 404, { error: { code: 404, status: "NOT_FOUND" } });

    return null;
  }

  return purchase;
};

const getPurchase = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  token: string
): void => {
  const purchase = purchaseOf(request, response, packageName, token);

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

const consumePurchase = (
  request: IncomingMessage,
  response: ServerResponse,
  packageName: string,
  productId: string,
  token: string
): void => {
  const purchase = purchaseOf(request, response, packageName, token);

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
  response.writeHead(200, {
    "cache-control": "public, max-age=3600",
    "content-type": "application/json",
  });
  response.end(JSON.stringify({ keys: [pushKey.published] }));
};

/** The body of `POST /notifications`, as `e2e/src/google-play.ts` sends it. */
interface NotificationRequest {
  purchaseToken: string;
  serviceAccountEmail: string;
  url: string;
}

const isNotificationRequest = (body: unknown): body is NotificationRequest =>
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
const notify = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isNotificationRequest);
  const purchase = purchases.get(body?.purchaseToken ?? "");

  if (!body || !purchase) {
    refuse(
      response,
      "a known purchaseToken, url, and serviceAccountEmail are required"
    );

    return;
  }

  const now = nowSeconds();

  const token = signJWS(
    { alg: "RS256", kid: pushKey.published.kid, typ: "JWT" },
    {
      aud: body.url,
      email: body.serviceAccountEmail,
      email_verified: true,
      exp: now + 3600,
      iat: now,
      iss: GOOGLE_ISSUER,
      sub: randomDigits(21),
    },
    pushKey.privateKey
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
      subscription: "projects/e2e-google-play/subscriptions/play-notifications",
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
  ["POST /service-accounts", issueServiceAccount],
  ["POST /purchases", makePurchase],
  ["POST /notifications", notify],
  ["GET /certs", (_, response) => pushCerts(response)],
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

  const read =
    /^GET \/androidpublisher\/v3\/applications\/(?<app>[^/]+)\/purchases\/productsv2\/tokens\/(?<token>[^/]+)$/u.exec(
      route
    )?.groups;

  if (read?.app && read.token) {
    getPurchase(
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
    consumePurchase(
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
