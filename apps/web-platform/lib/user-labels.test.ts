import { describe, expect, it } from "vitest";

import { getEndUserStatusTone } from "./user-labels";

describe("platform-end-user-labels", () => {
  describe("getEndUserStatusTone", () => {
    it("should return success tone for active", () => {
      expect(getEndUserStatusTone("active")).toBe("success");
    });

    it("should return destructive tone for suspended", () => {
      expect(getEndUserStatusTone("suspended")).toBe("destructive");
    });

    it("should return info tone for unknown statuses", () => {
      expect(getEndUserStatusTone("inactive")).toBe("info");
      expect(getEndUserStatusTone("unknown")).toBe("info");
    });
  });
});
