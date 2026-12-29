import { describe, expect, it } from "vitest";

import {
  closesAutomatically,
  currentRoyaltyPeriod,
  defaultOpenRoyaltyPeriod,
  isRoyaltyPeriodOver,
  royaltyCloseState,
  royaltyPeriodLastDay,
  scheduledRoyaltyCloseDate,
  shiftRoyaltyPeriod,
} from "./royalty-period";
import type { RoyaltyClosePolicy } from "./royalty-period";

const manual: RoyaltyClosePolicy = { automaticSince: "", closeMode: "manual" };

const automatic = (
  automaticSince: string,
  autoCloseDay = 5
): RoyaltyClosePolicy => ({
  autoCloseDay,
  automaticSince,
  closeMode: "automatic",
});

describe("currentRoyaltyPeriod", () => {
  it("counts the month in the tenant's zone, not in UTC", () => {
    const now = Temporal.Instant.from("2026-08-31T16:00:00Z");

    expect(currentRoyaltyPeriod("UTC", now)).toBe("2026-08");
    expect(currentRoyaltyPeriod("Asia/Tokyo", now)).toBe("2026-09");
  });

  it.each([
    // EST (UTC-5) since the 1st, so 04:30Z is still 23:30 on the 30th.
    ["2026-12-01T04:30:00Z", "2026-11"],
    // EDT (UTC-4) since the 8th, so 04:30Z is already 00:30 on the 1st.
    ["2026-04-01T04:30:00Z", "2026-04"],
  ])(
    "counts %s in %s, with the offset New York is on at the month's end",
    (at, period) => {
      expect(
        currentRoyaltyPeriod("America/New_York", Temporal.Instant.from(at))
      ).toBe(period);
    }
  );
});

describe("shiftRoyaltyPeriod", () => {
  it("crosses a year in either direction", () => {
    expect(shiftRoyaltyPeriod("2026-12", 1)).toBe("2027-01");
    expect(shiftRoyaltyPeriod("2026-01", -1)).toBe("2025-12");
  });
});

describe("royaltyPeriodLastDay", () => {
  it("names the last day of a short month", () => {
    expect(royaltyPeriodLastDay("2028-02")).toBe("2028-02-29");
    expect(royaltyPeriodLastDay("2026-09")).toBe("2026-09-30");
  });
});

describe("isRoyaltyPeriodOver", () => {
  const period = "2026-08";
  const endsAt = "2026-09-01T00:00:00+09:00";

  it("waits five minutes past the end the server answered", () => {
    expect(
      isRoyaltyPeriodOver(
        period,
        "Asia/Tokyo",
        endsAt,
        Temporal.Instant.from("2026-08-31T15:04:59Z")
      )
    ).toBe(false);
    expect(
      isRoyaltyPeriodOver(
        period,
        "Asia/Tokyo",
        endsAt,
        Temporal.Instant.from("2026-08-31T15:05:00Z")
      )
    ).toBe(true);
  });

  it("counts from an end a closed month fixed away from midnight", () => {
    const now = Temporal.Instant.from("2026-08-31T15:10:00Z");

    expect(
      isRoyaltyPeriodOver(
        period,
        "Asia/Tokyo",
        "2026-09-01T00:06:00+09:00",
        now
      )
    ).toBe(false);
  });

  it("falls back to midnight in the tenant's zone without an answered end", () => {
    expect(
      isRoyaltyPeriodOver(
        period,
        "Asia/Tokyo",
        "",
        Temporal.Instant.from("2026-08-31T15:04:59Z")
      )
    ).toBe(false);
    expect(
      isRoyaltyPeriodOver(
        period,
        "Asia/Tokyo",
        "",
        Temporal.Instant.from("2026-08-31T15:05:00Z")
      )
    ).toBe(true);
  });

  it.each([
    ["2026-03", "2026-04-01T04:04:59Z", "2026-04-01T04:05:00Z"],
    ["2026-11", "2026-12-01T05:04:59Z", "2026-12-01T05:05:00Z"],
  ])(
    "falls back to midnight after the clocks changed during %s",
    (changedPeriod, before, after) => {
      expect(
        isRoyaltyPeriodOver(
          changedPeriod,
          "America/New_York",
          "",
          Temporal.Instant.from(before)
        )
      ).toBe(false);
      expect(
        isRoyaltyPeriodOver(
          changedPeriod,
          "America/New_York",
          "",
          Temporal.Instant.from(after)
        )
      ).toBe(true);
    }
  );
});

