import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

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

  it("answers the token in the file PUBLIRA_PLATFORM_SERVICE_TOKEN_FILE names", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "service-token-"));
    const file = path.join(directory, "service-token");

    writeFileSync(file, "service-token\n", { mode: 0o600 });
    vi.stubEnv("PUBLIRA_PLATFORM_SERVICE_TOKEN", undefined);
    vi.stubEnv("PUBLIRA_PLATFORM_SERVICE_TOKEN_FILE", file);

    try {
      expect(resolvePlatformServiceToken()).toBe("service-token");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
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
