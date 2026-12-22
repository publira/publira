import { tenantOrigin } from "@publira/utils/tenant-origin";

import type { PlatformTenantDetail } from "#lib/tenants";

/**
 * The origin of the tenant's console, which its invitations link to: the saved
 * admin domain, or the `admin.` host under the tenant's domain when none is
 * saved. The server's `tenantorigin.AdminConsole` builds the mailed link the
 * same way.
 */
export const tenantConsoleOrigin = ({
  adminDomain,
  domain,
}: Pick<PlatformTenantDetail, "adminDomain" | "domain">): string | null =>
  tenantOrigin(adminDomain) ??
  tenantOrigin(domain)?.replace("://", "://admin.") ??
  null;
