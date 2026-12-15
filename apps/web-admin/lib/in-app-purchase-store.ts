import { InAppPurchaseStore } from "@publira/api-client/admin/types";
import type {
  AdminPurchase,
  PaymentReconciliation,
} from "@publira/api-client/admin/types";

const storeNames: Partial<Record<InAppPurchaseStore, string>> = {
  [InAppPurchaseStore.APP_STORE]: "app_store",
  [InAppPurchaseStore.GOOGLE_PLAY]: "google_play",
};

/**
 * The name (`app_store`, `google_play`) of the store a purchase or a
 * reconciliation names, or `""` for none.
 *
 * A server of v0.9.0 or earlier sends only `store`, the name, and so does a
 * newer one for a store this build has no enum value for.
 */
export const inAppPurchaseStoreName = ({
  inAppPurchaseStore,
  store,
}: Pick<
  AdminPurchase | PaymentReconciliation,
  "inAppPurchaseStore" | "store"
>): string => storeNames[inAppPurchaseStore] ?? store;
