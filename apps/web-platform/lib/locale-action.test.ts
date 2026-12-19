import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockCookies, mockSet } = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCookies: vi.fn(),
  mockSet: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

const importAction = () => import("./locale-action");

const importOptions = async () => {
  const { localeCookieOptions } = await import("@publira/locale/locale-cookie");

  return localeCookieOptions();
};

describe("setPlatformLocaleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockCookies.mockResolvedValue({ set: mockSet });
  });

  it("stores a supported locale in the cookie", async () => {
    const { setPlatformLocaleAction } = await importAction();

    await setPlatformLocaleAction(formData({ locale: "en" }));

    // The whole option object, so `sameSite` / `path` / `maxAge` / `httpOnly`
    // cannot drift between the Action and the contract pinned in locale.test.ts.
    expect(mockSet).toHaveBeenCalledWith(
      "publira_locale",
      "en",
      await importOptions()
    );
  });

  it("stores ja as an explicit choice rather than clearing the cookie", async () => {
    const { setPlatformLocaleAction } = await importAction();

    await setPlatformLocaleAction(formData({ locale: "ja" }));

    expect(mockSet).toHaveBeenCalledWith(
      "publira_locale",
      "ja",
      expect.anything()
    );
  });

  it.each([["fr"], ["ja-JP"], [""], ["<script>"]])(
    "ignores the forged value %j instead of writing it",
    async (locale) => {
      const { setPlatformLocaleAction } = await importAction();

      await setPlatformLocaleAction(formData({ locale }));

      expect(mockSet).not.toHaveBeenCalled();
    }
  );

  it("ignores a submission with no locale field", async () => {
    const { setPlatformLocaleAction } = await importAction();

    await setPlatformLocaleAction(formData({}));

    expect(mockSet).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before writing the cookie", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { setPlatformLocaleAction } = await importAction();

    await expect(
      setPlatformLocaleAction(formData({ locale: "en" }))
    ).rejects.toThrow("forbidden");

    expect(mockSet).not.toHaveBeenCalled();
  });
});
