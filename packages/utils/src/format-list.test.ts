import { describe, expect, it } from "vitest";

import { formatList, formatListToParts } from "./format-list";

describe("formatList", () => {
  it("formats one, two, and three names in Japanese", () => {
    expect(formatList(["Alice"], { locale: "ja" })).toBe("Alice");
    expect(formatList(["Alice", "Bob"], { locale: "ja" })).toBe("Alice、Bob");
    expect(formatList(["Alice", "Bob", "Carol"], { locale: "ja" })).toBe(
      "Alice、Bob、Carol"
    );
  });

  it("formats one, two, and three names in English", () => {
    expect(formatList(["Alice"], { locale: "en" })).toBe("Alice");
    expect(formatList(["Alice", "Bob"], { locale: "en" })).toBe(
      "Alice and Bob"
    );
    expect(formatList(["Alice", "Bob", "Carol"], { locale: "en" })).toBe(
      "Alice, Bob, and Carol"
    );
  });
});

describe("formatListToParts", () => {
  it("numbers the elements by their position, whatever they say", () => {
    expect(formatListToParts(["Alice", "Alice"], { locale: "en" })).toEqual([
      { index: 0, type: "element", value: "Alice" },
      { type: "literal", value: " and " },
      { index: 1, type: "element", value: "Alice" },
    ]);
  });

  it.each(["en", "ja", "ko", "zh-Hans", "zh-Hant"] as const)(
    "words the list as formatList does in %s",
    (locale) => {
      const names = ["Alice", "Bob", "Carol"];

      expect(
        formatListToParts(names, { locale })
          .map((part) => part.value)
          .join("")
      ).toBe(formatList(names, { locale }));
    }
  );
});
