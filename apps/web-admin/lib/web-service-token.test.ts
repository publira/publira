import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveWebServiceToken } from "./web-service-token";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveWebServiceToken", () => {
  it("answers the configured token", () => {
    vi.stubEnv("PUBLIRA_WEB_SERVICE_TOKEN", " service-token ");

    expect(resolveWebServiceToken()).toBe("service-token");
  });

  it("answers the token in the file PUBLIRA_WEB_SERVICE_TOKEN_FILE names", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "service-token-"));
    const file = path.join(directory, "service-token");

    writeFileSync(file, "service-token\n", { mode: 0o600 });
    vi.stubEnv("PUBLIRA_WEB_SERVICE_TOKEN", undefined);
    vi.stubEnv("PUBLIRA_WEB_SERVICE_TOKEN_FILE", file);

    try {
      expect(resolveWebServiceToken()).toBe("service-token");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
  ])("refuses a token that is %s", (_, value) => {
    vi.stubEnv("PUBLIRA_WEB_SERVICE_TOKEN", value);

    expect(() => resolveWebServiceToken()).toThrow(
      /PUBLIRA_WEB_SERVICE_TOKEN is not set/u
    );
  });
});
