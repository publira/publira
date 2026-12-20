import { describe, expect, it } from "vitest";

import enCatalog from "../../../locales/en.json" with { type: "json" };
import jaCatalog from "../../../locales/ja.json" with { type: "json" };
import { loadLocaleMessages } from "./__generated__/locale-messages";
import { sharedCatalog, sharedMessage, sharedRpcErrorMessage } from "./catalog";
import { getLocales } from "./i18n";
import type { ExactCatalog } from "./i18n";

/** Compile-time: root `en.json` must match `ja.json` with no extra keys. */
const enMatchesJa: ExactCatalog<typeof enCatalog, typeof jaCatalog> = enCatalog;

describe("sharedCatalog", () => {
  it("returns the catalog of the requested locale", () => {
    expect(enMatchesJa).toBe(enCatalog);
    expect(sharedCatalog("ja")).toBe(jaCatalog);
    expect(sharedCatalog("en")).toBe(enCatalog);
  });

  it("does not stand in for a missing or unknown locale", () => {
    // @ts-expect-error the locale argument is required: a caller that cannot
    // name one has a locale to resolve, not a catalog to read.
    expect(sharedCatalog()).toBeUndefined();
    // @ts-expect-error a code this build does not serve is not a Locale.
    expect(sharedCatalog("fr")).toBeUndefined();
  });
});

describe("loadLocaleMessages", () => {
  it.each(getLocales())("loads the shared catalog for %s", async (locale) => {
    await expect(loadLocaleMessages(locale)).resolves.toEqual(
      sharedCatalog(locale)
    );
  });
});

describe("sharedMessage", () => {
  it("reads a shared key in Japanese", () => {
    expect(sharedMessage("errors.validation", "ja")).toBe(
      "入力内容を確認してください。"
    );
    expect(sharedMessage("errors.disallowed_value", "ja")).toBe(
      "許可されていない値です。別の値を選んでください。"
    );
  });

  it("reads the same key in English", () => {
    expect(sharedMessage("errors.validation", "en")).toBe(
      "Please check the information you entered."
    );
    expect(sharedMessage("errors.disallowed_value", "en")).toBe(
      "This value is not allowed. Choose another."
    );
  });
});

describe("sharedRpcErrorMessage", () => {
  it("returns the Japanese wording when locale is ja", () => {
    expect(sharedRpcErrorMessage("unauthenticated", "ja")).toBe(
      "セッションが無効です。再ログインしてください。"
    );
    expect(sharedRpcErrorMessage("forbidden", "ja")).toBe(
      "この操作を行う権限がありません。戻るか、権限のあるアカウントでログインしてください。"
    );
    expect(sharedRpcErrorMessage("invalid-argument", "ja")).toBe(
      "入力内容に誤りがあります。内容を確認して再試行してください。"
    );
    expect(sharedRpcErrorMessage("not-found", "ja")).toBe(
      "対象が見つかりません。一覧に戻って開き直してください。"
    );
    expect(sharedRpcErrorMessage("conflict", "ja")).toBe(
      "重複するデータがあるため保存できません。内容を変えて再試行してください。"
    );
    expect(sharedRpcErrorMessage("unavailable", "ja")).toBe(
      "サーバーに接続できませんでした。時間をおいて再試行してください。"
    );
  });

  it("returns the English wording when locale is en", () => {
    expect(sharedRpcErrorMessage("unauthenticated", "en")).toBe(
      "Your session is no longer valid. Please sign in again."
    );
    expect(sharedRpcErrorMessage("forbidden", "en")).toBe(
      "You do not have permission to perform this action. Go back or use an account that does."
    );
    expect(sharedRpcErrorMessage("invalid-argument", "en")).toBe(
      "The submitted values are invalid. Check them and try again."
    );
    expect(sharedRpcErrorMessage("not-found", "en")).toBe(
      "The requested item could not be found. Go back and open it from the list."
    );
    expect(sharedRpcErrorMessage("conflict", "en")).toBe(
      "Cannot save because this data already exists. Change the values and try again."
    );
    expect(sharedRpcErrorMessage("unavailable", "en")).toBe(
      "Could not connect to the server. Please try again later."
    );
  });

  it("returns undefined for categories that have no shared copy", () => {
    expect(sharedRpcErrorMessage("precondition", "ja")).toBeUndefined();
    expect(sharedRpcErrorMessage("unexpected", "ja")).toBeUndefined();
    expect(sharedRpcErrorMessage("precondition", "en")).toBeUndefined();
  });
});
