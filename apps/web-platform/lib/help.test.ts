import { Code, ConnectError } from "@publira/api-client/errors";
import { HelpLinkMode } from "@publira/api-client/platform/settings";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  documentationUrl,
  documentationVersion,
  readHelpLinkPolicy,
} from "./help";
import type { HelpLinkPolicy } from "./help-link-policy-shared";
import { platformSettingsCacheTag } from "./platform-settings";
import { platformSetupStatusCacheTag } from "./setup-status";

const { mockCacheTag, mockCheckSetupStatus, mockDropFailedCacheEntry } =
  vi.hoisted(() => ({
    mockCacheTag: vi.fn(),
    mockCheckSetupStatus: vi.fn(),
    mockDropFailedCacheEntry: vi.fn(),
  }));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: mockCacheTag,
}));

vi.mock("@publira/api-client/platform/client", () => ({
  createPlatformApiClient: () => ({
    auth: {},
    setup: { checkSetupStatus: mockCheckSetupStatus },
  }),
}));

vi.mock("@publira/utils/cached-read", () => ({
  dropFailedCacheEntry: mockDropFailedCacheEntry,
}));

const OFFICIAL: HelpLinkPolicy = { customBaseUrl: "", mode: "official" };

const custom = (customBaseUrl: string): HelpLinkPolicy => ({
  customBaseUrl,
  mode: "custom",
});

describe("documentationVersion", () => {
  it("names a release's minor version", () => {
    expect(documentationVersion("0.9.2")).toBe("v0.9");
    expect(documentationVersion("1.12.0")).toBe("v1.12");
  });

  it("reads the documentation of main for a prerelease", () => {
    expect(documentationVersion("1.0.0-rc.1")).toBe("next");
  });
});

describe("documentationUrl", () => {
  it("leads to an English page of the official documentation without a locale segment", () => {
    expect(
      documentationUrl("/operations/tenants", "en", OFFICIAL, "0.9.2")
    ).toBe("https://www.publira.dev/docs/v0.9/operations/tenants");
  });

  it("leads to the section's anchor in the console's display language", () => {
    expect(
      documentationUrl(
        "/operations/tenants#creating-a-tenant",
        "en",
        OFFICIAL,
        "0.9.2"
      )
    ).toBe(
      "https://www.publira.dev/docs/v0.9/operations/tenants#creating-a-tenant"
    );
    expect(
      decodeURIComponent(
        documentationUrl(
          "/operations/tenants#creating-a-tenant",
          "ja",
          OFFICIAL,
          "0.9.2"
        ) ?? ""
      )
    ).toBe(
      "https://www.publira.dev/ja/docs/v0.9/operations/tenants#テナントを作成する"
    );
  });

  it("reads the documentation of main for a prerelease", () => {
    expect(
      documentationUrl("/operations/email", "ko", OFFICIAL, "1.0.0-rc.1")
    ).toBe("https://www.publira.dev/ko/docs/next/operations/email");
  });

  it("follows a custom base with the language, the release, and the page", () => {
    expect(
      documentationUrl(
        "/operations/tenants",
        "en",
        custom("https://docs.example.com/"),
        "0.9.2"
      )
    ).toBe("https://docs.example.com/en/v0.9/operations/tenants");
    expect(
      decodeURIComponent(
        documentationUrl(
          "/operations/platform-console#multi-factor-authentication",
          "zh-Hant",
          custom("/help"),
          "0.9.2"
        ) ?? ""
      )
    ).toBe("/help/zh-Hant/v0.9/operations/platform-console#多重要素驗證");
  });

  it("leads nowhere when Help is turned off", () => {
    expect(
      documentationUrl(
        "/operations/tenants",
        "en",
        { customBaseUrl: "", mode: "disabled" },
        "0.9.2"
      )
    ).toBeNull();
  });
});

describe("readHelpLinkPolicy", () => {
  beforeEach(() => {
    mockCheckSetupStatus.mockReset();
  });

  it("answers the saved policy, tagged for both saves that change it", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({
      helpLinkPolicy: { customBaseUrl: "/help", mode: HelpLinkMode.CUSTOM },
      setupCompleted: true,
    });

    await expect(readHelpLinkPolicy()).resolves.toStrictEqual({
      customBaseUrl: "/help",
      mode: "custom",
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      platformSettingsCacheTag,
      platformSetupStatusCacheTag
    );
    expect(mockDropFailedCacheEntry).not.toHaveBeenCalled();
  });

  it("answers no policy before the platform is set up, and keeps that answer", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({
      helpLinkPolicy: { customBaseUrl: "", mode: HelpLinkMode.OFFICIAL },
      setupCompleted: false,
    });

    await expect(readHelpLinkPolicy()).resolves.toBeNull();
    expect(mockDropFailedCacheEntry).not.toHaveBeenCalled();
  });

  it("answers no policy when a set-up platform reports none it can read, and keeps nothing", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({ setupCompleted: true });

    await expect(readHelpLinkPolicy()).resolves.toBeNull();
    expect(mockDropFailedCacheEntry).toHaveBeenCalledOnce();
  });

  it("answers no policy when the read fails, and keeps nothing", async () => {
    mockCheckSetupStatus.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(readHelpLinkPolicy()).resolves.toBeNull();
    expect(mockDropFailedCacheEntry).toHaveBeenCalledOnce();
  });
});
