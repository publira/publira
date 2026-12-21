import { describe, expect, it } from "vitest";

import { documentationUrl, documentationVersion } from "./help";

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
  it("leads to an English page without a locale segment", () => {
    expect(documentationUrl("/console/catalog/labels", "en", "0.9.2")).toBe(
      "https://www.publira.dev/docs/v0.9/console/catalog/labels"
    );
  });

  it("keeps an English anchor as it is", () => {
    expect(documentationUrl("/console#signing-in", "en", "0.9.2")).toBe(
      "https://www.publira.dev/docs/v0.9/console#signing-in"
    );
  });

  it("leads to the section's anchor in the console's display language", () => {
    expect(
      documentationUrl(
        "/console/catalog/labels#creating-a-label",
        "en",
        "0.9.2"
      )
    ).toBe(
      "https://www.publira.dev/docs/v0.9/console/catalog/labels#creating-a-label"
    );
    expect(
      decodeURI(
        documentationUrl(
          "/console/catalog/labels#creating-a-label",
          "ja",
          "0.9.2"
        )
      )
    ).toBe(
      "https://www.publira.dev/ja/docs/v0.9/console/catalog/labels#レーベルの作成"
    );
    expect(
      decodeURI(
        documentationUrl("/console/setup/settings#general", "zh-Hant", "0.9.2")
      )
    ).toBe(
      "https://www.publira.dev/zh-Hant/docs/v0.9/console/setup/settings#一般"
    );
  });

  it("reads the documentation of main for a prerelease", () => {
    expect(documentationUrl("/mobile-app/app-links", "ko", "1.0.0-rc.1")).toBe(
      "https://www.publira.dev/ko/docs/next/mobile-app/app-links"
    );
  });
});
