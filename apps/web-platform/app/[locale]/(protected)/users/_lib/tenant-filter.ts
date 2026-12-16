import { z } from "zod";

/**
 * Whether the `tenant_id` the address carries is a primary key. The tenant
 * filter writes one; a link made before it did carries the tenant's
 * `public_id`, which the page reads back to the key.
 */
export const isTenantPrimaryKey = (value: string): boolean =>
  z.guid().safeParse(value).success;

export type TenantFilterResolution =
  | { kind: "resolved"; tenantId: string }
  | { kind: "unselected" }
  | { kind: "none" }
  | { kind: "ambiguous" };

export const resolveTenantFilter = ({
  matches,
  searchOk,
  tenantId,
  tenantQuery,
}: {
  matches: readonly { id: string }[];
  searchOk: boolean;
  tenantId: string;
  tenantQuery: string;
}): TenantFilterResolution => {
  if (!tenantQuery) {
    return tenantId ? { kind: "resolved", tenantId } : { kind: "unselected" };
  }

  // A failed search must not drop a tenant the URL already named.
  if (!searchOk) {
    return tenantId ? { kind: "resolved", tenantId } : { kind: "unselected" };
  }

  if (tenantId && matches.some((tenant) => tenant.id === tenantId)) {
    return { kind: "resolved", tenantId };
  }

  if (matches.length === 1) {
    return { kind: "resolved", tenantId: matches[0].id };
  }

  return matches.length === 0 ? { kind: "none" } : { kind: "ambiguous" };
};

export const resolvedTenantId = (resolution: TenantFilterResolution): string =>
  resolution.kind === "resolved" ? resolution.tenantId : "";
