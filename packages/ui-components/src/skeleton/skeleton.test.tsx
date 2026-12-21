// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Button } from "../button";
import {
  Skeleton,
  SkeletonButton,
  SkeletonCard,
  SkeletonLine,
  SkeletonText,
} from "./skeleton";

afterEach(cleanup);

/** The classes that set the height (and an icon button's width) of a box. */
const boxClasses = (element: Element | null): string[] =>
  [...(element?.classList ?? [])]
    .filter((name) => /^(?:pointer-coarse:)?(?:h|size)-/u.test(name))
    .toSorted();

describe("Skeleton components", () => {
  it("Skeleton carries the aria-hidden attribute", () => {
    render(<Skeleton data-testid="sk" />);

    const el = screen.getByTestId("sk");
    expect(el.getAttribute("aria-hidden")).toBe("true");
  });

  it("SkeletonLine renders as a span that fits inside a line", () => {
    const { container } = render(<SkeletonLine className="h-7 w-64" />);

    const el = container.firstElementChild;
    expect(el?.tagName).toBe("SPAN");
    expect(el?.getAttribute("aria-hidden")).toBe("true");
    expect(el?.classList.contains("inline-block")).toBe(true);
    expect(el?.classList.contains("align-middle")).toBe(true);
    expect(el?.classList.contains("h-7")).toBe(true);
  });

  it("SkeletonLine's animation respects prefers-reduced-motion", () => {
    const { container } = render(<SkeletonLine />);

    const el = container.firstElementChild;
    expect(el?.classList.contains("motion-safe:animate-pulse")).toBe(true);
    // A bare animate-pulse would keep moving under reduced motion.
    expect(el?.classList.contains("animate-pulse")).toBe(false);
  });

  it.each(["sm", "md", "lg", "icon"] as const)(
    "SkeletonButton takes the box of a %s button at every pointer type",
    (size) => {
      const { container } = render(
        <>
          <Button aria-label="Save" size={size} />
          <SkeletonButton size={size} />
        </>
      );

      const button = screen.getByRole("button", { name: "Save" });
      const skeleton = container.querySelector("span");
      expect(boxClasses(skeleton)).toEqual(boxClasses(button));
      expect(boxClasses(skeleton)).toContain(
        size === "icon" ? "pointer-coarse:size-11" : "pointer-coarse:h-11"
      );
      expect(skeleton?.classList.contains("rounded-control")).toBe(true);
    }
  );

  it("SkeletonButton is a medium button's box by default and takes its width from the caller", () => {
    const { container } = render(<SkeletonButton className="w-full" />);

    const el = container.firstElementChild;
    expect(el?.tagName).toBe("SPAN");
    expect(el?.getAttribute("aria-hidden")).toBe("true");
    expect(el?.classList.contains("h-9")).toBe(true);
    expect(el?.classList.contains("w-full")).toBe(true);
  });

  it("SkeletonText renders one element per line count", () => {
    const { container } = render(<SkeletonText lines={4} />);

    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4);
  });

  it("SkeletonCard holds several Skeleton elements", () => {
    const { container } = render(<SkeletonCard />);

    expect(
      container.querySelectorAll('[aria-hidden="true"]').length
    ).toBeGreaterThan(0);
  });
});
