import { unstable_rethrow as rethrow } from "next/navigation";

import { getPlatformTenant } from "#lib/tenants";

/**
 * The tenant's name for the browser tab, empty when there is none to show.
 *
 * Thrown from `generateMetadata`, a failed read would put the route's error
 * screen in place of the whole page. The page reads the same tenant inside its
 * error boundary, which is where that failure is thrown and shown, so the tab
 * goes without the name here.
 */
export const readTenantTitleName = async (
  publicId: string
): Promise<string> => {
  try {
    const result = await getPlatformTenant(publicId);

    return result.ok ? (result.tenant?.name ?? "") : "";
  } catch (error) {
    rethrow(error);

    return "";
  }
};
