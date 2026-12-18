import { bindMessages } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCookies, mockGetTenantDisplayLocale, mockListReaders } = vi.hoisted(
  () => ({
    mockCookies: vi.fn(),
    mockGetTenantDisplayLocale: vi.fn(),
    mockListReaders: vi.fn(),
  })
);

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./public-api", () => ({
  getTenantDisplayLocale: mockGetTenantDisplayLocale,
}));

vi.mock("./messages", () => ({
  getMessagesFor: (locale: Locale) =>
    Promise.resolve(bindMessages(sharedCatalog(locale), locale)),
}));

vi.mock("./auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
  withAdminSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("./reader", () => ({
  listReaders: mockListReaders,
}));

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const setLocaleCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      name === "publira_locale" && value !== undefined
        ? { name, value }
        : undefined,
  });
};

describe("listReaderOptionsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocaleCookie("en");
    mockGetTenantDisplayLocale.mockResolvedValue("en");
    mockListReaders.mockResolvedValue({ ok: true, readers: [] });
  });

  it("searches the active readers with the trimmed query", async () => {
    const { listReaderOptionsAction } = await import("./reader-options-action");

    await listReaderOptionsAction("TENANT001", "  one  ");

    expect(mockListReaders).toHaveBeenCalledWith("TENANT001", "en", {
      limit: 20,
      query: "one",
      status: "active",
    });
  });

  it("offers each reader found by both of its ids", async () => {
    mockListReaders.mockResolvedValue({
      ok: true,
      readers: [
        {
          email: "one@example.com",
          id: "018f0e6a-5000-7000-8000-000000000001",
          name: "Reader One",
          publicId: "READER001",
          status: "active",
        },
      ],
    });

    const { listReaderOptionsAction } = await import("./reader-options-action");

    expect(await listReaderOptionsAction("TENANT001", "one")).toEqual({
      ok: true,
      readers: [
        {
          email: "one@example.com",
          id: "018f0e6a-5000-7000-8000-000000000001",
          name: "Reader One",
          publicId: "READER001",
        },
      ],
    });
  });

  it("searches readers in every state for a picker that asks for them", async () => {
    const { listReaderOptionsAction } = await import("./reader-options-action");

    await listReaderOptionsAction("TENANT001", "one", true);

    expect(mockListReaders).toHaveBeenCalledWith("TENANT001", "en", {
      limit: 20,
      query: "one",
      status: "",
    });
  });

  it("refuses a query longer than an email address before it is searched", async () => {
    const { listReaderOptionsAction } = await import("./reader-options-action");

    const result = await listReaderOptionsAction("TENANT001", "a".repeat(255));

    expect(result).toEqual({
      message: "Shorten the search to 254 characters or fewer.",
      ok: false,
      readers: [],
    });
    expect(mockListReaders).not.toHaveBeenCalled();
  });

  it("refuses a value that is not a string", async () => {
    const { listReaderOptionsAction } = await import("./reader-options-action");

    const result = await listReaderOptionsAction(
      "TENANT001",
      // SAFETY: deliberately not a string. A Server Action's arguments come
      // from the client unchecked, and this is what its check has to refuse.
      42 as never
    );

    expect(result.ok).toBe(false);
    expect(mockListReaders).not.toHaveBeenCalled();
  });

  // A Server Action's arguments come from the client, so the language its
  // copy is worded in is resolved on the server, as every console screen
  // resolves it.
  it("words its refusal in the language of the operator's locale cookie", async () => {
    setLocaleCookie("ja");
    mockGetTenantDisplayLocale.mockResolvedValue("en");
    const { listReaderOptionsAction } = await import("./reader-options-action");

    const result = await listReaderOptionsAction(TENANT_ID, "a".repeat(255));

    expect(result).toEqual({
      message: bindMessages(sharedCatalog("ja"), "ja")(
        "admin.reader_picker.validation.query_too_long",
        { count: "254" }
      ),
      ok: false,
      readers: [],
    });
    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
  });

  it("reads in the tenant's default language when the operator has no locale cookie", async () => {
    setLocaleCookie();
    mockGetTenantDisplayLocale.mockResolvedValue("ko");
    const { listReaderOptionsAction } = await import("./reader-options-action");

    await listReaderOptionsAction(TENANT_ID, "one");

    expect(mockGetTenantDisplayLocale).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListReaders).toHaveBeenCalledWith(TENANT_ID, "ko", {
      limit: 20,
      query: "one",
      status: "active",
    });
  });
});
