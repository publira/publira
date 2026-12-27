import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCookies, mockGetTenantDisplayLocale } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockGetTenantDisplayLocale: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: mockCookies }));

vi.mock("./public-api", () => ({
  getTenantDisplayLocale: mockGetTenantDisplayLocale,
}));

const { getActionContext } = await import("./action-messages");

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const setLocaleCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      name === "publira_locale" && value !== undefined
        ? { name, value }
        : undefined,
  });
};

const tenantFormData = (tenantId: File | string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", tenantId);

  return formData;
};

describe("getActionContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocaleCookie("ja");
  });

  it("reads the tenant ID a form posts beside the operator's locale", async () => {
    await expect(
      getActionContext(tenantFormData(` ${TENANT_ID} `))
    ).resolves.toEqual({ locale: "ja", tenantId: TENANT_ID });
    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
  });

  it("reads the tenant ID an Action takes as an argument", async () => {
    await expect(getActionContext(TENANT_ID)).resolves.toEqual({
      locale: "ja",
      tenantId: TENANT_ID,
    });
  });

  it("answers in the tenant's default language without a locale cookie", async () => {
    setLocaleCookie();
    mockGetTenantDisplayLocale.mockResolvedValueOnce("ko");

    await expect(getActionContext(tenantFormData(TENANT_ID))).resolves.toEqual({
      locale: "ko",
      tenantId: TENANT_ID,
    });
    expect(mockGetTenantDisplayLocale).toHaveBeenCalledWith(TENANT_ID);
  });

  it.each([
    ["a form without one", new FormData()],
    ["a blank one", tenantFormData(" ")],
    ["a malformed one", tenantFormData("not-a-tenant")],
    ["one posted as a file", tenantFormData(new File([TENANT_ID], "id.txt"))],
    ["a malformed argument", "not-a-tenant"],
  ])("throws for %s even with a locale cookie", async (_case, source) => {
    await expect(getActionContext(source)).rejects.toThrow(
      "tenant_id is missing or is not a tenant id"
    );
    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
  });
});
