import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("getReaderProvenAgeRating", () => {
  beforeEach(() => {
    mockGetMe.mockReset();
    mockGetTenantDisplayTimeZone.mockReset();
    mockGetTenantDisplayTimeZone.mockResolvedValue("UTC");
  });

  it("Reads the rating an adult reader's stored date carries", async () => {
    mockGetMe.mockResolvedValueOnce({
      birthDate: "1990-04-02",
      name: "Alice",
      publicId: "U001",
      role: "reader",
    });

    await expect(getReaderProvenAgeRating("TENANT_001")).resolves.toBe("r18");
  });

  it("Proves nothing for a guest or a reader who has given no date", async () => {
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

  it("Proves nothing rather than rejecting when the read fails", async () => {
    mockGetMe.mockRejectedValueOnce(new Error("upstream is down"));

    await expect(
      getReaderProvenAgeRating("TENANT_001")
    ).resolves.toBeUndefined();
  });
});

describe("readerHasBirthDate", () => {
  beforeEach(() => {
    mockGetMe.mockReset();
  });

  it("Separates a stored date from none at all", async () => {
    mockGetMe.mockResolvedValueOnce({ birthDate: "2015-01-01" });
    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(true);

    mockGetMe.mockResolvedValueOnce({ birthDate: " " });
    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(false);
  });

  it("Answers false rather than rejecting when the read fails", async () => {
    mockGetMe.mockRejectedValueOnce(new Error("upstream is down"));

    await expect(readerHasBirthDate("TENANT_001")).resolves.toBe(false);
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

  it("Asks nothing on a page without a rating, and reads neither the cookie nor the session", async () => {
    await expect(
      ageRatingLeftToConfirm("TENANT_001", undefined)
    ).resolves.toBeUndefined();

    expect(mockReadAgeRatingConfirmation).not.toHaveBeenCalled();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("Asks a reader who has neither confirmed nor proven the rating", async () => {
    mockGetMe.mockResolvedValueOnce(null);

    await expect(ageRatingLeftToConfirm("TENANT_001", "r15")).resolves.toBe(
      "r15"
    );
  });

  it("Opens on this browser's confirmation without reading the session", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r18",
      unknown: false,
    });

    await expect(
      ageRatingLeftToConfirm("TENANT_001", "r15")
    ).resolves.toBeUndefined();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("Keeps an r18 page closed on an r15 confirmation", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValueOnce({
      named: "r15",
      unknown: false,
    });
    mockGetMe.mockResolvedValueOnce(null);

    await expect(ageRatingLeftToConfirm("TENANT_001", "r18")).resolves.toBe(
      "r18"
    );
  });

  it("Opens for a reader whose birth date proves the rating", async () => {
    mockGetMe.mockResolvedValueOnce({ birthDate: "1990-04-02" });

    await expect(
      ageRatingLeftToConfirm("TENANT_001", "r18")
    ).resolves.toBeUndefined();
  });

  it("Keeps a rating this build does not know closed until it is confirmed itself", async () => {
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
