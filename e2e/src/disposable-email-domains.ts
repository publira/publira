import { DISPOSABLE_EMAIL_DOMAINS_BASE_URL } from "./urls";

/**
 * The domains on the disposable-domain list the stack names in the platform
 * policy, as the stand-in serves them to publira server.
 */
export const disposableEmailDomains = async (): Promise<string[]> => {
  const response = await fetch(
    `${DISPOSABLE_EMAIL_DOMAINS_BASE_URL}/disposable-email-domains`
  );

  if (!response.ok) {
    throw new Error(
      `the stand-in did not serve the disposable domain list: ${response.status}`
    );
  }

  const list = await response.text();

  return list
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};
