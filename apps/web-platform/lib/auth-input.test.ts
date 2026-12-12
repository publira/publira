import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { describe, expect, it } from "vitest";

import {
  authTokenFormSchema,
  authTokenSearchParamSchema,
  emailFormSchema,
  nextPathFormSchema,
  nextPathSearchParamSchema,
  newPasswordFormSchema,
  passwordFormSchema,
} from "./auth-input";

const VALID_TOKEN = "a".repeat(64);

const JA = "ja" as const;
const EN = "en" as const;

const firstIssue = (result: { error?: { issues: { message: string }[] } }) =>
  result.error?.issues[0]?.message;

describe("nextPathSearchParamSchema", () => {
  it("keeps a same-origin path", () => {
    expect(nextPathSearchParamSchema.parse("/operators")).toBe("/operators");
    expect(nextPathSearchParamSchema.parse("/tenants/t1?page=2")).toBe(
      "/tenants/t1?page=2"
    );
  });

  it("neutralizes open redirects and login loops", () => {
    expect(nextPathSearchParamSchema.parse("https://evil.example")).toBe("/");
    expect(nextPathSearchParamSchema.parse("//evil.example")).toBe("/");
    expect(nextPathSearchParamSchema.parse("/login?next=/operators")).toBe("/");
  });

  it("falls back when the query is missing, empty, or conflicting", () => {
    expect(nextPathSearchParamSchema.parse(null)).toBe("/");
    expect(nextPathSearchParamSchema.parse("   ")).toBe("/");
    expect(nextPathSearchParamSchema.parse(["/a", "/b"])).toBe("/");
  });
});

/** The `next` value a request for `/login?next=<query>` carries, decoded. */
const decodedNext = (query: string): string | null =>
  new URL(`https://console.example/login?next=${query}`).searchParams.get(
    "next"
  );

describe("nextPath schemas and encoded controls", () => {
  it("refuses a tab, a line break, or a backslash that the query decodes to", () => {
    for (const query of [
      "/%09/evil.example",
      "/%0A/evil.example",
      "/%0D/evil.example",
      "/%5Cevil.example",
    ]) {
      expect(nextPathSearchParamSchema.parse(decodedNext(query))).toBe("/");
      expect(nextPathFormSchema.parse(decodedNext(query))).toBe("/");
    }
  });
});

describe("nextPathFormSchema", () => {
  it("applies the same sanitization as the query schema", () => {
    expect(nextPathFormSchema.parse("/operators")).toBe("/operators");
    expect(nextPathFormSchema.parse("https://evil.example")).toBe("/");
    expect(nextPathFormSchema.parse(null)).toBe("/");
  });
});

describe("authTokenSearchParamSchema", () => {
  it("accepts the 64-char hex the server issues", () => {
    expect(authTokenSearchParamSchema.parse(VALID_TOKEN)).toBe(VALID_TOKEN);
    expect(authTokenSearchParamSchema.parse(` ${VALID_TOKEN} `)).toBe(
      VALID_TOKEN
    );
  });

  it("drops anything that is not a 64-char hex token", () => {
    expect(authTokenSearchParamSchema.parse(null)).toBe("");
    expect(authTokenSearchParamSchema.parse("not-a-token")).toBe("");
    expect(authTokenSearchParamSchema.parse("g".repeat(64))).toBe("");
    expect(authTokenSearchParamSchema.parse(VALID_TOKEN.slice(0, 63))).toBe("");
  });
});

describe("authTokenFormSchema", () => {
  it("rejects a missing or malformed token", async () => {
    const authTokenEN = await authTokenFormSchema(EN);

    expect(authTokenEN.safeParse(null).success).toBe(false);
    expect(authTokenEN.safeParse("short").success).toBe(false);
    expect(authTokenEN.parse(VALID_TOKEN)).toBe(VALID_TOKEN);
  });

  it("reports the rejection in the catalog's locale", async () => {
    const authTokenEN = await authTokenFormSchema(EN);
    const authTokenJA = await authTokenFormSchema(JA);

    expect(firstIssue(authTokenJA.safeParse("short"))).toBe(
      "確認リンクが無効です。新しい確認メールをリクエストしてください。"
    );
    expect(firstIssue(authTokenEN.safeParse("short"))).toBe(
      "This confirmation link is invalid. Request a new confirmation email."
    );
  });
});

