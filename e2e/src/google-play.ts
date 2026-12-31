import { callStore } from "./store-stand-in";
import type { StoreDelivery } from "./store-stand-in";
import { GOOGLE_PLAY_BASE_URL } from "./urls";

/**
 * The JSON key file of a service account invited to the app `packageName` in
 * Google Play Console, as Google Cloud issues one.
 */
export const issueGooglePlayServiceAccount = async (
  packageName: string
): Promise<{ clientEmail: string; keyFile: string }> => {
  const key = await callStore<{ client_email: string }>(
    `${GOOGLE_PLAY_BASE_URL}/service-accounts`,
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
  const { purchaseToken } = await callStore<{ purchaseToken: string }>(
    `${GOOGLE_PLAY_BASE_URL}/purchases`,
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
}): Promise<StoreDelivery> =>
  callStore(`${GOOGLE_PLAY_BASE_URL}/notifications`, notification);
