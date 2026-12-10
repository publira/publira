// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadsGoogleTagOn } from "#lib/google-tag-scripts";

const { mockReloadDocument, mockUsePathname } = vi.hoisted(() => ({
  mockReloadDocument: vi.fn(),
  mockUsePathname: vi.fn(() => "/"),
}));

vi.mock("#lib/reload-document", () => ({
  reloadDocument: mockReloadDocument,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
}));

// `next/script` loads after hydration, so the scripts are stood in for by
// elements that say which one would have loaded.
vi.mock("next/script", () => ({
  default: ({ id }: { id: string }) => <i data-script={id} />,
}));

vi.mock("@next/third-parties/google", () => ({
  GoogleTagManager: ({ gtmId }: { gtmId: string }) => <i data-gtm={gtmId} />,
}));

const scripts = {
  ga4: {
    measurementId: "G-ABC123DEF4",
    src: "https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4",
  },
  gtm: { containerId: "GTM-ABC1234" },
};

/**
 * The components with a document of their own: what a document has held is
 * kept in module state, which a new import starts from the beginning.
 */
const freshDocument = async () => {
  vi.resetModules();

  const [{ GoogleTagLoader }, { UntaggedPage }] = await Promise.all([
    import("./google-tag-loader"),
    import("./untagged-page"),
  ]);

  return { GoogleTagLoader, UntaggedPage };
};

const loaded = (): string[] =>
  [...document.querySelectorAll<HTMLElement>("[data-script], [data-gtm]")].map(
    (element) => element.dataset.script ?? `gtm:${element.dataset.gtm}`
  );

beforeEach(() => {
  mockReloadDocument.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("UntaggedPage", () => {
  it("renders a page opened directly, with no tag started", async () => {
    const { GoogleTagLoader, UntaggedPage } = await freshDocument();
    mockUsePathname.mockReturnValue("/login");

    render(
      <>
        <UntaggedPage>
          <input aria-label="Password" type="password" />
        </UntaggedPage>
        <GoogleTagLoader {...scripts} />
      </>
    );

    expect(screen.getByLabelText("Password")).not.toBeNull();
    expect(loaded()).toEqual([]);
    expect(mockReloadDocument).not.toHaveBeenCalled();
  });

  it("renders nothing of a page reached from one that started the tag, and loads it as a new document", async () => {
    const { GoogleTagLoader, UntaggedPage } = await freshDocument();
    mockUsePathname.mockReturnValue("/");

    const { rerender } = render(
      <>
        <main>Catalogue</main>
        <GoogleTagLoader {...scripts} />
      </>
    );

    expect(loaded()).toContain("publira-gtag");

    mockUsePathname.mockReturnValue("/login");
    rerender(
      <>
        <UntaggedPage>
          <input aria-label="Password" type="password" />
        </UntaggedPage>
        <GoogleTagLoader {...scripts} />
      </>
    );

    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(mockReloadDocument).toHaveBeenCalledOnce();
  });

  it("starts the tag on the page that follows only in a new document", async () => {
    const { GoogleTagLoader, UntaggedPage } = await freshDocument();
    mockUsePathname.mockReturnValue("/login");

    const { rerender } = render(
      <>
        <UntaggedPage>
          <input aria-label="Password" type="password" />
        </UntaggedPage>
        <GoogleTagLoader {...scripts} />
      </>
    );

    // The page left behind stays in the document, hidden, as `<Activity>`
    // keeps it.
    mockUsePathname.mockReturnValue("/");
    rerender(
      <>
        <div hidden>
          <UntaggedPage>
            <input aria-label="Password" type="password" />
          </UntaggedPage>
        </div>
        <main>Catalogue</main>
        <GoogleTagLoader {...scripts} />
      </>
    );

    expect(loaded()).toEqual([]);
    expect(mockReloadDocument).toHaveBeenCalledOnce();
  });

  it("leaves a document that holds no excluded page to start the tag once the reader agrees", async () => {
    const { GoogleTagLoader } = await freshDocument();
    mockUsePathname.mockReturnValue("/");
    const cookieName = "publira_web_storefront_analytics_consent";

    render(
      <GoogleTagLoader {...scripts} consent={{ cookieName, mode: "opt_in" }} />
    );
    expect(loaded()).toEqual(["publira-gtag-consent"]);

    const { answerAnalyticsConsent } = await import("#lib/analytics-consent");
    act(() => {
      answerAnalyticsConsent(cookieName, "granted");
    });

    expect(loaded()).toContain("publira-gtag");
    expect(mockReloadDocument).not.toHaveBeenCalled();
    // oxlint-disable-next-line unicorn/no-document-cookie -- the test plays the browser the banner writes to
    document.cookie = `${cookieName}=; Max-Age=0; Path=/`;
    delete window.dataLayer;
  });
});

/** `app/[tenant_id]/[locale]`, the directory every page of the site is under. */
const LOCALE_DIR = path.dirname(import.meta.dirname);

/**
 * The bare path a page file is served at: route groups add nothing to it, and
 * a dynamic segment stands for any value, so its name will do.
 */
const barePathOf = (pageFile: string): string => {
  const segments = path
    .dirname(path.relative(LOCALE_DIR, pageFile))
    .split(path.sep)
    .filter((segment) => segment !== "." && !/^\(.+\)$/u.test(segment))
    .map((segment) =>
      segment.replace(/^\[(?:\.\.\.)?(?<name>.+)\]$/u, "$<name>")
    );

  return `/${segments.join("/")}`;
};

/** Whether a layout between the page and `LOCALE_DIR` renders `<UntaggedPage>`. */
const isUnderUntaggedLayout = (pageFile: string): boolean => {
  for (
    let dir = path.dirname(pageFile);
    dir !== path.dirname(LOCALE_DIR) && dir.startsWith(LOCALE_DIR);
    dir = path.dirname(dir)
  ) {
    const layout = path.join(dir, "layout.tsx");

    try {
      if (readFileSync(layout, "utf-8").includes("<UntaggedPage>")) {
        return true;
      }
    } catch {
      // No layout at this level.
    }
  }

  return false;
};

const pageFiles = readdirSync(LOCALE_DIR, { recursive: true })
  .map(String)
  .filter((file) => path.basename(file) === "page.tsx")
  .map((file) => path.join(LOCALE_DIR, file));

describe("the pages the Google tag leaves out", () => {
  it("finds the site's pages", () => {
    expect(pageFiles.map(barePathOf)).toEqual(
      expect.arrayContaining([
        "/",
        "/login",
        "/settings",
        "/pay/provider_id/checkout_id",
      ])
    );
  });

  it.each(pageFiles.map((file) => [barePathOf(file), file] as const))(
    "%s is under <UntaggedPage> exactly when it loads no tag",
    (barePath, file) => {
      expect(isUnderUntaggedLayout(file)).toBe(!loadsGoogleTagOn(barePath));
    }
  );
});
