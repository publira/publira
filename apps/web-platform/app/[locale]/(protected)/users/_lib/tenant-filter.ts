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

/**
 * How the list request and the page links name the tenant the filter resolved
 * to. A key goes with the tenant's public ID beside it, for the previous
 * release's server, which reads only the public ID: the one the tenants read
 * answers, or else the one the address carries beside the key. An older
 * link's public ID keeps naming the tenant alone, in the request and in the
 * links, as the console that wrote it did: the server keys a page token by the
 * field the request named the filter with, so the token the link carries
 * keeps paging.
 */
export const tenantRequestFilter = ({
  addressTenantId,
  filterTenantId,
  filterTenantPublicId = "",
  tenantId,
  tenantItems,
}: {
  addressTenantId: string;
  filterTenantId: string;
  filterTenantPublicId?: string;
  tenantId: string;
  tenantItems: readonly { id: string; publicId: string }[];
}) => {
  const legacy =
    !isTenantPrimaryKey(filterTenantId) && tenantId === addressTenantId;

  if (!tenantId || legacy || !isTenantPrimaryKey(tenantId)) {
    const publicId = legacy ? filterTenantId : tenantId;

    return {
      addressTenantId: publicId,
      addressTenantPublicId: "",
      request: { tenantPublicId: publicId },
    };
  }

  const tenantPublicId =
    tenantItems.find((tenant) => tenant.id === tenantId)?.publicId ||
    (tenantId === filterTenantId ? filterTenantPublicId : "");

  return {
    addressTenantId: tenantId,
    addressTenantPublicId: tenantPublicId,
    request: { tenantId, tenantPublicId },
  };
};
