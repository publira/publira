// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import {
  isControlKeyTarget,
  resolveNeighborSide,
  resolvePageKeySide,
} from "./neighbor-navigation";

const press = (key: string, modifiers: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, ...modifiers });

describe("resolvePageKeySide", () => {
  it("turns on with Page Down and back with Page Up", () => {
    expect(resolvePageKeySide(press("PageDown"))).toBe("next");
    expect(resolvePageKeySide(press("PageUp"))).toBe("previous");
    expect(resolvePageKeySide(press("ArrowLeft"))).toBeUndefined();
  });

  it("leaves a press with a modifier to the browser", () => {
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
      expect(
        resolvePageKeySide(press("PageDown", { [modifier]: true }))
      ).toBeUndefined();
    }
  });
});

describe("resolveNeighborSide", () => {
  it("names the episode the key would reach if the pages ran on", () => {
    expect(resolveNeighborSide(press("ArrowLeft"), "rtl")).toBe("next");
    expect(resolveNeighborSide(press("ArrowRight"), "rtl")).toBe("previous");
    expect(resolveNeighborSide(press("ArrowLeft"), "ltr")).toBe("previous");
    expect(resolveNeighborSide(press("ArrowRight"), "ltr")).toBe("next");
  });

  it("reads Page Down and Page Up the same way in either reading direction", () => {
    for (const readingDirection of ["ltr", "rtl"] as const) {
      expect(resolveNeighborSide(press("PageDown"), readingDirection)).toBe(
        "next"
      );
      expect(resolveNeighborSide(press("PageUp"), readingDirection)).toBe(
        "previous"
      );
    }
  });

  it("answers for the keys that turn pages and nothing else", () => {
    expect(resolveNeighborSide(press("ArrowUp"), "rtl")).toBeUndefined();
    expect(resolveNeighborSide(press("ArrowDown"), "ltr")).toBeUndefined();
    expect(resolveNeighborSide(press("Enter"), "rtl")).toBeUndefined();
    expect(resolveNeighborSide(press(" "), "ltr")).toBeUndefined();
  });
});

describe("isControlKeyTarget", () => {
  it("leaves a key press aimed at a control alone", () => {
    for (const tagName of ["button", "input", "select", "textarea"]) {
      expect(isControlKeyTarget(document.createElement(tagName))).toBe(true);
    }

    const link = document.createElement("a");
    link.href = "/series/SERIES_001";
    expect(isControlKeyTarget(link)).toBe(true);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    expect(isControlKeyTarget(editable)).toBe(true);

    const radio = document.createElement("span");
    radio.setAttribute("role", "radio");
    expect(isControlKeyTarget(radio)).toBe(true);
  });

  it("counts a control the press landed inside of", () => {
    const link = document.createElement("a");
    link.href = "/series/SERIES_001/episodes/EPISODE_002";
    const label = document.createElement("span");
    link.append(label);

    expect(isControlKeyTarget(label)).toBe(true);
  });

  it("does not count the pages themselves, or a press with no element behind it", () => {
    expect(isControlKeyTarget(document.createElement("canvas"))).toBe(false);
    expect(isControlKeyTarget(null)).toBe(false);
  });
});
