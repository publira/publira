import { getLocales } from "@publira/i18n";
import { describe, expect, it } from "vitest";

import {
  isLocaleExemptPathname,
  localeAlternates,
  publishedLocaleAlternates,
  splitLocalePathname,
  toBarePathname,
  withLocalePrefix,
} from "./locale-path";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ALL_LOCALES = getLocales();

describe("splitLocalePathname", () => {
  it("splits the leading locale off the path", () => {
    expect(splitLocalePathname("/ja/series/SR01")).toEqual({
      locale: "ja",
      pathname: "/series/SR01",
    });
    expect(splitLocalePathname("/en")).toEqual({
      locale: "en",
      pathname: "/",
    });
  });

  it("answers a null locale and the whole path when the path names no supported locale", () => {
    expect(splitLocalePathname("/series/SR01")).toEqual({
      locale: null,
      pathname: "/series/SR01",
    });
    expect(splitLocalePathname("/")).toEqual({ locale: null, pathname: "/" });
    // An unsupported locale code is not a locale either.
    expect(splitLocalePathname("/fr/series")).toEqual({
      locale: null,
      pathname: "/fr/series",
    });
  });
});

describe("withLocalePrefix", () => {
  it("adds the prefix of every locale but the tenant's default", () => {
    expect(withLocalePrefix("ja", "ja", "/series")).toBe("/series");
    expect(withLocalePrefix("en", "ja", "/")).toBe("/en");
    expect(withLocalePrefix("ja", "ja", "/settings?tab=1#top")).toBe(
      "/settings?tab=1#top"
    );
    expect(withLocalePrefix("ja", "en", "/settings")).toBe("/ja/settings");
  });

  it("keeps the prefix of every locale while the tenant default is unknown", () => {
    expect(withLocalePrefix("ja", null, "/series")).toBe("/ja/series");
    expect(withLocalePrefix("en", null, "/")).toBe("/en");
    expect(withLocalePrefix("ja", null, "https://example.com/series")).toBe(
      "https://example.com/series"
    );
  });

  it("returns an href that leaves the app, or stays on the page, as it is", () => {
    expect(withLocalePrefix("ja", "ja", "https://example.com/series")).toBe(
      "https://example.com/series"
    );
    expect(withLocalePrefix("ja", "ja", "//example.com")).toBe("//example.com");
    expect(withLocalePrefix("ja", "ja", "#section")).toBe("#section");
  });
});

describe("localeAlternates", () => {
  it("names the default locale canonical at its unprefixed path", () => {
    expect(localeAlternates("ja", "ja", ALL_LOCALES, "/series/SR01")).toEqual({
      canonical: "/series/SR01",
      languages: {
        en: "/en/series/SR01",
        ja: "/series/SR01",
        ko: "/ko/series/SR01",
        "x-default": "/series/SR01",
        "zh-Hans": "/zh-Hans/series/SR01",
        "zh-Hant": "/zh-Hant/series/SR01",
      },
    });
  });

  it("names a non-default locale canonical at its own prefixed path", () => {
    const alternates = localeAlternates(
      "en",
      "ja",
      ALL_LOCALES,
      "/series/SR01"
    );

    expect(alternates.canonical).toBe("/en/series/SR01");
    expect(alternates.languages["x-default"]).toBe("/series/SR01");
  });

  it("follows the tenant's default rather than a fixed one", () => {
    expect(localeAlternates("ja", "en", ALL_LOCALES, "/")).toEqual({
      canonical: "/ja",
      languages: {
        en: "/",
        ja: "/ja",
        ko: "/ko",
        "x-default": "/",
        "zh-Hans": "/zh-Hans",
        "zh-Hant": "/zh-Hant",
      },
    });
  });

  it("names only the locales the tenant offers", () => {
    expect(localeAlternates("en", "ja", ["ja", "en"], "/series/SR01")).toEqual({
      canonical: "/en/series/SR01",
      languages: {
        en: "/en/series/SR01",
        ja: "/series/SR01",
        "x-default": "/series/SR01",
      },
    });
  });
});

describe("publishedLocaleAlternates", () => {
  it("lists only the published locales and keeps the default as x-default", () => {
    expect(
      publishedLocaleAlternates(
        "ja",
        ALL_LOCALES,
        "/privacy",
        ["en", "ja"],
        "en"
      )
    ).toEqual({
      canonical: "/en/privacy",
      languages: {
        en: "/en/privacy",
        ja: "/privacy",
        "x-default": "/privacy",
      },
    });
  });

  it("points canonical and x-default at the served language when the default is unpublished", () => {
    expect(
      publishedLocaleAlternates("ja", ALL_LOCALES, "/privacy", ["en"], "en")
    ).toEqual({
      canonical: "/en/privacy",
      languages: {
        en: "/en/privacy",
        "x-default": "/en/privacy",
      },
    });
  });

  it("includes the served locale when the alternate list omitted it", () => {
    expect(
      publishedLocaleAlternates("en", ALL_LOCALES, "/terms", [], "ja")
    ).toEqual({
      canonical: "/ja/terms",
      languages: {
        ja: "/ja/terms",
        "x-default": "/ja/terms",
      },
    });
  });

  it("leaves out a translation in a locale the tenant does not offer", () => {
    expect(
      publishedLocaleAlternates(
        "ja",
        ["ja", "en"],
        "/privacy",
        ["en", "ja", "ko"],
        "ja"
      )
    ).toEqual({
      canonical: "/privacy",
      languages: {
        en: "/en/privacy",
        ja: "/privacy",
        "x-default": "/privacy",
      },
    });
  });
});

describe("toBarePathname", () => {
  it("reads the same bare path from the rewritten path and from the public one", () => {
    expect(toBarePathname(`/${TENANT_ID}/ja/settings/follows`)).toBe(
      "/settings/follows"
    );
    expect(toBarePathname("/ja/settings/follows")).toBe("/settings/follows");
    expect(toBarePathname("/ja")).toBe("/");
  });
});

describe("isLocaleExemptPathname", () => {
  it("exempts only the paths served outside the locale segment", () => {
    expect(isLocaleExemptPathname("/theme.css")).toBe(true);
    expect(isLocaleExemptPathname("/api/v1/revalidate")).toBe(true);
    expect(isLocaleExemptPathname("/.well-known/assetlinks.json")).toBe(true);
    expect(isLocaleExemptPathname("/robots.txt")).toBe(true);
    expect(isLocaleExemptPathname("/sitemap.xml")).toBe(true);
    expect(isLocaleExemptPathname("/sitemap/1.xml")).toBe(true);
    expect(isLocaleExemptPathname("/ja/series")).toBe(false);
    expect(isLocaleExemptPathname("/")).toBe(false);
  });
});
