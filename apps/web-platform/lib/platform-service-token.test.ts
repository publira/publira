import { afterEach, describe, expect, it, vi } from "vitest";

import { resolvePlatformServiceToken } from "./platform-service-token";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolvePlatformServiceToken", () => {
  it("answers the configured token", () => {
    vi.stubEnv("PUBLIRA_PLATFORM_SERVICE_TOKEN", " service-token ");

    expect(resolvePlatformServiceToken()).toBe("service-token");
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
  ])("refuses a token that is %s", (_, value) => {
    vi.stubEnv("PUBLIRA_PLATFORM_SERVICE_TOKEN", value);

    expect(() => resolvePlatformServiceToken()).toThrow(
      /PUBLIRA_PLATFORM_SERVICE_TOKEN is not set/u
    );
  });
});
