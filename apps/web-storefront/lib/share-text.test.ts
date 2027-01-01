import { describe, expect, it } from "vitest";

import type { CreatorCredit } from "./catalog";
import { shareText } from "./share-text";

const credit = (name: string): CreatorCredit => ({
  name,
  publicId: name.replaceAll(" ", "_"),
  roleName: "Original Author",
});

describe("shareText", () => {
  it("names the work and the one creator credited on it", async () => {
    await expect(
      shareText("en", "Published Series", [credit("Published Author")])
    ).resolves.toBe("Published Series by Published Author");
  });

  it("joins several creators the way the reader's language joins a list", async () => {
    await expect(
      shareText("en", "Published Series", [
        credit("First Author"),
        credit("Second Author"),
        credit("Third Author"),
      ])
    ).resolves.toBe(
      "Published Series by First Author, Second Author, and Third Author"
    );
  });

  it("words the same credits in the reader's own language", async () => {
    await expect(
      shareText("ja", "Published Series", [
        credit("First Author"),
        credit("Second Author"),
      ])
    ).resolves.toBe("Published Series (First Author、Second Author)");
  });

  it("leaves an uncredited work as its own name, with no empty bracket", async () => {
    await expect(shareText("en", "Published Series", [])).resolves.toBe(
      "Published Series"
    );
  });
});
