import { HelpLinkMode } from "@publira/api-client/platform/settings";
import { describe, expect, it } from "vitest";

import {
  helpLinkPolicyFormSchema,
  toHelpLinkPolicy,
  toHelpLinkPolicyMessage,
} from "./help-link-policy";

describe("toHelpLinkPolicy", () => {
  it("maps each mode the server answers", () => {
    expect(
      toHelpLinkPolicy({ customBaseUrl: "", mode: HelpLinkMode.OFFICIAL })
    ).toEqual({ customBaseUrl: "", mode: "official" });
    expect(
      toHelpLinkPolicy({ customBaseUrl: "/help", mode: HelpLinkMode.CUSTOM })
    ).toEqual({ customBaseUrl: "/help", mode: "custom" });
    expect(
      toHelpLinkPolicy({ customBaseUrl: "", mode: HelpLinkMode.DISABLED })
    ).toEqual({ customBaseUrl: "", mode: "disabled" });
  });

  it("answers no policy for an absent one or a mode it does not know", () => {
    expect(toHelpLinkPolicy(undefined)).toBeUndefined();
    expect(
      toHelpLinkPolicy({ customBaseUrl: "", mode: HelpLinkMode.UNSPECIFIED })
    ).toBeUndefined();
  });
});

describe("toHelpLinkPolicyMessage", () => {
  it("sends the base only with Custom URL", () => {
    expect(
      toHelpLinkPolicyMessage({ customBaseUrl: "/help", mode: "custom" })
    ).toEqual({ customBaseUrl: "/help", mode: HelpLinkMode.CUSTOM });
    expect(
      toHelpLinkPolicyMessage({ customBaseUrl: "/help", mode: "official" })
    ).toEqual({ customBaseUrl: "", mode: HelpLinkMode.OFFICIAL });
  });
});

const parse = async (input: {
  helpLinkCustomBaseUrl?: string;
  helpLinkMode?: string;
}) => {
  const schema = await helpLinkPolicyFormSchema("en");

  return schema.safeParse(input);
};

describe("helpLinkPolicyFormSchema", () => {
  it("parses no policy when neither field is posted", async () => {
    const result = await parse({});

    expect(result).toEqual({ data: undefined, success: true });
  });

  it("drops a base left in the field under another mode", async () => {
    const result = await parse({
      helpLinkCustomBaseUrl: "not a url",
      helpLinkMode: "disabled",
    });

    expect(result).toEqual({
      data: { customBaseUrl: "", mode: "disabled" },
      success: true,
    });
  });

  it.each([
    "https://docs.example.com",
    "http://docs.example.com/publira/",
    "/help",
    "/",
  ])("accepts %s as a custom base", async (base) => {
    const result = await parse({
      helpLinkCustomBaseUrl: ` ${base} `,
      helpLinkMode: "custom",
    });

    expect(result).toEqual({
      data: { customBaseUrl: base, mode: "custom" },
      success: true,
    });
  });

  it.each([
    "//docs.example.com",
    "docs.example.com",
    "ftp://docs.example.com",
    "https://user:secret@docs.example.com",
    "https://docs.example.com/?lang=en",
    "https://docs.example.com/#top",
    "/help\\docs",
    "/my docs",
  ])("refuses %s as a custom base, beside its field", async (base) => {
    const result = await parse({
      helpLinkCustomBaseUrl: base,
      helpLinkMode: "custom",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        message:
          "Enter an absolute HTTP or HTTPS URL, or a path on this host such as /help, without a user name, a password, a query, or a fragment.",
        path: ["helpLinkCustomBaseUrl"],
      }),
    ]);
  });

  it("asks for a base when Custom URL has none", async () => {
    const result = await parse({
      helpLinkCustomBaseUrl: "  ",
      helpLinkMode: "custom",
    });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        message: "Enter the documentation base address.",
        path: ["helpLinkCustomBaseUrl"],
      }),
    ]);
  });

  it("refuses a mode the form does not offer", async () => {
    const result = await parse({ helpLinkMode: "elsewhere" });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        message: "Choose where Help links lead.",
        path: ["helpLinkMode"],
      }),
    ]);
  });
});
