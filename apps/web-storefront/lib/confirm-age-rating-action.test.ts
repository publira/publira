import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockReadAgeRatingConfirmation,
  mockRefresh,
  mockSetAgeRatingConfirmation,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockReadAgeRatingConfirmation: vi.fn(),
  mockRefresh: vi.fn(),
  mockSetAgeRatingConfirmation: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./age-rating-confirmation-cookie", () => ({
  readAgeRatingConfirmation: mockReadAgeRatingConfirmation,
  setAgeRatingConfirmation: mockSetAgeRatingConfirmation,
}));

const form = (value?: string): FormData => {
  const data = new FormData();

  if (value !== undefined) {
    data.set("rating", value);
  }

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockReadAgeRatingConfirmation.mockResolvedValue({ unknown: false });
});

describe("confirmAgeRatingAction", () => {
  it("stores the rating this browser confirms and re-renders the route", async () => {
    const { confirmAgeRatingAction } =
      await import("./confirm-age-rating-action");

    await expect(confirmAgeRatingAction(form("r15"))).resolves.toBeUndefined();

    expect(mockSetAgeRatingConfirmation).toHaveBeenCalledOnce();
    expect(mockSetAgeRatingConfirmation).toHaveBeenCalledWith({
      named: "r15",
      unknown: false,
    });
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("keeps what the browser had confirmed before", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r18",
      unknown: false,
    });

    const { confirmAgeRatingAction } =
      await import("./confirm-age-rating-action");

    await confirmAgeRatingAction(form("unknown"));

    expect(mockSetAgeRatingConfirmation).toHaveBeenCalledWith({
      named: "r18",
      unknown: true,
    });
  });

  it.each<[string, string | undefined]>([
    ["a rating that needs no confirmation", "all"],
    ["a rating this build does not name", "r21"],
    ["an empty rating", ""],
    ["no rating at all", undefined],
  ])("ignores %s without writing the cookie", async (_label, value) => {
    const { confirmAgeRatingAction } =
      await import("./confirm-age-rating-action");

    await expect(confirmAgeRatingAction(form(value))).resolves.toBeUndefined();

    expect(mockSetAgeRatingConfirmation).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it("is refused before the cookie is written", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { confirmAgeRatingAction } =
      await import("./confirm-age-rating-action");

    await expect(confirmAgeRatingAction(form("r18"))).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockSetAgeRatingConfirmation).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
