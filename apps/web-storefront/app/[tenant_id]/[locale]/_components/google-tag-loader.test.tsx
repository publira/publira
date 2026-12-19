// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { answerAnalyticsConsent } from "#lib/analytics-consent";

const { mockUsePathname } = vi.hoisted(() => ({
  mockUsePathname: vi.fn(() => "/"),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
}));

vi.mock("next/script", () => ({
  default: ({ id, src }: { id: string; src: string }) => (
    <i data-script={id} data-src={src} />
  ),
}));

const COOKIE = "publira_web_storefront_analytics_consent";

let GoogleTagLoader: typeof import("./google-tag-loader").GoogleTagLoader;

beforeEach(async () => {
  vi.resetModules();
  mockUsePathname.mockReturnValue("/");

  ({ GoogleTagLoader } = await import("./google-tag-loader"));
});

afterEach(() => {
  cleanup();
  delete window.dataLayer;
  delete window.gtag;
  vi.unstubAllGlobals();
  // oxlint-disable-next-line unicorn/no-document-cookie -- the test plays the browser the banner writes to
  document.cookie = `${COOKIE}=; Max-Age=0; Path=/`;
});

const loaded = () =>
  [...document.querySelectorAll<HTMLElement>("[data-script]")].map(
    (script) => script.dataset.script
  );

const scripts = {
  ga4: {
    measurementId: "G-ABC123DEF4",
    src: "https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4",
  },
  gtm: { src: "https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234" },
};

describe("GoogleTagLoader", () => {
  it("loads both tags on a catalogue page", () => {
    mockUsePathname.mockReturnValue("/ja/series/01HSERIES");
    render(<GoogleTagLoader {...scripts} />);

    expect(
      document.querySelector<HTMLElement>("[data-script=publira-gtm]")?.dataset
        .src
    ).toBe(scripts.gtm.src);
    expect(
      document.querySelector<HTMLElement>("[data-script=publira-gtag]")?.dataset
        .src
    ).toBe(scripts.ga4.src);
  });

  it.each(["/login", "/en/settings/security", "/reset-password/requested"])(
    "loads nothing on %s",
    (pathname) => {
      mockUsePathname.mockReturnValue(pathname);
      render(<GoogleTagLoader {...scripts} />);

      expect(loaded()).toEqual([]);
      expect(window.dataLayer).toBeUndefined();
    }
  );

  it("reads the rewritten pathname of a prerendered shell the same way", () => {
    mockUsePathname.mockReturnValue(
      "/0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b/en/login"
    );
    render(<GoogleTagLoader {...scripts} />);

    expect(loaded()).toEqual([]);
    expect(window.dataLayer).toBeUndefined();
  });

  it("starts the tags with every signal denied when the tenant's own tool asks", () => {
    mockUsePathname.mockReturnValue("/");

    render(
      <GoogleTagLoader
        {...scripts}
        consent={{ cookieName: COOKIE, mode: "external" }}
      />
    );

    expect(loaded()).toEqual(["publira-gtm", "publira-gtag"]);
    expect(window.dataLayer?.[0]).toMatchObject({
      0: "consent",
      1: "default",
      2: { analytics_storage: "denied" },
    });
  });

  it("holds the tags back until the reader agrees on the site's banner", () => {
    mockUsePathname.mockReturnValue("/");

    render(
      <GoogleTagLoader
        {...scripts}
        consent={{ cookieName: COOKIE, mode: "opt_in" }}
      />
    );

    expect(loaded()).toEqual([]);
    expect(window.dataLayer).toHaveLength(1);

    act(() => {
      answerAnalyticsConsent(COOKIE, "denied");
    });
    expect(loaded()).toEqual([]);
    expect(window.dataLayer).toHaveLength(1);

    act(() => {
      answerAnalyticsConsent(COOKIE, "granted");
    });
    expect(loaded()).toEqual(["publira-gtm", "publira-gtag"]);
    expect(window.dataLayer?.[0]).toMatchObject({
      0: "consent",
      1: "default",
      2: { analytics_storage: "denied" },
    });
  });

  it("loads the tags at once for a reader who agreed before", () => {
    mockUsePathname.mockReturnValue("/");
    answerAnalyticsConsent(COOKIE, "granted");

    render(
      <GoogleTagLoader
        {...scripts}
        consent={{ cookieName: COOKIE, mode: "opt_in" }}
      />
    );

    expect(loaded()).toContain("publira-gtag");
    expect(window.dataLayer?.[1]).toMatchObject({
      0: "consent",
      1: "update",
      2: { analytics_storage: "granted" },
    });
  });

  it("loads only the defaults for a browser with Global Privacy Control, whatever is stored", () => {
    mockUsePathname.mockReturnValue("/");
    answerAnalyticsConsent(COOKIE, "granted");
    vi.stubGlobal("navigator", { ...navigator, globalPrivacyControl: true });

    render(
      <GoogleTagLoader
        {...scripts}
        consent={{ cookieName: COOKIE, mode: "opt_in" }}
      />
    );

    expect(loaded()).toEqual([]);
    expect(window.dataLayer).toHaveLength(1);
  });

  it("starts nothing, not even the defaults, on a page that loads no tag", () => {
    mockUsePathname.mockReturnValue("/login");

    render(
      <GoogleTagLoader
        {...scripts}
        consent={{ cookieName: COOKIE, mode: "external" }}
      />
    );

    expect(loaded()).toEqual([]);
    expect(window.dataLayer).toBeUndefined();
  });
});
