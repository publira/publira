// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { HelpLink } from "./help-link";

afterEach(cleanup);

describe("HelpLink", () => {
  it("is a link named by its children, opening the documentation in a new tab", () => {
    render(
      <HelpLink href="https://www.publira.dev/docs/next/console">
        Help for Labels (opens in a new tab)
      </HelpLink>
    );

    const link = screen.getByRole("link", {
      name: "Help for Labels (opens in a new tab)",
    });

    expect(link.getAttribute("href")).toBe(
      "https://www.publira.dev/docs/next/console"
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
  });

  it("shows the question mark and leaves the name to assistive technology", () => {
    const { container } = render(
      <HelpLink href="https://www.publira.dev/docs/next/console">Help</HelpLink>
    );

    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );
    expect(screen.getByText("Help").className).toContain("sr-only");
  });
});
