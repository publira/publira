import { describe, expect, it } from "vitest";

import { documentationVersion, helpUrl } from "./help";

describe("documentationVersion", () => {
  it("names a release's minor version", () => {
    expect(documentationVersion("0.9.2")).toBe("v0.9");
    expect(documentationVersion("1.12.0")).toBe("v1.12");
  });

  it("reads the documentation of main for a prerelease", () => {
    expect(documentationVersion("1.0.0-rc.1")).toBe("next");
  });
});

describe("helpUrl", () => {
  it("leads an English screen to its page, without a locale segment", () => {
    expect(helpUrl("/labels", "en", "0.9.2")).toBe(
      "https://www.publira.dev/docs/v0.9/console/catalog/labels"
    );
  });

  it("names a directory's page by the directory", () => {
    expect(helpUrl("/login", "en", "0.9.2")).toBe(
      "https://www.publira.dev/docs/v0.9/console#signing-in"
    );
  });

  it("leads to the section in the console's display language", () => {
    expect(helpUrl("/labels/new", "en", "0.9.2")).toBe(
      "https://www.publira.dev/docs/v0.9/console/catalog/labels#creating-a-label"
    );
    expect(decodeURI(helpUrl("/labels/new", "ja", "0.9.2"))).toBe(
      "https://www.publira.dev/ja/docs/v0.9/console/catalog/labels#レーベルの作成"
    );
    expect(decodeURI(helpUrl("/settings", "zh-Hant", "0.9.2"))).toBe(
      "https://www.publira.dev/zh-Hant/docs/v0.9/console/setup/settings#一般"
    );
  });

  it("leads outside the console's own pages where those cover the screen", () => {
    expect(helpUrl("/integrations/app-links", "ko", "1.0.0-rc.1")).toBe(
      "https://www.publira.dev/ko/docs/next/mobile-app/app-links"
    );
  });
});
