import { Code, ConnectError } from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ageRatingLeftToConfirm,
  getReaderProvenAgeRating,
  readerHasBirthDate,
} from "./reader-age";

const {
  mockGetMe,
  mockGetTenantDisplayTimeZone,
  mockReadAgeRatingConfirmation,
} = vi.hoisted(() => ({
  mockGetMe: vi.fn(),
  mockGetTenantDisplayTimeZone: vi.fn(),
  mockReadAgeRatingConfirmation: vi.fn(),
}));

vi.mock("./age-rating-confirmation-cookie", () => ({
  readAgeRatingConfirmation: mockReadAgeRatingConfirmation,
}));

vi.mock("./auth", () => ({
  getMe: mockGetMe,
}));

vi.mock("./tenant", () => ({
  getTenantDisplayTimeZone: mockGetTenantDisplayTimeZone,
}));

/** What Next.js rejects `cookies()` with once a prerender is over. */
const prerenderEnd = () =>
  Object.assign(new Error("During prerendering, `cookies()` rejects"), {
    digest: "HANGING_PROMISE_REJECTION",
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getReaderProvenAgeRating", () => {
  beforeEach(() => {
    mockGetMe.mockReset();
    mockGetTenantDisplayTimeZone.mockReset();
    mockGetTenantDisplayTimeZone.mockResolvedValue("UTC");
  });

  it("reads the rating an adult reader's stored date carries", async () => {
    mockGetMe.mockResolvedValueOnce({
      birthDate: "1990-04-02",
      name: "Alice",
      publicId: "U001",
      role: "reader",
    });

    await expect(getReaderProvenAgeRating("TENANT_001")).resolves.toBe("r18");
  });

  it.each([
    { proven: "r15", timeZone: "UTC" },
    { proven: "r18", timeZone: "Asia/Tokyo" },
  ])(
    "counts the age on the tenant's calendar day, which proves $proven in $timeZone",
    async ({ proven, timeZone }) => {
      vi.useFakeTimers();
      vi.setSystemTime(
        // The eve of the reader's 18th birthday in UTC, the birthday in Tokyo.
        Temporal.Instant.from("2026-04-01T15:30:00Z").epochMilliseconds
      );
      mockGetTenantDisplayTimeZone.mockResolvedValue(timeZone);
      mockGetMe.mockResolvedValueOnce({ birthDate: "2008-04-02" });

      await expect(getReaderProvenAgeRating("TENANT_001")).resolves.toBe(
        proven
      );
      expect(mockGetTenantDisplayTimeZone).toHaveBeenCalledExactlyOnceWith(
        "TENANT_001"
      );
    }
  );

  it("proves nothing for a guest or a reader who has given no date", async () => {
    mockGetMe.mockResolvedValueOnce(null);
    await expect(
      getReaderProvenAgeRating("TENANT_001")
    ).resolves.toBeUndefined();

    mockGetMe.mockResolvedValueOnce({
      birthDate: "",
      name: "Alice",
      publicId: "U001",
      role: "reader",
    });
    await expect(
      getReaderProvenAgeRating("TENANT_001")
    ).resolves.toBeUndefined();
  });

  it("proves nothing and logs the failure rather than rejecting when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const failure = new Error("upstream is down");
    mockGetMe.mockRejectedValueOnce(failure);

    await expect(
      getReaderProvenAgeRating("TENANT_001")
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("getReaderProvenAgeRating"),
      failure
    );
  });

  it("leaves the end of a prerender to Next.js", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const end = prerenderEnd();
    mockGetMe.mockRejectedValueOnce(end);

    await expect(getReaderProvenAgeRating("TENANT_001")).rejects.toBe(end);
    expect(warn).not.toHaveBeenCalled();
  });

  it("proves nothing for a session the API turned away, and logs nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    await expect(
      getReaderProvenAgeRating("TENANT_001")
    ).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("readerHasBirthDate", () => {
  beforeEach(() => {
    mockGetMe.mockReset();
  });

  it("separates a stored date from none at all", async () => {
    mockGetMe.mockResolvedValueOnce({ birthDate: "2015-01-01" });
    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(true);

    mockGetMe.mockResolvedValueOnce({ birthDate: " " });
    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(false);
  });

  it("answers false and logs the failure rather than rejecting when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const failure = new Error("upstream is down");
    mockGetMe.mockRejectedValueOnce(failure);

    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(false);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("readerHasBirthDate"),
      failure
    );
  });

  it("leaves the end of a prerender to Next.js", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const end = prerenderEnd();
    mockGetMe.mockRejectedValueOnce(end);

    await expect(readerHasBirthDate("TENANT_001")).rejects.toBe(end);
    expect(warn).not.toHaveBeenCalled();
  });

  it("answers false for a session the API turned away, and logs nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("ageRatingLeftToConfirm", () => {
  beforeEach(() => {
    mockGetMe.mockReset();
    mockGetTenantDisplayTimeZone.mockReset();
    mockGetTenantDisplayTimeZone.mockResolvedValue("UTC");
    mockReadAgeRatingConfirmation.mockReset();
    mockReadAgeRatingConfirmation.mockResolvedValue({ unknown: false });
  });

  it("asks nothing on a page without a rating, and reads neither the cookie nor the session", async () => {
    await expect(
      ageRatingLeftToConfirm("TENANT_001", undefined)
    ).resolves.toBeUndefined();

    expect(mockReadAgeRatingConfirmation).not.toHaveBeenCalled();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("asks a reader who has neither confirmed nor proven the rating", async () => {
    mockGetMe.mockResolvedValueOnce(null);

    await expect(ageRatingLeftToConfirm("TENANT_001", "r15")).resolves.toBe(
      "r15"
    );
  });

  it("opens on this browser's confirmation without reading the session", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r18",
      unknown: false,
    });

    await expect(
      ageRatingLeftToConfirm("TENANT_001", "r15")
    ).resolves.toBeUndefined();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("keeps an r18 page closed on an r15 confirmation", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r15",
      unknown: false,
    });
    mockGetMe.mockResolvedValueOnce(null);

    await expect(ageRatingLeftToConfirm("TENANT_001", "r18")).resolves.toBe(
      "r18"
    );
  });

  it("opens for a reader whose birth date proves the rating", async () => {
    mockGetMe.mockResolvedValueOnce({ birthDate: "1990-04-02" });

    await expect(
      ageRatingLeftToConfirm("TENANT_001", "r18")
    ).resolves.toBeUndefined();
  });

  it("keeps a rating this build does not know closed until it is confirmed itself", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r18",
      unknown: false,
    });
    mockGetMe.mockResolvedValueOnce({ birthDate: "1990-04-02" });

    await expect(ageRatingLeftToConfirm("TENANT_001", "unknown")).resolves.toBe(
      "unknown"
    );

    mockReadAgeRatingConfirmation.mockResolvedValueOnce({ unknown: true });

    await expect(
      ageRatingLeftToConfirm("TENANT_001", "unknown")
    ).resolves.toBeUndefined();
  });
});
