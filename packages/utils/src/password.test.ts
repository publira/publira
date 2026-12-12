import { describe, expect, it } from "vitest";

import {
  isPasswordTooLong,
  isPasswordTooShort,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
} from "./password";

describe("isPasswordTooShort", () => {
  it("refuses a password one character under the minimum", () => {
    expect(isPasswordTooShort("a".repeat(PASSWORD_MIN_LENGTH - 1))).toBe(true);
  });

  it("accepts a password of exactly the minimum", () => {
    expect(isPasswordTooShort("a".repeat(PASSWORD_MIN_LENGTH))).toBe(false);
  });

  it("counts code points, so a non-ASCII password needs no more characters", () => {
    expect(isPasswordTooShort("パ".repeat(PASSWORD_MIN_LENGTH))).toBe(false);
  });

  it("counts a character outside the BMP once, not as two UTF-16 units", () => {
    expect(isPasswordTooShort("🔑".repeat(PASSWORD_MIN_LENGTH - 1))).toBe(true);
  });
});

describe("isPasswordTooLong", () => {
  it("accepts a password of exactly the byte limit", () => {
    expect(isPasswordTooLong("a".repeat(PASSWORD_MAX_BYTES))).toBe(false);
  });

  it("refuses a password one byte over the limit", () => {
    expect(isPasswordTooLong("a".repeat(PASSWORD_MAX_BYTES + 1))).toBe(true);
  });

  it("counts UTF-8 bytes, so three-byte characters reach the limit sooner", () => {
    expect(isPasswordTooLong("パ".repeat(PASSWORD_MAX_BYTES / 3))).toBe(false);
    expect(isPasswordTooLong("パ".repeat(PASSWORD_MAX_BYTES / 3 + 1))).toBe(
      true
    );
  });
});
