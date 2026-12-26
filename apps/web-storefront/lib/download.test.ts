import { beforeEach, describe, expect, it, vi } from "vitest";

const getTenantDefaultLocale = vi.fn();
const getTenantSupportedLocales = vi.fn();

vi.mock("./tenant", () => ({
  getTenantDefaultLocale,
  getTenantSupportedLocales,
}));

const { attachmentResponse, downloadLocale } = await import("./download");

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const requestWith = (query: string) =>
  new Request(`https://site.example.test/api/v1/my/purchases/csv${query}`);

beforeEach(() => {
  getTenantDefaultLocale.mockResolvedValue("en");
  getTenantSupportedLocales.mockResolvedValue(["en", "ja"]);
});

describe("downloadLocale", () => {
  it("reads the locale the query names when the tenant offers it", async () => {
    await expect(
      downloadLocale(requestWith("?locale=ja"), TENANT_ID)
    ).resolves.toBe("ja");
  });

  it("falls back to the tenant default for a locale the tenant does not offer", async () => {
    await expect(
      downloadLocale(requestWith("?locale=ko"), TENANT_ID)
    ).resolves.toBe("en");
  });

  it("falls back to the tenant default when the query names no locale", async () => {
    await expect(downloadLocale(requestWith(""), TENANT_ID)).resolves.toBe(
      "en"
    );
  });
});

describe("attachmentResponse", () => {
  it("answers with a named file that no cache keeps", async () => {
    const response = attachmentResponse("id,title\r\n", {
      contentType: "text/csv; charset=utf-8",
      fileName: "purchases.csv",
    });

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toEqual({
      "cache-control": "private, no-store",
      "content-disposition": 'attachment; filename="purchases.csv"',
      "content-type": "text/csv; charset=utf-8",
    });
    await expect(response.text()).resolves.toBe("id,title\r\n");
  });
});
