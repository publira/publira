import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRedirect, mockVerifyPublicEmail } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockVerifyPublicEmail: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({ verifyPublicEmail: mockVerifyPublicEmail }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "d".repeat(64);

const verifyForm = (submittedToken = token): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("tenantId", tenantId);
  data.set("token", submittedToken);

  return data;
};

describe("verifyEmailAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports a confirmed address in place of the token", async () => {
    mockVerifyPublicEmail.mockResolvedValueOnce(true);

    const { verifyEmailAction } = await import("./actions");

    await expect(verifyEmailAction(null, verifyForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/verify?status=verified"
    );
    expect(mockVerifyPublicEmail).toHaveBeenCalledWith(token, tenantId);
  });

  it("reports a token the API refused as a failed confirmation", async () => {
    mockVerifyPublicEmail.mockResolvedValueOnce(false);

    const { verifyEmailAction } = await import("./actions");

    await expect(verifyEmailAction(null, verifyForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/verify?status=failed"
    );
  });

  it("answers a malformed token on the form without calling the API", async () => {
    const { verifyEmailAction } = await import("./actions");

    await expect(
      verifyEmailAction(null, verifyForm("not-a-token"))
    ).resolves.toMatchObject({ ok: false });
    expect(mockVerifyPublicEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before spending the token", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { verifyEmailAction } = await import("./actions");

    await expect(verifyEmailAction(null, verifyForm())).rejects.toThrow(
      "forbidden"
    );
    expect(mockVerifyPublicEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
