import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  emailFieldNotice,
  isProviderNotice,
  isSettingsNotice,
  passwordFieldNotice,
  settingsFormNotice,
  settingsNoticeQuery,
  settingsNoticeTone,
} from "./settings-notice";

describe("isSettingsNotice", () => {
  it("accepts a code and refuses anything else", () => {
    expect(isSettingsNotice("profile_updated")).toBe(true);
    expect(isSettingsNotice("Your profile has been updated.")).toBe(false);
    expect(isSettingsNotice("login_failed")).toBe(false);
  });
});

describe("isProviderNotice", () => {
  it("picks the notices whose wording names a provider", () => {
    expect(isProviderNotice("linked_account_linked")).toBe(true);
    expect(isProviderNotice("linked_account_unlinked")).toBe(false);
  });
});

describe("settingsNoticeTone", () => {
  it("tells a confirmation from a failure", () => {
    expect(settingsNoticeTone("profile_updated")).toBe("success");
    expect(settingsNoticeTone("profile_update_failed")).toBe("error");
    expect(settingsNoticeTone("rate_limited")).toBe("error");
  });
});

describe("settingsNoticeQuery", () => {
  it("carries the code, and the provider only when there is one", () => {
    expect(settingsNoticeQuery("profile_updated").toString()).toBe(
      "notice=profile_updated"
    );
    expect(
      settingsNoticeQuery("linked_account_linked", "apple").toString()
    ).toBe("notice=linked_account_linked&provider=apple");
  });
});

describe("settingsFormNotice", () => {
  const schema = z.object({
    currentEmail: z.email(),
    password: z.string().min(1).max(8),
    tenantId: z.uuid(),
  });

  const refusal = (input: Record<string, string>): z.ZodError => {
    const parsed = schema.safeParse({
      currentEmail: "reader@example.com",
      password: "secret",
      tenantId: "11111111-1111-4111-8111-111111111111",
      ...input,
    });

    if (parsed.success) {
      throw new Error("expected the form to be refused");
    }

    return parsed.error;
  };

  it.each([
    ["an address that is not one", { currentEmail: "reader" }, "email_invalid"],
    ["an empty password", { password: "" }, "password_required"],
    [
      "a password longer than any accepted",
      { password: "a".repeat(9) },
      "invalid",
    ],
    [
      "a field the reader cannot correct",
      { tenantId: "not-a-tenant" },
      "invalid",
    ],
  ])("names %s", (_case, input, notice) => {
    expect(
      settingsFormNotice(refusal(input), {
        currentEmail: emailFieldNotice,
        password: passwordFieldNotice,
      })
    ).toBe(notice);
  });

  it("uses the fallback the caller gives for a field it does not name", () => {
    expect(
      settingsFormNotice(
        refusal({ tenantId: "not-a-tenant" }),
        {},
        "notification_preferences_invalid"
      )
    ).toBe("notification_preferences_invalid");
  });
});
