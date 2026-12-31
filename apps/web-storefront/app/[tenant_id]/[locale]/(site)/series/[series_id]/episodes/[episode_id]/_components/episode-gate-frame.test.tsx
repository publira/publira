// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { EpisodeImageItem } from "#lib/catalog";

import { EpisodeGateFrame } from "./episode-gate-frame";

afterEach(cleanup);

const previewImage = (id: string, displayOrder: number): EpisodeImageItem => ({
  displayOrder,
  id,
  contentType: "image/webp",
  fileSizeBytes: 0n,
  height: 320,
  imageUrl: `/images/episodes/${id}/preview`,
  width: 226,
});

const previewImages = [previewImage("page_1", 1), previewImage("page_2", 2)];

describe("EpisodeGateFrame", () => {
  it("draws the gate's card over the preview", () => {
    render(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="ltr">
        <button type="button">Buy this episode</button>
      </EpisodeGateFrame>
    );

    expect(
      screen.getByRole("button", { name: "Buy this episode" })
    ).toBeDefined();
  });

  it("draws each served rendition as it comes, and nothing else", () => {
    const { container } = render(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="ltr">
        card
      </EpisodeGateFrame>
    );

    const images = [...container.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      "/images/episodes/page_1/preview",
      "/images/episodes/page_2/preview",
    ]);

    for (const image of images) {
      expect(image.getAttribute("width")).toBe("226");
      expect(image.getAttribute("height")).toBe("320");
    }
  });

  it("keeps the preview away from assistive technology", () => {
    const { container } = render(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="ltr">
        card
      </EpisodeGateFrame>
    );

    expect(screen.queryAllByRole("img")).toHaveLength(0);

    for (const image of container.querySelectorAll("img")) {
      expect(image.getAttribute("alt")).toBe("");
      expect(image.closest("[aria-hidden='true']")).not.toBeNull();
    }
  });

  it("lays the opening pages out as a spread in the work's reading direction", () => {
    const { container, rerender } = render(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="rtl">
        card
      </EpisodeGateFrame>
    );

    const spread = () => container.querySelector("img")?.parentElement;
    expect(spread()?.dataset.readingDirection).toBe("rtl");

    rerender(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="ltr">
        card
      </EpisodeGateFrame>
    );
    expect(spread()?.dataset.readingDirection).toBe("ltr");
  });

  it("shows the first page alone on a phone", () => {
    const { container } = render(
      <EpisodeGateFrame previewImages={previewImages} readingDirection="ltr">
        card
      </EpisodeGateFrame>
    );

    const [first, second] = container.querySelectorAll("img");
    // jsdom applies no breakpoint, so what a phone leaves out is only visible
    // here as the class that declares it.
    expect(first?.classList.contains("max-sm:hidden")).toBe(false);
    expect(second?.classList.contains("max-sm:hidden")).toBe(true);
  });

  it("still draws the card when the server sent no preview", () => {
    const { container } = render(
      <EpisodeGateFrame previewImages={[]} readingDirection="ltr">
        <button type="button">Sign in to read</button>
      </EpisodeGateFrame>
    );

    expect(container.querySelector("img")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign in to read" })
    ).toBeDefined();
  });
});
