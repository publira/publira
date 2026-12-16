"use client";

import { Select } from "@publira/ui-components/select";
import { useState } from "react";

import type { PlatformTenantFilterOption } from "#lib/users";

/**
 * The tenant the list is narrowed to, submitted as `tenant_id` by its primary
 * key and as `tenant_public_id` by its public ID. The previous release's
 * server reads only the public ID, and has no read that finds it from the key,
 * so the form carries it beside the key while that server may answer.
 */
export const TenantFilterSelect = ({
  defaultTenantId,
  placeholder,
  tenants,
}: {
  defaultTenantId: string;
  placeholder: string;
  tenants: readonly PlatformTenantFilterOption[];
}) => {
  const [tenantId, setTenantId] = useState(defaultTenantId);
  const publicId = tenants.find(({ id }) => id === tenantId)?.publicId ?? "";

  return (
    <>
      <Select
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
