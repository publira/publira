"use client";

import { Select } from "@publira/ui-components/select";
import { useState } from "react";

import type { PlatformTenantFilterOption } from "#lib/users";

/**
 * The tenant the list is narrowed to, submitted as `tenant_id` by its primary
 * key and as `tenant_public_id` by its public ID, which the page reads the
 * tenant back by to show it.
 */
export const TenantFilterSelect = ({
  "aria-label": ariaLabel,
  defaultTenantId,
  placeholder,
  tenants,
}: {
  "aria-label": string;
  defaultTenantId: string;
  placeholder: string;
  tenants: readonly PlatformTenantFilterOption[];
}) => {
  const [tenantId, setTenantId] = useState(defaultTenantId);
  const publicId = tenants.find(({ id }) => id === tenantId)?.publicId ?? "";

  return (
    <>
      <Select
        aria-label={ariaLabel}
        className="w-56"
        defaultValue={defaultTenantId || undefined}
        items={tenants.map((tenant) => ({
          label: tenant.name,
          value: tenant.id,
        }))}
        name="tenant_id"
        onValueChange={setTenantId}
        placeholder={placeholder}
      />
      {publicId ? (
        <input name="tenant_public_id" type="hidden" value={publicId} />
      ) : null}
    </>
  );
};
