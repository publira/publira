import type { Locale } from "@publira/i18n";
import { redirect } from "next/navigation";

import { withLocalePrefix } from "./locale-path";
import { getTenantSiteInfo } from "./tenant";
import type { TenantSiteInfo } from "./tenant";

const takesPayments = ({ acceptsPayments }: TenantSiteInfo): boolean =>
  acceptsPayments;

/**
 * Send the reader back to `returnTo`, a locale-less path, unless the tenant can
 * take the payment a checkout Action is about to start. `sells` is what the
 * page offers the checkout by, where that is narrower than taking payments.
 *
 * It guards crafted form posts as well as the hidden controls, and comes before
 * the session check, so that a signed-out reader is not asked to sign in for a
 * checkout that cannot start. A failed availability read is not permission to
 * attempt Checkout.
 */
export const requireCheckoutAvailable = async (
  locale: Locale,
  returnTo: string,
  tenantId: string,
  sells: (tenant: TenantSiteInfo) => boolean = takesPayments
): Promise<void> => {
  const tenant = await getTenantSiteInfo(tenantId);

  if (tenant && sells(tenant)) {
    return;
  }

  // `tenantLocalePath` would read the tenant again and throw where that read
  // failed, which shows the reader an error instead of the page they were on.
  redirect(withLocalePrefix(locale, tenant?.defaultLocale ?? null, returnTo));
};