describe("emailFormSchema", () => {
  it("trims and requires an email", async () => {
    const emailEN = await emailFormSchema(EN);

    expect(emailEN.parse("  operator@example.com  ")).toBe(
      "operator@example.com"
    );
    expect(emailEN.safeParse("").success).toBe(false);
    expect(emailEN.safeParse("not-an-email").success).toBe(false);
  });

  it("reports the rejection in the catalog's locale", async () => {
    const emailEN = await emailFormSchema(EN);
    const emailJA = await emailFormSchema(JA);

    expect(firstIssue(emailJA.safeParse(""))).toBe(
      "メールアドレスを入力してください。"
    );
    expect(firstIssue(emailEN.safeParse(""))).toBe("Enter your email address.");
    expect(firstIssue(emailEN.safeParse("not-an-email"))).toBe(
      "Enter a valid email address."
    );
  });
});

describe("passwordFormSchema", () => {
  it("does not trim, and rejects an empty value", async () => {
    const passwordEN = await passwordFormSchema(EN);

    expect(passwordEN.parse(" secret ")).toBe(" secret ");
    expect(passwordEN.safeParse("").success).toBe(false);
  });

  it("reports the rejection in the catalog's locale", async () => {
    const passwordEN = await passwordFormSchema(EN);
    const passwordJA = await passwordFormSchema(JA);

    expect(firstIssue(passwordJA.safeParse(""))).toBe(
      "パスワードを入力してください。"
    );
    expect(firstIssue(passwordEN.safeParse(""))).toBe("Enter your password.");
  });
});

const passwordTooShortByLocale: Record<Locale, string> = {
  en: "Enter a password of at least 8 characters.",
  ja: "パスワードは8文字以上で入力してください。",
  ko: "비밀번호는 8자 이상 입력해 주세요.",
  "zh-Hans": "请输入至少8个字符的密码。",
  "zh-Hant": "請輸入至少8個字元的密碼。",
};

const passwordTooLongByLocale: Record<Locale, string> = {
  en: "This password is too long. Enter a shorter one.",
  ja: "パスワードが長すぎます。短いパスワードを入力してください。",
  ko: "비밀번호가 너무 깁니다. 더 짧은 비밀번호를 입력해 주세요.",
  "zh-Hans": "密码过长，请输入更短的密码。",
  "zh-Hant": "密碼過長，請輸入更短的密碼。",
};

describe("newPasswordFormSchema", () => {
  it("accepts a password of the minimum length, untrimmed", async () => {
    const schema = await newPasswordFormSchema("en");

    expect(schema.parse(" secret ")).toBe(" secret ");
  });

  it("asks for a password when none was typed", async () => {
    const schema = await newPasswordFormSchema("en");

    expect(schema.safeParse("").error?.issues[0]?.message).toBe(
      "Enter your password."
    );
  });

  it.each(getLocales())(
    "names the minimum for a password one character short, in %s",
    async (locale) => {
      const schema = await newPasswordFormSchema(locale);

      expect(schema.safeParse("short12").error?.issues).toEqual([
        expect.objectContaining({ message: passwordTooShortByLocale[locale] }),
      ]);
    }
  );

  it.each(getLocales())(
    "says a password over 72 bytes is too long, in %s",
    async (locale) => {
      const schema = await newPasswordFormSchema(locale);

      expect(schema.safeParse("a".repeat(73)).error?.issues).toEqual([
        expect.objectContaining({ message: passwordTooLongByLocale[locale] }),
      ]);
    }
  );
});
