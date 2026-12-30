import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { decodeBase64Url } from "./base64";

const { fromBase64 } = Object.getOwnPropertyDescriptors(Uint8Array);

describe.each([
  { decoder: "Uint8Array.fromBase64", hidden: false },
  { decoder: "atob", hidden: true },
])("decodeBase64Url with $decoder", ({ decoder, hidden }) => {
  beforeEach(() => {
    vi.spyOn(globalThis, "atob");

    if (hidden) {
      Reflect.deleteProperty(Uint8Array, "fromBase64");
    }
  });

  afterEach(() => {
    Object.defineProperty(Uint8Array, "fromBase64", fromBase64);
    vi.restoreAllMocks();
  });

  it(`decodes through ${decoder}`, () => {
    decodeBase64Url("YWJj");

    expect(atob).toHaveBeenCalledTimes(hidden ? 1 : 0);
  });

  it("decodes unpadded Base64URL into bytes", () => {
    const value = decodeBase64Url("eyJzdWIiOiJyZWFkZXItcHVibGljLWlkIn0");

    if (!value) {
      throw new Error("expected the Base64URL value to decode");
    }

    expect(new TextDecoder().decode(value)).toBe('{"sub":"reader-public-id"}');
  });

  it.each([
    { bytes: [], value: "" },
    { bytes: [0x61], value: "YQ" },
    { bytes: [0x61], value: "YQ==" },
    { bytes: [0x61, 0x62], value: "YWI" },
    { bytes: [0x61, 0x62], value: "YWI=" },
    { bytes: [0xfb, 0xff, 0xbf], value: "-_-_" },
  ])("decodes $value into $bytes", ({ bytes, value }) => {
    expect(decodeBase64Url(value)).toStrictEqual(Uint8Array.from(bytes));
  });

  it.each(["a", "abcde", "abc===", "abc+/", "abc+_", "YQ=", "YWJj="])(
    "invalid Base64URL becomes null: %s",
    (value) => {
      expect(decodeBase64Url(value)).toBeNull();
    }
  );
});
