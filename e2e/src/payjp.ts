import { PAYJP_BASE_URL } from "./urls";

/**
 * Register `url` with the PAY.JP stand-in as where the account `secretKey`
 * names is notified, and answer the webhook token every notification to it
 * carries, which the tenant stores beside the key as an operator copies the
 * one PAY.JP's dashboard shows.
 */
export const registerPayjpWebhook = async (
  secretKey: string,
  url: string
): Promise<string> => {
  const response = await fetch(`${PAYJP_BASE_URL}/webhooks`, {
    body: JSON.stringify({ url }),
    headers: {
      authorization: `Bearer ${secretKey}`,
      "content-type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the PAY.JP stand-in refused the webhook: ${response.status} ${await response.text()}`
    );
  }

  // SAFETY: what e2e/scripts/payjp.ts answers `POST /webhooks` with.
  const { token } = (await response.json()) as { token: string };

  return token;
};
