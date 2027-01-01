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

import {
  isCurrentClaims,
  nowSeconds,
  signJWS,
  verifyJWS,
} from "@publira/emulator-shared/jws";
import type { SigningKey } from "@publira/emulator-shared/signing-key";
import {
  bearerOf,
  isObject,
  isString,
  parseJSON,
  post,
  randomDigits,
  standIn,
} from "@publira/emulator-shared/stand-in";
import { createMiddleware } from "hono/factory";

/** Where Pub/Sub's tokens say they were issued, as Google's do. */
const GOOGLE_ISSUER = "https://accounts.google.com";

interface ServiceAccount {
  key: KeyObject;
  packageName: string;
}

interface Purchase {
  consumed: boolean;
  obfuscatedExternalAccountId: string;
  orderId: string;
  packageName: string;
  productId: string;
}

/** The body of `POST /service-accounts`. */
interface ServiceAccountRequest {
  packageName: string;
}

const isServiceAccountRequest = (
  body: unknown
): body is ServiceAccountRequest =>
  isObject(body) && "packageName" in body && isString(body.packageName);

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

interface GooglePlayEnv {
  Variables: {
    /** The purchase a call of the Developer API names. */
    purchase: Purchase;
  };
}

const NOT_FOUND = { error: { code: 404, status: "NOT_FOUND" } };

/**
 * A stand-in that is reached at `origin`, signs a push's token with `pushKey`,
 * and holds nothing yet.
 */
export const createApp = (origin: string, pushKey: SigningKey) => {
  /** The service accounts the stand-in issued, by email. */
  const serviceAccounts = new Map<string, ServiceAccount>();

  /** The service account each access token was issued to. */
  const accessTokens = new Map<string, string>();

  /** Purchases by purchase token. */
  const purchases = new Map<string, Purchase>();

  /**
   * Take the purchase a call of the Developer API names, once its access token
   * is one of a service account invited to the purchase's app.
   */
  const ownPurchase = createMiddleware<GooglePlayEnv>(async (c, next) => {
    const packageName = c.req.param("app");

    const account = serviceAccounts.get(
      accessTokens.get(bearerOf(c.req)) ?? ""
    );

    if (!account) {
      return c.json({ error: { code: 401, status: "UNAUTHENTICATED" } }, 401);
    }

    if (account.packageName !== packageName) {
      return c.json({ error: { code: 403, status: "PERMISSION_DENIED" } }, 403);
    }

    const purchase = purchases.get(
      (c.req.param("token") ?? "").replace(/:consume$/u, "")
    );

    if (purchase?.packageName !== packageName) {
      return c.json(NOT_FOUND, 404);
    }

    c.set("purchase", purchase);

    return await next();
  });

  return standIn<GooglePlayEnv>()
    /** Issue the key file of a service account invited to the app `packageName`. */
    .post("/service-accounts", async (c) => {
      const body = parseJSON(await c.req.text(), isServiceAccountRequest);

      if (!body) {
        return c.json({ error: "packageName is required" }, 400);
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

      return c.json({
        auth_provider_x509_cert_url:
          "https://www.googleapis.com/oauth2/v1/certs",
        auth_uri: "https://accounts.google.com/o/oauth2/auth",
        client_email: clientEmail,
        client_id: randomDigits(21),
        private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
        private_key_id: randomBytes(20).toString("hex"),
        project_id: "e2e-google-play",
        token_uri: "https://oauth2.googleapis.com/token",
        type: "service_account",
      });
    })
    /** Exchange a service account's signed assertion for an access token. */
    .post("/token", async (c) => {
      const form = new URLSearchParams(await c.req.text());

      const claims = verifyJWS(
        form.get("assertion") ?? "",
        isCurrentClaims,
        (header, { aud, iss }) =>
          header.alg === "RS256" && aud === `${origin}/token`
            ? serviceAccounts.get(iss)?.key
            : undefined
      );

      if (
        form.get("grant_type") !==
          "urn:ietf:params:oauth:grant-type:jwt-bearer" ||
        !claims
      ) {
        return c.json({ error: "invalid_grant" }, 400);
      }

      const accessToken = `ya29.${randomBytes(24).toString("base64url")}`;
      accessTokens.set(accessToken, claims.iss);

      return c.json({
        access_token: accessToken,
        expires_in: 3600,
        token_type: "Bearer",
      });
    })
    /** The token of a purchase of `productId` in `packageName`. */
    .post("/purchases", async (c) => {
      const body = parseJSON(await c.req.text(), isPurchaseRequest);

      if (!body) {
        return c.json(
          {
            error:
              "packageName, productId, and obfuscatedExternalAccountId are required",
          },
          400
        );
      }

      const purchaseToken = randomBytes(32).toString("base64url");

      purchases.set(purchaseToken, {
        consumed: false,
        obfuscatedExternalAccountId: body.obfuscatedExternalAccountId,
        orderId: `GPA.${randomDigits(4)}-${randomDigits(4)}-${randomDigits(4)}-${randomDigits(5)}`,
        packageName: body.packageName,
        productId: body.productId,
      });

      return c.json({ purchaseToken });
    })
    /** The key set Google signs a push's token with, as JWKS. */
    .get("/certs", (c) =>
      c.json({ keys: [pushKey.published] }, 200, {
        "cache-control": "public, max-age=3600",
      })
    )
    /**
     * Deliver a real-time developer notification that a purchase was voided
     * to `url`, as a push subscription authenticated as the service account
     * `serviceAccountEmail` posts one: the Pub/Sub message, and a token
     * Google signed for that account with `url` as its audience.
     */
    .post("/notifications", async (c) => {
      const body = parseJSON(await c.req.text(), isNotificationRequest);
      const purchase = purchases.get(body?.purchaseToken ?? "");

      if (!body || !purchase) {
        return c.json(
          {
            error:
              "a known purchaseToken, url, and serviceAccountEmail are required",
          },
          400
        );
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

      const delivered = await post(
        body.url,
        JSON.stringify({
          message: {
            data: Buffer.from(JSON.stringify(notification)).toString("base64"),
            messageId: randomDigits(16),
            publishTime: Temporal.Now.instant().toString(),
          },
          subscription:
            "projects/e2e-google-play/subscriptions/play-notifications",
        }),
        { authorization: `Bearer ${token}` }
      );

      return c.json(delivered);
    })
    .get(
      "/androidpublisher/v3/applications/:app/purchases/productsv2/tokens/:token",
      ownPurchase,
      (c) => {
        const { purchase } = c.var;

        return c.json({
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
      }
    )
    .post(
      "/androidpublisher/v3/applications/:app/purchases/products/:product/tokens/:token{[^/]+:consume}",
      ownPurchase,
      (c) => {
        const { purchase } = c.var;

        if (purchase.productId !== c.req.param("product")) {
          return c.json(NOT_FOUND, 404);
        }

        purchase.consumed = true;

        return c.json({});
      }
    );
};
