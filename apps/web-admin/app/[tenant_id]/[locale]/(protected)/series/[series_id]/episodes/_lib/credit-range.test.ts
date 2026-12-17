import { describe, expect, it } from "vitest";

import { MAX_BULK_EPISODE_CREDIT_EPISODES } from "./credit-range";

describe("MAX_BULK_EPISODE_CREDIT_EPISODES", () => {
  it("matches the RPC bound so the console refuses a selection the server would", () => {
    expect(MAX_BULK_EPISODE_CREDIT_EPISODES).toBe(1000);
  });
});
