import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCookie, mockSetCookie } = vi.hoisted(() => ({
  mockGetCookie: vi.fn(),
  mockSetCookie: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: mockGetCookie,
    set: mockSetCookie,
  }),
}));

const importCookie = () => import("./age-rating-confirmation-cookie");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readAgeRatingConfirmation", () => {
  it("reads what the browser sent", async () => {
    mockGetCookie.mockReturnValueOnce({ value: "r15.unknown" });

    const { AGE_RATING_CONFIRMATION_COOKIE, readAgeRatingConfirmation } =
      await importCookie();

    await expect(readAgeRatingConfirmation()).resolves.toStrictEqual({
      named: "r15",
      unknown: true,
    });
    expect(mockGetCookie).toHaveBeenCalledWith(AGE_RATING_CONFIRMATION_COOKIE);
  });

  it("reads a browser that sent none as one that has confirmed nothing", async () => {
    mockGetCookie.mockReturnValueOnce(undefined);

    const { readAgeRatingConfirmation } = await importCookie();

    await expect(readAgeRatingConfirmation()).resolves.toStrictEqual({
      unknown: false,
    });
  });
});

describe("setAgeRatingConfirmation", () => {
  it("leaves the cookie readable by the lists that check it in the browser", async () => {
    const { AGE_RATING_CONFIRMATION_COOKIE, setAgeRatingConfirmation } =
      await importCookie();

    await setAgeRatingConfirmation({ named: "r18", unknown: false });

    expect(mockSetCookie).toHaveBeenCalledWith(
      expect.objectContaining({
        httpOnly: false,
        name: AGE_RATING_CONFIRMATION_COOKIE,
        path: "/",
        sameSite: "lax",
        value: "r18",
      })
    );
  });
});
