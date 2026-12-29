import { describe, expect, it } from "vitest";

import { scheduledPeriodStatus, toScheduledPeriod } from "./scheduled-period";

describe("toScheduledPeriod", () => {
  const now = Temporal.Instant.from("2026-10-04T12:00:00Z");

  it("passes an instant through, and reads a bare wall clock in the tenant's zone", async () => {
    expect(
      await toScheduledPeriod(
        { endsAt: "2026-10-05T09:00", startsAt: "2026-10-04T15:00:00Z" },
        "Asia/Tokyo",
        "en",
        now
      )
    ).toEqual({
      endsAt: "2026-10-05T00:00:00Z",
      ok: true,
      startsAt: "2026-10-04T15:00:00Z",
    });
  });

  it("reads each wall clock with the offset of its own day when the clocks change in between", async () => {
    expect(
      await toScheduledPeriod(
        { endsAt: "2026-11-01T09:00", startsAt: "2026-10-31T09:00" },
        "America/New_York",
        "en",
        now
      )
    ).toEqual({
      endsAt: "2026-11-01T14:00:00Z",
      ok: true,
      startsAt: "2026-10-31T13:00:00Z",
    });
  });

  it("refuses the period rather than read it in a stand-in zone when the tenant's cannot be read", async () => {
    expect(
      await toScheduledPeriod(
        { endsAt: "2026-10-05T09:00", startsAt: "2026-10-04T15:00:00Z" },
        null,
        "en",
        now
      )
    ).toEqual({
      message:
        "Could not load the time zone, so nothing was saved. Please try again later.",
      ok: false,
    });
  });

  it("allows a start that has already passed", async () => {
    expect(
      await toScheduledPeriod(
        { endsAt: "2026-10-05T00:00:00Z", startsAt: "2026-10-01T00:00:00Z" },
        "UTC",
        "en",
        now
      )
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["an end before the start", "2026-10-06T00:00:00Z", "2026-10-05T00:00:00Z"],
    [
      "an end equal to the start",
      "2026-10-05T00:00:00Z",
      "2026-10-05T00:00:00Z",
    ],
    ["an end already passed", "2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"],
    ["an end equal to now", "2026-10-01T00:00:00Z", "2026-10-04T12:00:00Z"],
  ])("refuses %s", async (_name, startsAt, endsAt) => {
    expect(
      await toScheduledPeriod({ endsAt, startsAt }, "UTC", "en", now)
    ).toEqual({
      fieldErrors: {
        ends_at:
          "Enter an end that is after the start and still in the future.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("asks for a start that is missing", async () => {
    expect(
      await toScheduledPeriod(
        { endsAt: "2026-10-05T00:00:00Z", startsAt: "" },
        "UTC",
        "en",
        now
      )
    ).toEqual({
      fieldErrors: { starts_at: "Enter when the period starts." },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it.each(["", "2026-10-05"])(
    "asks for an end when the posted one reads %j",
    async (endsAt) => {
      expect(
        await toScheduledPeriod(
          { endsAt, startsAt: "2026-10-04T15:00:00Z" },
          "UTC",
          "en",
          now
        )
      ).toEqual({
        fieldErrors: { ends_at: "Enter when the period ends." },
        message: "Please check the information you entered.",
        ok: false,
      });
    }
  );
});

describe("scheduledPeriodStatus", () => {
  const period = {
    endsAt: "2026-10-05T00:00:00Z",
    startsAt: "2026-10-04T00:00:00Z",
  };

  it.each([
    ["scheduled", "2026-10-03T23:59:59Z"],
    ["open", "2026-10-04T00:00:00Z"],
    ["open", "2026-10-04T23:59:59Z"],
    // Half-open: the end instant is already outside the period.
    ["ended", "2026-10-05T00:00:00Z"],
  ])("reads as %s at %s", (status, at) => {
    expect(scheduledPeriodStatus(period, Temporal.Instant.from(at))).toBe(
      status
    );
  });
});
