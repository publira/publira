import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { describe, expect, it } from "vitest";

import {
  authTokenFormSchema,
  authTokenSearchParamSchema,
  emailFormSchema,
  inviteTokenFormSchema,
  nextPathFormSchema,
  nextPathSearchParamSchema,
  passkeyNameFormSchema,
  newPasswordFormSchema,
  passwordFormSchema,
  tenantIdFormSchema,
} from "./auth-input";

const VALID_TOKEN = "a".repeat(64);
const VALID_TENANT_ID = "01234567-89ab-cdef-0123-456789abcdef";
const JA = "ja" as const;
const EN = "en" as const;

describe("nextPathSearchParamSchema", () => {
  it("keeps a same-origin path", () => {
    expect(nextPathSearchParamSchema.parse("/series")).toBe("/series");
    expect(nextPathSearchParamSchema.parse("/series/s1?page=2")).toBe(
      "/series/s1?page=2"
    );
  });

  it("neutralizes open redirects and login loops", () => {
    expect(nextPathSearchParamSchema.parse("https://evil.example")).toBe("/");
    expect(nextPathSearchParamSchema.parse("//evil.example")).toBe("/");
    expect(nextPathSearchParamSchema.parse("/login?next=/series")).toBe("/");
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
    expect(nextPathFormSchema.parse("/series")).toBe("/series");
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
    const authTokenJA = await authTokenFormSchema(JA);

    expect(authTokenJA.safeParse(null).success).toBe(false);
    expect(authTokenJA.safeParse("short").success).toBe(false);
    expect(authTokenJA.parse(VALID_TOKEN)).toBe(VALID_TOKEN);
  });
});

describe("inviteTokenFormSchema", () => {
  it("rejects a missing or malformed invite token", async () => {
    const inviteTokenEN = await inviteTokenFormSchema(EN);

    expect(inviteTokenEN.safeParse("").error?.issues[0]?.message).toBe(
      "The invitation token was not found."
    );
    expect(inviteTokenEN.parse(VALID_TOKEN)).toBe(VALID_TOKEN);
  });
});

describe("tenantIdFormSchema", () => {
  it("accepts a UUID tenant id and rejects other strings", async () => {
    const tenantIdJA = await tenantIdFormSchema(JA);

    expect(tenantIdJA.parse(VALID_TENANT_ID)).toBe(VALID_TENANT_ID);
    expect(tenantIdJA.safeParse("TENANT001").success).toBe(false);
    expect(tenantIdJA.safeParse("").success).toBe(false);
  });
});

describe("emailFormSchema", () => {
  it("trims and requires an email", async () => {
    const emailEN = await emailFormSchema(EN);
    const emailJA = await emailFormSchema(JA);

    expect(emailJA.parse("  admin@example.com  ")).toBe("admin@example.com");
    expect(emailJA.safeParse("").success).toBe(false);
    expect(emailJA.safeParse("not-an-email").success).toBe(false);

    expect(emailEN.safeParse("").error?.issues[0]?.message).toBe(
      "Enter your email address."
    );
  });
});

describe("passwordFormSchema", () => {
  it("does not trim, and rejects an empty value", async () => {
    const passwordEN = await passwordFormSchema(EN);
    const passwordJA = await passwordFormSchema(JA);

    expect(passwordJA.parse(" secret ")).toBe(" secret ");
    expect(passwordJA.safeParse("").success).toBe(false);
    expect(passwordEN.safeParse("").error?.issues[0]?.message).toBe(
      "Enter your password."
    );
  });
});

describe("passkeyNameFormSchema", () => {
  it("trims a name and keeps an empty one, which leaves the passkey unnamed", async () => {
    const name = await passkeyNameFormSchema(EN);

    expect(name.parse("  Work laptop  ")).toBe("Work laptop");
    expect(name.parse("   ")).toBe("");
  });

  // An empty name clears the one the passkey has, so a submission that sent
  // no name at all must not be read as one.
  it("refuses a missing field and a file rather than reading them as empty", async () => {
    const name = await passkeyNameFormSchema(EN);
    const file = new File(["x"], "name.txt");

    expect(name.safeParse(null).success).toBe(false);
    expect(name.safeParse(file).success).toBe(false);
  });

  // The API counts characters, so an emoji is one of the 64, not two.
  it("bounds the name in characters rather than UTF-16 units", async () => {
    const name = await passkeyNameFormSchema(EN);

    expect(name.safeParse("🔑".repeat(64)).success).toBe(true);
    expect(name.safeParse("a".repeat(65)).error?.issues[0]?.message).toBe(
      "Use 64 characters or fewer for the name."
    );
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
