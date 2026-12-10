// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  readConfirmedAgeRating,
  useConfirmedAgeRating,
  writeConfirmedAgeRating,
} from "./age-rating-confirmation";

const TENANT_ID = "tenant-1";
const OTHER_TENANT_ID = "tenant-2";
const storageKey = `publira.age-rating.confirmation.${TENANT_ID}`;
const unknownStorageKey = `publira.age-rating.unknown-confirmation.${TENANT_ID}`;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("readConfirmedAgeRating", () => {
  it("Returns nothing until this browser has confirmed on this tenant", () => {
    expect(readConfirmedAgeRating(TENANT_ID)).toStrictEqual({ unknown: false });
  });

  it("Ignores a value this catalog does not name", () => {
    window.localStorage.setItem(storageKey, "all");
    expect(readConfirmedAgeRating(TENANT_ID)).toStrictEqual({ unknown: false });
  });
});

describe("writeConfirmedAgeRating", () => {
  it("Stores the rating this browser just confirmed", () => {
    expect(writeConfirmedAgeRating(TENANT_ID, "r15")).toStrictEqual({
      named: "r15",
      unknown: false,
    });
    expect(window.localStorage.getItem(storageKey)).toBe("r15");
    expect(readConfirmedAgeRating(TENANT_ID)).toStrictEqual({
      named: "r15",
      unknown: false,
    });
  });

  it("Does not lower an r18 confirmation to r15", () => {
    writeConfirmedAgeRating(TENANT_ID, "r18");
    expect(writeConfirmedAgeRating(TENANT_ID, "r15")?.named).toBe("r18");
    expect(readConfirmedAgeRating(TENANT_ID).named).toBe("r18");
  });

  it("Records an unknown rating beside the named one, under a key of its own", () => {
    writeConfirmedAgeRating(TENANT_ID, "r18");
    expect(writeConfirmedAgeRating(TENANT_ID, "unknown")).toStrictEqual({
      named: "r18",
      unknown: true,
    });
    expect(window.localStorage.getItem(storageKey)).toBe("r18");
    expect(window.localStorage.getItem(unknownStorageKey)).not.toBeNull();
  });

  it("Keeps each tenant's confirmation on that tenant", () => {
    writeConfirmedAgeRating(TENANT_ID, "r18");
    writeConfirmedAgeRating(TENANT_ID, "unknown");
    expect(readConfirmedAgeRating(OTHER_TENANT_ID)).toStrictEqual({
      unknown: false,
    });
  });

  it("Does not write when the tenant id is empty", () => {
    expect(writeConfirmedAgeRating("  ", "r15")).toBeUndefined();
    expect(window.localStorage).toHaveLength(0);
  });
});

describe("useConfirmedAgeRating", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("Adopts what storage already holds after mount", async () => {
    window.localStorage.setItem(storageKey, "r15");
    const { result } = renderHook(() => useConfirmedAgeRating(TENANT_ID));

    await waitFor(() => {
      expect(result.current.named).toBe("r15");
    });
  });

  it("Picks up a confirmation written in this tab", async () => {
    const { result } = renderHook(() => useConfirmedAgeRating(TENANT_ID));

    await waitFor(() => {
      expect(result.current).toStrictEqual({ unknown: false });
    });

    writeConfirmedAgeRating(TENANT_ID, "r18");

    await waitFor(() => {
      expect(result.current.named).toBe("r18");
    });
  });
});
