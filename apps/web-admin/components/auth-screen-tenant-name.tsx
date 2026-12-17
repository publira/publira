import { getTenantName } from "#lib/public-api";
import { getTenantId } from "#lib/tenant-id";

import { Message } from "./message";

/**
 * The title of the screens that sign an operator in: the tenant they are
 * signing in to, as the console chrome names it once they are in, and
 * "Admin console" while the public `GetTenant` read fails. The platform name
 * never titles a tenant's console.
 */
export const AuthScreenTenantName = async () => {
  const tenantName = await getTenantName(await getTenantId());

  return tenantName ?? <Message message="admin.shell.title" />;
};
