// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { EyeCatchFormField } from "./form-field";
import type { EyeCatchVariantItem } from "./types";

const variant = (
  variantType: string,
  width: number,
  height: number
): EyeCatchVariantItem => ({
  contentType: "image/webp",
  fileSizeBytes: 4096n,
  label: `${variantType}_${width}w`,
  url: `https://cdn.example.com/series/SERIES001/${variantType}.webp`,
  height,
  variantType,
  width,
});

const renderField = (variants: EyeCatchVariantItem[]) =>
  render(
    <AdminLocaleTestProvider locale="en">
      <form>
        <EyeCatchFormField
          eyeCatchImageUpdatedAt="2026-09-26T00:00:00Z"
          variants={variants}
        />
      </form>
    </AdminLocaleTestProvider>
  );

const picker = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Select a cover image",
  });

const fileInput = () => screen.getByLabelText<HTMLInputElement>("Cover image");

const pickFile = (name: string) => {
  fireEvent.change(fileInput(), {
    target: { files: [new File(["image"], name, { type: "image/png" })] },
  });
};

// `next/image` constructs a URL from the preview's, so the stand-in keeps the
// constructor and replaces only what jsdom lacks.
beforeEach(() => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override readonly createObjectURL = vi.fn(() => "blob:picked");
      static override readonly revokeObjectURL = vi.fn();
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EyeCatchFormField", () => {
  describe("on a record without an image", () => {
    it("shows the picked file before it is saved", () => {
      renderField([]);

      expect(screen.getByText("Select an image")).toBeTruthy();
      expect(picker().querySelector("img")).toBeNull();

      pickFile("cover.png");

      expect(picker().querySelector("img")?.getAttribute("src")).toBe(
        "blob:picked"
      );
      expect(screen.queryByText("Select an image")).toBeNull();
      expect(screen.getByText("cover.png")).toBeTruthy();
    });

    it("says there is no preview of a file the browser cannot decode", () => {
      renderField([]);

      pickFile("cover.heic");
      const preview = picker().querySelector("img");
      expect(preview).not.toBeNull();

      if (preview) {
        fireEvent.error(preview);
      }

      expect(picker().querySelector("img")).toBeNull();
      expect(
        screen.getByText("This browser cannot show a preview of this image.")
      ).toBeTruthy();
      expect(screen.getByText("cover.heic")).toBeTruthy();
    });

    it("goes back to the prompt when the picked file is taken away", () => {
      renderField([]);

      pickFile("cover.png");
      fireEvent.change(fileInput(), { target: { files: [] } });

      expect(picker().querySelector("img")).toBeNull();
      expect(screen.getByText("Select an image")).toBeTruthy();
      expect(screen.queryByText("cover.png")).toBeNull();
    });
  });

  describe("on a record with an image", () => {
    const variants = [
      variant("portrait", 1200, 1600),
      variant("square", 1200, 1200),
      variant("landscape", 1600, 900),
      variant("og", 1200, 630),
    ];

    // The save replaces every ratio, so a control naming one ratio would
    // promise a replacement the form does not make.
    it("offers one picker for the whole image rather than one per ratio", () => {
      renderField(variants);

      expect(
        screen.getAllByRole("button").map((button) => button.textContent)
      ).toStrictEqual([
        expect.stringContaining("Portrait (3:4)"),
        "Delete the current cover image",
      ]);
      expect(picker().getAttribute("aria-pressed")).toBeNull();
    });

    it("opens the file picker from any ratio", () => {
      renderField(variants);
      const click = vi.spyOn(fileInput(), "click");

      fireEvent.click(screen.getByAltText("Square (1:1) image"));

      expect(click).toHaveBeenCalledOnce();
    });

    it("shows the picked file in every ratio it replaces", () => {
      renderField(variants);

      pickFile("cover.png");

      for (const name of [
        "Portrait (3:4) image",
        "Square (1:1) image",
        "Landscape (16:9) image",
        "Link preview (1200:630) image",
      ]) {
        expect(screen.getByAltText(name).getAttribute("src")).toBe(
          "blob:picked"
        );
      }

      expect(screen.getByText("cover.png")).toBeTruthy();
    });

    it("submits the image and the delete flag, and nothing naming a ratio", () => {
      const { container } = renderField(variants);

      pickFile("cover.png");

      const form = container.querySelector("form");

      if (!form) {
        throw new Error("The field was rendered without its form.");
      }

      expect([...new FormData(form).keys()].toSorted()).toStrictEqual([
        "clear_eye_catch_image",
        "current_eye_catch_image_updated_at",
        "eye_catch_image",
      ]);
    });
  });
});
