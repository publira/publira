// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TenantFilterSelect } from "./tenant-filter-select";

vi.mock("@publira/ui-components/select", () => ({
  // One native select stands in for the Base UI one, which renders its
  // choice only once its popup has opened.
  Select: ({
    "aria-label": ariaLabel,
    defaultValue,
    items,
    name,
    onValueChange,
  }: {
    "aria-label": string;
    defaultValue?: string;
    items: readonly { label: ReactNode; value: string }[];
    name: string;
    onValueChange: (value: string) => void;
  }) => (
    <select
      aria-label={ariaLabel}
      defaultValue={defaultValue}
      name={name}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">No tenant</option>
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

const TENANT_A = "018f0f90-0001-7000-8000-00000000a001";
const TENANT_B = "018f0f90-0001-7000-8000-00000000a002";

const tenants = [
  { id: TENANT_A, name: "Tenant A", publicId: "tenant_a" },
  { id: TENANT_B, name: "Tenant B", publicId: "tenant_b" },
];

const submitted = (container: HTMLElement) => {
  const form = container.querySelector("form");

  return form ? Object.fromEntries(new FormData(form).entries()) : {};
};

afterEach(() => {
  cleanup();
});

describe("TenantFilterSelect", () => {
  it("submits the chosen tenant's public ID beside its key", () => {
    const { container, getByLabelText } = render(
      <form>
        <TenantFilterSelect
          aria-label="Tenant"
          defaultTenantId={TENANT_A}
          placeholder="Choose a tenant"
          tenants={tenants}
        />
      </form>
    );

    expect(submitted(container)).toEqual({
      tenant_id: TENANT_A,
      tenant_public_id: "tenant_a",
    });

    fireEvent.change(getByLabelText("Tenant"), { target: { value: TENANT_B } });

    expect(submitted(container)).toEqual({
      tenant_id: TENANT_B,
      tenant_public_id: "tenant_b",
    });
  });

  it("submits no public ID while no tenant is chosen", () => {
    const { container } = render(
      <form>
        <TenantFilterSelect
          aria-label="Tenant"
          defaultTenantId=""
          placeholder="Choose a tenant"
          tenants={tenants}
        />
      </form>
    );

    expect(submitted(container)).toEqual({ tenant_id: "" });
  });
});
