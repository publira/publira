import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockClearSignUpReturnTo,
  mockReadConsentPageVersionIds,
  mockRedirect,
  mockSetEmailFlashCookie,
  mockSignupPublic,
  mockUpdateTag,
  mockWriteSignUpReturnTo,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearSignUpReturnTo: vi.fn(),
  mockReadConsentPageVersionIds: vi.fn(),
  mockRedirect: vi.fn(),
  mockSetEmailFlashCookie: vi.fn(),
  mockSignupPublic: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockWriteSignUpReturnTo: vi.fn(),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  signupPublic: mockSignupPublic,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/email-flash-cookie", () => ({
  SIGNUP_PENDING_EMAIL_COOKIE: "publira_web_storefront_signup_pending_email",
  setEmailFlashCookie: mockSetEmailFlashCookie,
}));

vi.mock("#lib/sign-up-return-cookie", () => ({
  clearSignUpReturnTo: mockClearSignUpReturnTo,
  writeSignUpReturnTo: mockWriteSignUpReturnTo,
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
  readConsentPageVersionIds: mockReadConsentPageVersionIds,
}));

/** The form as submitted; a field given as `undefined` is left out of it. */
const formData = (values: Record<string, string | undefined>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) {
      data.set(name, value);
    }
  }

  return data;
};

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const email = "user@example.com";
const password = "secret-password";

const validSignupFields = {
  confirmPassword: password,
  locale: "en",
  name: "Example User",
  email,
  password,
  tenantId,
};

