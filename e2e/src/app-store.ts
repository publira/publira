import { callStore } from "./store-stand-in";
import type { StoreDelivery } from "./store-stand-in";
import { APP_STORE_BASE_URL } from "./urls";

/**
 * An App Store Connect API key, as App Store Connect issues one: the issuer
 * and key IDs, and the private key's .p8 file.
 */
export const issueAppStoreKey = (): Promise<{
  issuerId: string;
  keyId: string;
  privateKey: string;
}> => callStore(`${APP_STORE_BASE_URL}/keys`, {});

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
  callStore(`${APP_STORE_BASE_URL}/transactions`, transaction);

/**
 * Have the App Store send an App Store Server Notification of
 * `notificationType` about the transaction `transactionId` to `url`, and
 * answer what the storefront answered. A `REFUND` revokes the transaction.
 */
export const notifyAppStore = (notification: {
  notificationType: "REFUND" | "REVOKE";
  transactionId: string;
  url: string;
}): Promise<StoreDelivery> =>
  callStore(`${APP_STORE_BASE_URL}/notifications`, notification);
