import { describe, expect, it } from "vitest";

import { isLoginNotice, loginNoticeTone } from "./login-notice";

describe("isLoginNotice", () => {
  it("accepts a code and refuses anything else", () => {
    expect(isLoginNotice("login_failed")).toBe(true);
    expect(isLoginNotice("Could not sign in.")).toBe(false);
    expect(isLoginNotice("profile_updated")).toBe(false);
  });
});

describe("loginNoticeTone", () => {
  it("words only the deleted account as a confirmation", () => {
    expect(loginNoticeTone("account_deleted")).toBe("success");
    expect(loginNoticeTone("login_failed")).toBe("error");
  });
});