describe("signupAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadConsentPageVersionIds.mockResolvedValue([]);
  });

  it("stores the destination email in a flash cookie and redirects without a query", async () => {
    mockSignupPublic.mockResolvedValueOnce({ ok: true });

    const { signupAction } = await import("./actions");
    await signupAction({ message: "", ok: false }, formData(validSignupFields));

    expect(mockSignupPublic).toHaveBeenCalledWith({
      agreedPageVersionIds: [],
      birthDate: "",
      name: "Example User",
      email,
      password,
      tenantId,
    });
    expect(mockSetEmailFlashCookie).toHaveBeenCalledWith(
      "publira_web_storefront_signup_pending_email",
      email
    );
    expect(mockRedirect).toHaveBeenCalledWith("/signup/pending");
  });

  it("remembers the page the reader signed up from", async () => {
    mockSignupPublic.mockResolvedValueOnce({ ok: true });

    const { signupAction } = await import("./actions");
    await signupAction(
      { message: "", ok: false },
      formData({ ...validSignupFields, returnTo: "/series/abc" })
    );

    expect(mockWriteSignUpReturnTo).toHaveBeenCalledWith("/series/abc");
    expect(mockRedirect).toHaveBeenCalledWith(
      "/signup/pending?returnTo=%2Fseries%2Fabc"
    );
  });

  it.each([
    ["names no page", undefined],
    ["names another site", "https://evil.example"],
  ])(
    "forgets the page an earlier sign-up left when the form %s",
    async (_case, returnTo) => {
      mockSignupPublic.mockResolvedValueOnce({ ok: true });

      const { signupAction } = await import("./actions");
      await signupAction(
        { message: "", ok: false },
        formData({ ...validSignupFields, returnTo })
      );

      expect(mockClearSignUpReturnTo).toHaveBeenCalledOnce();
      expect(mockWriteSignUpReturnTo).not.toHaveBeenCalled();
      expect(mockRedirect).toHaveBeenCalledWith("/signup/pending");
    }
  );

  it("sends the versions of the pages the reader agreed to", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([
      "privacy-v2",
      "terms-v1",
    ]);
    mockSignupPublic.mockResolvedValueOnce({ ok: true });
    const data = formData({ ...validSignupFields, consent: "on" });
    data.append("agreedPageVersionIds", "terms-v1");
    data.append("agreedPageVersionIds", "privacy-v2");

    const { signupAction } = await import("./actions");
    await signupAction({ message: "", ok: false }, data);

    expect(mockSignupPublic).toHaveBeenCalledWith(
      expect.objectContaining({
        agreedPageVersionIds: ["privacy-v2", "terms-v1"],
      })
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith("/signup/pending");
  });

  it("checks the versions against the pages in the locale the form was submitted in", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce(["terms-ja-v1"]);
    mockSignupPublic.mockResolvedValueOnce({ ok: true });

    const data = formData({
      ...validSignupFields,
      consent: "on",
      locale: "ja",
    });

    data.append("agreedPageVersionIds", "terms-ja-v1");

    const { signupAction } = await import("./actions");
    await signupAction({ message: "", ok: false }, data);

    expect(mockReadConsentPageVersionIds).toHaveBeenCalledWith(tenantId, "ja");
    expect(mockSignupPublic).toHaveBeenCalledWith(
      expect.objectContaining({ agreedPageVersionIds: ["terms-ja-v1"] })
    );
  });

  it("asks for consent again when a page was republished after the form rendered", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([
      "terms-v2",
      "privacy-v2",
    ]);
    const data = formData({ ...validSignupFields, consent: "on" });
    data.append("agreedPageVersionIds", "terms-v1");
    data.append("agreedPageVersionIds", "privacy-v2");

    const { signupAction } = await import("./actions");
    const result = await signupAction({ message: "", ok: false }, data);

    expect(result).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:site`);
    expect(mockSignupPublic).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("drops the cached site when the tenant closed sign-up after the form rendered", async () => {
    mockSignupPublic.mockResolvedValueOnce({ ok: false, signUpClosed: true });

    const { signupAction } = await import("./actions");

    const result = await signupAction(
      { message: "", ok: false },
      formData(validSignupFields)
    );

    expect(result).toEqual({
      message: "This site is not accepting new accounts right now.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:site`);
    expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a version sent twice in place of two pages", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([
      "terms-v1",
      "privacy-v2",
    ]);
    const data = formData({ ...validSignupFields, consent: "on" });
    data.append("agreedPageVersionIds", "terms-v1");
    data.append("agreedPageVersionIds", "terms-v1");

    const { signupAction } = await import("./actions");
    const result = await signupAction({ message: "", ok: false }, data);

    expect(result).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockSignupPublic).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("asks for consent when the tenant named a page after the form rendered", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce(["terms-v1"]);

    const { signupAction } = await import("./actions");

    const result = await signupAction(
      { message: "", ok: false },
      formData(validSignupFields)
    );

    expect(result).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockSignupPublic).not.toHaveBeenCalled();
  });

  it("sends no consent once the tenant names no page any more", async () => {
    mockSignupPublic.mockResolvedValueOnce({ ok: true });
    const data = formData({ ...validSignupFields, consent: "on" });
    data.append("agreedPageVersionIds", "terms-v1");

    const { signupAction } = await import("./actions");
    await signupAction({ message: "", ok: false }, data);

    expect(mockSignupPublic).toHaveBeenCalledWith(
      expect.objectContaining({ agreedPageVersionIds: [] })
    );
    expect(mockRedirect).toHaveBeenCalledWith("/signup/pending");
  });

  it("refuses a sign-up that shows pages to agree to without the consent", async () => {
    const data = formData(validSignupFields);
    data.append("agreedPageVersionIds", "terms-v1");

    const { signupAction } = await import("./actions");
    const result = await signupAction({ message: "", ok: false }, data);

    expect(result).toEqual({
      message: "Agree to the listed pages to create an account.",
      ok: false,
    });
    expect(mockSignupPublic).not.toHaveBeenCalled();
  });

  it("does not create the account when the published versions cannot be read", async () => {
    mockReadConsentPageVersionIds.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { signupAction } = await import("./actions");

    const result = await signupAction(
      { message: "", ok: false },
      formData(validSignupFields)
    );

    expect(result).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
    expect(mockSignupPublic).not.toHaveBeenCalled();
  });

  it("asks to check the input when the API refuses it for no named address", async () => {
    mockSignupPublic.mockResolvedValueOnce({ ok: false, refusal: "rejected" });

    const { signupAction } = await import("./actions");

    const result = await signupAction(
      { message: "", ok: false },
      formData(validSignupFields)
    );

    expect(result).toEqual({
      message: "Could not create your account. Please check what you entered.",
      ok: false,
    });
    expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // A refusal by address says nothing about whether the address is
  // registered, so the reader is told to use another one.
  it.each([
    [
      "disposable_domain",
      "This site does not accept addresses from disposable email services. Use another email address.",
    ],
    [
      "refused",
      "This site does not accept this email address. Use another email address.",
    ],
  ] as const)(
    "says why an address the tenant refuses (%s) cannot sign up",
    async (emailRefusal, message) => {
      mockSignupPublic.mockResolvedValueOnce({
        emailRefusal,
        ok: false,
        refusal: "rejected",
      });

      const { signupAction } = await import("./actions");

      const result = await signupAction(
        { message: "", ok: false },
        formData(validSignupFields)
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["too_short", "Enter a password of at least 8 characters."],
    ["too_long", "This password is too long. Enter a shorter one."],
    [
      "too_common",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ] as const)(
    "says why the API refused the password (%s)",
    async (passwordRefusal, message) => {
      mockSignupPublic.mockResolvedValueOnce({
        passwordRefusal,
        ok: false,
        refusal: "rejected",
      });

      const { signupAction } = await import("./actions");

      const result = await signupAction(
        { message: "", ok: false },
        formData(validSignupFields)
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      "under the minimum",
      "short12",
      "Enter a password of at least 8 characters.",
    ],
    [
      "over the byte limit",
      "a".repeat(73),
      "This password is too long. Enter a shorter one.",
    ],
  ])(
    "refuses a password %s before the account is created",
    async (_case, refused, message) => {
      const { signupAction } = await import("./actions");

      const result = await signupAction(
        { message: "", ok: false },
        formData({
          ...validSignupFields,
          confirmPassword: refused,
          password: refused,
        })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSignupPublic).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      "a malformed email address",
      { email: "not-an-email" },
      "Enter a valid email address.",
    ],
    [
      "two different passwords",
      { confirmPassword: "another-password" },
      "The passwords do not match. Enter the same password in both fields.",
    ],
    [
      "no tenant",
      { tenantId: undefined },
      "Tenant ID not found. Check the URL and try again.",
    ],
  ])(
    "refuses a form with %s before the account is created",
    async (_case, submitted, message) => {
      const { signupAction } = await import("./actions");

      const result = await signupAction(
        { message: "", ok: false },
        formData({ ...validSignupFields, ...submitted })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSignupPublic).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  // What was entered may be right, so the reader is told to wait rather than
  // to change it.
  it.each([
    [
      "rate-limited",
      "Too many requests in a short time. Please wait a moment and try again.",
    ],
    ["unavailable", "Could not connect to the server. Please try again later."],
  ] as const)(
    "says a sign-up the API did not take (%s) passes with waiting",
    async (refusal, message) => {
      mockSignupPublic.mockResolvedValueOnce({ ok: false, refusal });

      const { signupAction } = await import("./actions");

      const result = await signupAction(
        { message: "", ok: false },
        formData(validSignupFields)
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  describe("a request from another origin", () => {
    it("is refused before the account is created", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { signupAction } = await import("./actions");

      await expect(
        signupAction({ message: "", ok: false }, formData(validSignupFields))
      ).rejects.toThrow("cross-origin request");

      expect(mockReadConsentPageVersionIds).not.toHaveBeenCalled();
      expect(mockSignupPublic).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
