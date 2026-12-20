import type { Page } from "@playwright/test";

import { PAIDY_BASE_URL } from "./urls";

/** Where the storefront's payment page loads Paidy Checkout from. */
const PAIDY_SCRIPT_URL = "https://apps.paidy.com/";

/**
 * Serve the page the Paidy stand-in's fake of Paidy Checkout wherever it asks
 * for Paidy's own script, so no request of the run reaches Paidy.
 */
export const routePaidyCheckout = async (page: Page): Promise<void> => {
  const response = await fetch(`${PAIDY_BASE_URL}/paidy.js`);

  if (!response.ok) {
    throw new Error(
      `the Paidy stand-in did not serve its script: ${response.status}`
    );
  }

  const body = await response.text();

  await page.route(PAIDY_SCRIPT_URL, (route) =>
    route.fulfill({ body, contentType: "text/javascript", status: 200 })
  );
};

/** The part of a refund the stand-in answers that a spec reads. */
export interface PaidyRefund {
  amount: number;
  metadata: Record<string, string>;
}

/** The part of a payment the stand-in answers that a spec reads. */
interface PaidyPayment {
  refunds: PaidyRefund[];
}

/** What the storefront answered a notification the stand-in delivered to it. */
export interface PaidyDelivery {
  body: string;
  status: number;
}

/**
 * The refunds the stand-in has made of the payment `paymentId` on the account
 * `secretKey` names, oldest first, read through the API publira server reads
 * the payment through.
 */
export const paidyRefunds = async (
  secretKey: string,
  paymentId: string
): Promise<PaidyRefund[]> => {
  const response = await fetch(
    `${PAIDY_BASE_URL}/payments/${encodeURIComponent(paymentId)}`,
    {
      headers: {
        authorization: `Bearer ${secretKey}`,
        "paidy-version": "2018-04-10",
      },
    }
  );

  if (!response.ok) {
    throw new Error(
      `the Paidy stand-in did not answer the payment: ${response.status}`
    );
  }

  // SAFETY: the payment e2e/scripts/paidy.ts answers `GET /payments/:id` with.
  const { refunds } = (await response.json()) as PaidyPayment;

  return refunds;
};

/**
 * Have the stand-in send `url` Paidy's `refund_success` notification of the
 * latest refund of the payment `paymentId` on the account `secretKey` names,
 * as Paidy notifies the webhook URL registered in its dashboard once a refund
 * is made, and answer what the storefront answered.
 */
export const notifyPaidyRefund = async (
  secretKey: string,
  paymentId: string,
  url: string
): Promise<PaidyDelivery> => {
  const response = await fetch(`${PAIDY_BASE_URL}/refund-notifications`, {
    body: JSON.stringify({ id: paymentId, url }),
    headers: {
      authorization: `Bearer ${secretKey}`,
      "content-type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Paidy stand-in could not notify the refund: ${response.status} ${await response.text()}`
    );
  }

  // SAFETY: what e2e/scripts/paidy.ts answers `POST /refund-notifications`
  // with.
  return (await response.json()) as PaidyDelivery;
};
