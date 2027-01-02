"use client";

import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

import { ClientMessage } from "#components/client-message";

/**
 * The new tenant's domain and its admin domain, in one component because the
 * line under the second names the host the console gets from the first.
 *
 * `children` is what stands under the domain field.
 */
export const TenantDomainFields = ({ children }: { children: ReactNode }) => {
  const [domain, setDomain] = useState("");

  const handleDomainChange = (event: ChangeEvent<HTMLInputElement>) => {
    setDomain(event.target.value.trim());
  };

  return (
    <>
      <Field.Root>
        <Field.Label required>
          <ClientMessage message="platform.tenants.domain" />
        </Field.Label>
        <Field.Content>
          <Input
            name="tenant_domain"
            onChange={handleDomainChange}
            placeholder="tenant-example.example.com"
            required
            type="text"
          />
        </Field.Content>
        {children}
      </Field.Root>

      <Field.Root>
        <Field.Label>
          <ClientMessage message="platform.tenants.admin_domain" />
        </Field.Label>
        <Field.Content>
          <Input
            name="tenant_admin_domain"
            placeholder="admin.tenant-example.example.com"
            type="text"
          />
        </Field.Content>
        <p className="text-sm text-muted-foreground">
          {domain ? (
            <ClientMessage
              message="platform.tenants.admin_domain_preview_current"
              values={{ domain: `admin.${domain}` }}
            />
          ) : (
            <ClientMessage message="platform.tenants.admin_domain_preview_prefix" />
          )}
        </p>
      </Field.Root>
    </>
  );
};
