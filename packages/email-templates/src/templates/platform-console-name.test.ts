import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { TEMPLATE_IDS } from "../registry";
import type { ResolveEmailInput } from "../registry";
import { renderEmail } from "../render";

const expiresAt = "2030-01-15T12:00:00Z";
const url = "https://platform.example.test/open?token=abc";

/** What every mail to an operator is filled in with, beside the console's name. */
const mails = [
  {
    data: {
      confirm_url: url,
      current_email: "old@example.com",
      expires_at: expiresAt,
      new_email: "new@example.com",
      recipient_kind: "new_email",
    },
    template: "platform_console_email_change_confirmation",
  },
  {
    data: { new_email: "new@example.com", previous_email: "old@example.com" },
    template: "platform_console_email_changed_notice",
  },
  {
    data: { change: "totp_enabled", changed_at: expiresAt },
    template: "platform_console_mfa_changed_notice",
  },
  {
    data: { expires_at: expiresAt, set_password_url: url },
    template: "platform_console_operator_added",
  },
  {
    data: { sign_in_url: url },
    template: "platform_console_operator_role_granted",
  },
  {
    data: { email: "operator@example.com", reset_url: url },
    template: "platform_console_password_changed_notice",
  },
  {
    data: { expires_at: expiresAt, reset_url: url },
    template: "platform_console_password_reset",
  },
];

/** The catalogs' own names for the Platform Console. */
const terms: Record<Locale, string> = {
  en: "Platform Console",
  ja: "プラットフォーム管理画面",
  ko: "플랫폼 콘솔",
  "zh-Hans": "平台控制台",
  "zh-Hant": "平台主控台",
};

const cases = mails.flatMap((mail) =>
  getLocales().map((locale) => ({ ...mail, locale }))
);

const renderHtml = async (
  template: string,
  locale: Locale,
  data: ResolveEmailInput["data"]
): Promise<string> => {
  const result = await renderEmail({
    data,
    locale,
    template,
    messages: await loadEmailMessages(locale),
    timeZone: "UTC",
  });

  if (!result.ok) {
    throw new Error(result.message);
  }

  return result.html;
};

describe("the Platform Console's name in the mail to operators", () => {
  it("covers every mail to an operator", () => {
    expect(mails.map(({ template }) => template).toSorted()).toEqual(
      TEMPLATE_IDS.filter((id) => id.startsWith("platform_console_")).toSorted()
    );
  });

  it.each(cases)(
    "$template in $locale uses the saved name throughout",
    async ({ data, locale, template }) => {
      const html = await renderHtml(template, locale, {
        ...data,
        console_name: "Aoto Backstage",
      });

      // The preview, the sender above the card, the heading, the copy, and the
      // footer.
      expect(html.split("Aoto Backstage").length - 1).toBeGreaterThanOrEqual(5);
      expect(html).not.toContain(terms[locale]);
      expect(html).not.toContain("Publira");
    }
  );

  it.each(cases)(
    "$template in $locale uses the catalog's own name without one",
    async ({ data, locale, template }) => {
      const unnamed = await renderHtml(template, locale, {
        ...data,
        console_name: "",
      });

      expect(unnamed).toContain(terms[locale]);
      expect(unnamed).toContain("Publira");
      // What the previous release's worker sends.
      await expect(renderHtml(template, locale, data)).resolves.toBe(unnamed);
    }
  );
});
