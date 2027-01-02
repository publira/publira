import { describe, expect, it, vi } from "vitest";

import {
  clearSignUpReturnTo,
  readSignUpReturnTo,
  SIGN_UP_RETURN_COOKIE,
  writeSignUpReturnTo,
} from "./sign-up-return-cookie";

const { mockDeleteCookie, mockGetCookie, mockSetCookie } = vi.hoisted(() => ({
  mockDeleteCookie: vi.fn(),
  mockGetCookie: vi.fn(),
  mockSetCookie: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: mockDeleteCookie,
    get: mockGetCookie,
    set: mockSetCookie,
  }),
}));

describe("the sign-up return cookie", () => {
  it("is kept as long as the confirmation link works", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "https");

    await writeSignUpReturnTo("/series/abc");

    expect(mockSetCookie).toHaveBeenCalledWith({
      httpOnly: true,
      maxAge: 86_400,
      name: SIGN_UP_RETURN_COOKIE,
      path: "/",
      sameSite: "lax",
      secure: true,
      value: "/series/abc",
    });
  });

  it("is deleted by name", async () => {
    await clearSignUpReturnTo();

    expect(mockDeleteCookie).toHaveBeenCalledWith(SIGN_UP_RETURN_COOKIE);
  });

  it.each([
    ["a page of the site", "/series/abc", "/series/abc"],
    ["a page without its locale", "/ja/series/abc", "/series/abc"],
    ["the home page for another site", "//evil.example", "/"],
    ["the home page for the sign-in screen", "/en/login", "/"],
    ["the home page for a value past the limit", `/${"a".repeat(2048)}`, "/"],
    ["the home page without the cookie", undefined, "/"],
  ])("reads as %s", async (_case, value, expected) => {
    mockGetCookie.mockReturnValueOnce(
      value === undefined ? undefined : { value }
    );

    await expect(readSignUpReturnTo()).resolves.toBe(expected);
  });
});
