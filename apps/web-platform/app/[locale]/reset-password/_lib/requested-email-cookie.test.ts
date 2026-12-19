import { secureCookies } from "@publira/web-session/cookie-name";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCookie, mockSetCookie } = vi.hoisted(() => ({
  mockGetCookie: vi.fn(),
  mockSetCookie: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: mockGetCookie, set: mockSetCookie }),
}));

const importCookie = () => import("./requested-email-cookie");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("writeResetPasswordRequestedEmail", () => {
  it("keeps the address in a short-lived cookie scripts cannot read", async () => {
    const {
      RESET_PASSWORD_REQUESTED_EMAIL_COOKIE,
      writeResetPasswordRequestedEmail,
    } = await importCookie();

    await writeResetPasswordRequestedEmail("operator@example.com");

    expect(mockSetCookie).toHaveBeenCalledOnce();
    expect(mockSetCookie).toHaveBeenCalledWith({
      httpOnly: true,
      maxAge: 60,
      name: RESET_PASSWORD_REQUESTED_EMAIL_COOKIE,
      path: "/",
      sameSite: "lax",
      secure: secureCookies(),
      value: "operator@example.com",
    });
  });
});

describe("readResetPasswordRequestedEmail", () => {
  it("returns the address the cookie holds", async () => {
    mockGetCookie.mockReturnValueOnce({ value: " operator@example.com " });

    const {
      RESET_PASSWORD_REQUESTED_EMAIL_COOKIE,
      readResetPasswordRequestedEmail,
    } = await importCookie();

    await expect(readResetPasswordRequestedEmail()).resolves.toBe(
      "operator@example.com"
    );
    expect(mockGetCookie).toHaveBeenCalledWith(
      RESET_PASSWORD_REQUESTED_EMAIL_COOKIE
    );
  });

  it("returns nothing for a missing cookie or one that is not an address", async () => {
    const { readResetPasswordRequestedEmail } = await importCookie();

    mockGetCookie.mockReturnValueOnce(undefined);
    await expect(readResetPasswordRequestedEmail()).resolves.toBe("");

    mockGetCookie.mockReturnValueOnce({ value: "not-an-address" });
    await expect(readResetPasswordRequestedEmail()).resolves.toBe("");
  });
});
