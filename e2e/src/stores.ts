import { STORES_BASE_URL } from "./urls";

/** Call the stores stand-in at `path` with `body`, and answer what it answers. */
const call = async <T, Body extends object = object>(
  path: string,
  body: Body
): Promise<T> => {
  const response = await fetch(`${STORES_BASE_URL}${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the stores stand-in refused ${path}: ${response.status} ${await response.text()}`
    );
  }

  // SAFETY: each caller names the JSON e2e/scripts/stores.ts answers `path`
  // with.
  return (await response.json()) as T;
};

/** What the storefront answered a notification a store delivered to it. */
export interface StoreDelivery {
  body: string;
  status: number;
}

/**
 * An App Store Connect API key, as App Store Connect issues one: the issuer
 * and key IDs, and the private key's .p8 file.
 */
export const issueAppStoreKey = (): Promise<{
  issuerId: string;
  keyId: string;
  privateKey: string;
}> => call("/app-store/keys", {});

/**
 * The transaction StoreKit hands the app once a reader paid for `productId`
 * in the app `bundleId`, with the purchase intent `appAccountToken` set on
 * it as the app sets it, signed as the App Store signs it.
 */
export const makeAppStoreTransaction = (transaction: {
  appAccountToken: string;
  bundleId: string;
  productId: string;
}): Promise<{ signedTransaction: string; transactionId: string }> =>
  call("/app-store/transactions", transaction);

/**
 * Have the App Store send an App Store Server Notification of
 * `notificationType` about the transaction `transactionId` to `url`, and
 * answer what the storefront answered. A `REFUND` revokes the transaction.
 */
export const notifyAppStore = (notification: {
  notificationType: "REFUND" | "REVOKE";
  transactionId: string;
  url: string;
}): Promise<StoreDelivery> => call("/app-store/notifications", notification);

/**
 * The JSON key file of a service account invited to the app `packageName` in
 * Google Play Console, as Google Cloud issues one.
 */
export const issueGooglePlayServiceAccount = async (
  packageName: string
): Promise<{ clientEmail: string; keyFile: string }> => {
  const key = await call<{ client_email: string }>(
    "/google-play/service-accounts",
    { packageName }
  );

  return {
    clientEmail: key.client_email,
    keyFile: JSON.stringify(key, null, 2),
  };
};

/**
 * The token of a purchase of `productId` in the app `packageName`, with the
 * purchase intent `obfuscatedExternalAccountId` set on it as the app sets it,
 * as Google Play Billing hands it the app.
 */
export const makeGooglePlayPurchase = async (purchase: {
  obfuscatedExternalAccountId: string;
  packageName: string;
  productId: string;
}): Promise<string> => {
  const { purchaseToken } = await call<{ purchaseToken: string }>(
    "/google-play/purchases",
    purchase
  );

  return purchaseToken;
};

/**
 * Have Google Play report that the purchase `purchaseToken` was voided to
 * `url`, through a Pub/Sub push subscription authenticated as the service
 * account `serviceAccountEmail`, and answer what the storefront answered.
 */
export const notifyGooglePlayVoided = (notification: {
  purchaseToken: string;
  serviceAccountEmail: string;
  url: string;
}): Promise<StoreDelivery> => call("/google-play/notifications", notification);
