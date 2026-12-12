import { describe, expect, it } from "vitest";

import {
  LOGIN_NOTICES,
  isLoginNotice,
  loginNoticeMessage,
  loginNoticeTone,
} from "./login-notice";
import { getMessagesFor } from "./messages";

describe("loginNoticeMessage", () => {
  it.each(["en", "ja"] as const)(
    "words every notice from the %s catalog",
    async (locale) => {
      const t = await getMessagesFor(locale);

      for (const notice of LOGIN_NOTICES) {
        expect(loginNoticeMessage(t, notice), notice).toMatch(/\S/u);
      }
    }
  );

  it("words a refused sign-in", async () => {
    const t = await getMessagesFor("en");

    expect(loginNoticeMessage(t, "login_failed")).toBe(
      t("storefront.auth.errors.login_failed")
    );
  });
});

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