describe("closesAutomatically", () => {
  it("is false for a manual tenant", () => {
    expect(closesAutomatically("2026-08", manual, "UTC")).toBe(false);
  });

  it("covers a month that ended after automatic closing was switched on", () => {
    expect(
      closesAutomatically("2026-08", automatic("2026-08-15T00:00:00Z"), "UTC")
    ).toBe(true);
  });

  it("leaves a month that ended before the switch to a person", () => {
    expect(
      closesAutomatically("2026-07", automatic("2026-08-15T00:00:00Z"), "UTC")
    ).toBe(false);
  });

  it("leaves a month that ended at the very instant of the switch to a person", () => {
    expect(
      closesAutomatically("2026-08", automatic("2026-09-01T00:00:00Z"), "UTC")
    ).toBe(false);
    expect(
      closesAutomatically("2026-08", automatic("2026-08-31T23:59:59Z"), "UTC")
    ).toBe(true);
  });

  it.each([
    ["2026-03", "2026-04-01T03:59:59Z", "2026-04-01T04:00:00Z"],
    ["2026-11", "2026-12-01T04:59:59Z", "2026-12-01T05:00:00Z"],
  ])(
    "ends %s at the tenant's midnight after the clocks changed during it",
    (period, justBefore, end) => {
      expect(
        closesAutomatically(period, automatic(justBefore), "America/New_York")
      ).toBe(true);
      expect(
        closesAutomatically(period, automatic(end), "America/New_York")
      ).toBe(false);
    }
  );

  it.each(["", "2026-08-15"])(
    "is false when the instant of the switch reads %j",
    (automaticSince) => {
      expect(
        closesAutomatically("2026-08", automatic(automaticSince), "UTC")
      ).toBe(false);
    }
  );

  it("is false in automatic mode without a close day", () => {
    expect(
      closesAutomatically(
        "2026-08",
        { automaticSince: "2026-08-15T00:00:00Z", closeMode: "automatic" },
        "UTC"
      )
    ).toBe(false);
  });
});

describe("scheduledRoyaltyCloseDate", () => {
  it("is the chosen day of the following month", () => {
    expect(scheduledRoyaltyCloseDate("2026-12", 28)).toBe("2027-01-28");
  });
});

describe("defaultOpenRoyaltyPeriod", () => {
  it("opens last month for a tenant that has closed nothing", () => {
    expect(defaultOpenRoyaltyPeriod(undefined, "2026-09")).toBe("2026-08");
  });

  it("opens the month after the newest closed one", () => {
    expect(defaultOpenRoyaltyPeriod("2026-06", "2026-09")).toBe("2026-07");
  });

  it("stops at the current month", () => {
    expect(defaultOpenRoyaltyPeriod("2026-08", "2026-09")).toBe("2026-09");
  });
});

describe("royaltyCloseState", () => {
  const now = Temporal.Instant.from("2026-09-10T00:00:00Z");
  const augustEnd = "2026-09-01T00:00:00Z";
  const septemberEnd = "2026-10-01T00:00:00Z";

  it("offers the close of a month that is over for a manual tenant", () => {
    expect(royaltyCloseState("2026-08", manual, "UTC", augustEnd, now)).toEqual(
      { kind: "ready" }
    );
  });

  it("says when a running month can be closed", () => {
    expect(
      royaltyCloseState("2026-09", manual, "UTC", septemberEnd, now)
    ).toEqual({ kind: "in-progress", lastDay: "2026-09-30" });
  });

  it("keeps a month that ended a minute ago in progress", () => {
    const minuteAfter = Temporal.Instant.from("2026-09-01T00:01:00Z");

    expect(
      royaltyCloseState("2026-08", manual, "UTC", augustEnd, minuteAfter)
    ).toEqual({ kind: "in-progress", lastDay: "2026-08-31" });
  });

  it("offers the close of a month that ended ten minutes ago", () => {
    const tenMinutesAfter = Temporal.Instant.from("2026-09-01T00:10:00Z");

    expect(
      royaltyCloseState("2026-08", manual, "UTC", augustEnd, tenMinutesAfter)
    ).toEqual({ kind: "ready" });
  });

  it("names the automatic close date instead of offering the close", () => {
    const policy = automatic("2026-01-01T00:00:00Z", 5);

    expect(royaltyCloseState("2026-08", policy, "UTC", augustEnd, now)).toEqual(
      { closeDate: "2026-09-05", kind: "automatic" }
    );
    expect(
      royaltyCloseState("2026-09", policy, "UTC", septemberEnd, now)
    ).toEqual({ closeDate: "2026-10-05", kind: "automatic" });
  });

  it("offers the close of a month automatic closing never covered", () => {
    const policy = automatic("2026-09-01T00:00:00Z");

    expect(
      royaltyCloseState("2026-07", policy, "UTC", "2026-08-01T00:00:00Z", now)
    ).toEqual({ kind: "ready" });
  });

  it("ends a month the clocks changed in at the tenant's midnight", () => {
    const beforeMargin = Temporal.Instant.from("2026-04-01T04:04:59Z");

    expect(
      royaltyCloseState(
        "2026-03",
        automatic("2026-04-01T03:59:59Z"),
        "America/New_York",
        "",
        beforeMargin
      )
    ).toEqual({ closeDate: "2026-04-05", kind: "automatic" });
    expect(
      royaltyCloseState(
        "2026-03",
        automatic("2026-04-01T04:00:00Z"),
        "America/New_York",
        "",
        beforeMargin
      )
    ).toEqual({ kind: "in-progress", lastDay: "2026-03-31" });
  });
});
