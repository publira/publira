import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { readTenantTitleName } from "./tenant-title-name";

const { mockGetPlatformTenant } = vi.hoisted(() => ({
  mockGetPlatformTenant: vi.fn(),
}));

vi.mock("#lib/tenants", () => ({
  getPlatformTenant: mockGetPlatformTenant,
}));

describe("readTenantTitleName", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("names the tenant", async () => {
    mockGetPlatformTenant.mockResolvedValue({
      ok: true,
      tenant: { name: "Blue Maple" },
    });

    await expect(readTenantTitleName("TENANT001")).resolves.toBe("Blue Maple");
  });

  it("names nothing for a tenant that is missing or cannot be read", async () => {
    mockGetPlatformTenant
      .mockResolvedValueOnce({ ok: true, tenant: null })
      .mockResolvedValueOnce({ message: "unavailable", ok: false })
      .mockRejectedValueOnce(new Error("boom"));

    await expect(readTenantTitleName("TENANT001")).resolves.toBe("");
    await expect(readTenantTitleName("TENANT001")).resolves.toBe("");
    await expect(readTenantTitleName("TENANT001")).resolves.toBe("");
  });

  it("lets the login redirect of a rejected session through", async () => {
    mockGetPlatformTenant.mockImplementation(() => redirect("/login"));

    await expect(readTenantTitleName("TENANT001")).rejects.toThrow(
      "NEXT_REDIRECT"
    );
  });
});
