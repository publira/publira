import { PAYPAY_BASE_URL } from "./urls";

/**
 * Register a merchant with the PayPay stand-in, as PayPay for Developers
 * issues a merchant its API key and secret and is told where to notify it:
 * every call of the API under `apiKey` has to be signed with `apiSecret` and
 * name `merchantId`, and every payment made under it is notified to
 * `webhookURL`.
 */
export const registerPaypayMerchant = async (merchant: {
  apiKey: string;
  apiSecret: string;
  merchantId: string;
  webhookURL: string;
}): Promise<void> => {
  const response = await fetch(`${PAYPAY_BASE_URL}/merchants`, {
    body: JSON.stringify(merchant),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the PayPay stand-in refused the merchant: ${response.status} ${await response.text()}`
    );
  }
};
