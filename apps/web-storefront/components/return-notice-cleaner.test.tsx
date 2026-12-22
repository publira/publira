// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ReturnNoticeCleaner } from "./return-notice-cleaner";

const PATH = "/en/series/SERIES_001/episodes/EPISODE_001";
const PARAMS = ["checkout", "session_id"];

const open = (url: string) => {
  window.history.replaceState(null, "", url);
};

const address = () =>
  window.location.pathname + window.location.search + window.location.hash;

afterEach(() => {
  cleanup();
  open("/");
});

describe("ReturnNoticeCleaner", () => {
  it("leaves the page's path when the notice owns the whole query", () => {
    open(`${PATH}?checkout=success&session_id=cs_test_1`);

    render(<ReturnNoticeCleaner params={PARAMS} />);

    expect(address()).toBe(PATH);
  });

  it("keeps the parameters and the fragment the notice does not own", () => {
    open(`${PATH}?checkout=cancelled&promotion_code=SPRING#comments`);

    render(<ReturnNoticeCleaner params={PARAMS} />);

    expect(address()).toBe(`${PATH}?promotion_code=SPRING#comments`);
  });

  it("cleans the URL again when the same outcome comes back without a remount", () => {
    open(`${PATH}?checkout=error`);
    const { rerender } = render(<ReturnNoticeCleaner params={PARAMS} />);

    open(`${PATH}?checkout=error`);
    rerender(<ReturnNoticeCleaner params={PARAMS} />);

    expect(address()).toBe(PATH);
  });
});
