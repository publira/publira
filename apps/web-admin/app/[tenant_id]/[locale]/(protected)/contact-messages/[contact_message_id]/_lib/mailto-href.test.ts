import { describe, expect, it } from "vitest";

import { mailtoHref } from "./mailto-href";

const recipientOf = (href: string): string => {
  const url = new URL(href);
  expect(url.search).toBe("");
  expect(url.hash).toBe("");

  return decodeURIComponent(url.pathname);
};

describe("mailtoHref", () => {
  it("keeps an ordinary address readable", () => {
    expect(mailtoHref("reader@example.com")).toBe("mailto:reader@example.com");
  });

  it("encodes URL syntax in the local part so the whole address stays the recipient", () => {
    const address = "x%40corp.example?subject=Hi&body=Text&bcc=a@example.net";
    const href = mailtoHref(address);

    expect(href).toBe(
      "mailto:x%2540corp.example%3Fsubject%3DHi%26body%3DText%26bcc%3Da@example.net"
    );
    expect(recipientOf(href)).toBe(address);
  });

  it("encodes a fragment marker in the local part", () => {
    const address = "reader#note@example.com";

    expect(recipientOf(mailtoHref(address))).toBe(address);
  });

  it("splits at the last @ when a quoted local part holds one", () => {
    const address = '"a@b?c"@example.com';
    const href = mailtoHref(address);

    expect(href.endsWith("@example.com")).toBe(true);
    expect(recipientOf(href)).toBe(address);
  });

  it("encodes a value without an @ as a whole", () => {
    expect(mailtoHref("reader?cc=x")).toBe("mailto:reader%3Fcc%3Dx");
  });
});
