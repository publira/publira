import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthModule from "#lib/auth";
import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockCreatePlatformOperator,
  mockGetPlatformCurrentOperator,
  mockGetPlatformLocale,
  mockRedirect,
  mockResolveAccessToken,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreatePlatformOperator: vi.fn(),
  mockGetPlatformCurrentOperator:
    vi.fn<typeof AuthModule.getPlatformCurrentOperator>(),
  mockGetPlatformLocale: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockResolveAccessToken: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  getPlatformCurrentOperator: mockGetPlatformCurrentOperator,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: mockGetPlatformLocale };
});

vi.mock("#lib/operators", () => ({
  createPlatformOperator: mockCreatePlatformOperator,
  platformOperatorsCacheTag: "platform:operators",
}));

vi.mock("#lib/dashboard", () => ({
  platformDashboardCacheTag: "platform:dashboard",
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

const operatorFormData = (): FormData => {
  const formData = new FormData();
  formData.set("operator_email", "new.operator@example.com");
  formData.set("operator_name", "Jordan Lee");
  formData.set("operator_role", "platform_operator");

  return formData;
};

const signedInAs = (role: string) => {
  mockGetPlatformCurrentOperator.mockResolvedValue({
    ok: true,
    operator: { name: "Avery Quinn", publicId: "operator_001", role },
  });
};

describe("createOperatorAction", () => {
  beforeEach(() => {
    vi.resetModules();
    // `withPlatformSessionReauth` resolves the session before the mutation
    // runs; without a token the Action would redirect to /login instead.
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
    signedInAs("platform_super_admin");
  });

  it.each(["platform_operator", "platform_auditor"])(
    "refuses a %s without calling the API",
    async (role) => {
      signedInAs(role);

      const { createOperatorAction } = await import("./actions");

      await expect(
        createOperatorAction(null, operatorFormData())
      ).resolves.toEqual({
        message:
          "You do not have permission to perform this action. Go back or use an account that does.",
        ok: false,
      });
      expect(mockCreatePlatformOperator).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("clears the operators, the dashboard, and the audit log before returning to the list", async () => {
    mockCreatePlatformOperator.mockResolvedValueOnce({ ok: true });

    const { createOperatorAction } = await import("./actions");

    await expect(
      createOperatorAction(null, operatorFormData())
    ).rejects.toThrow("NEXT_REDIRECT:/operators");
    expect(mockUpdateTag.mock.calls.map(([tag]) => tag)).toEqual([
      "platform:operators",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it.each(["platform_auditor", "platform_operator", "platform_super_admin"])(
    "creates a %s with the submitted email, name, and role",
    async (role) => {
      mockCreatePlatformOperator.mockResolvedValueOnce({ ok: true });
      const formData = operatorFormData();
      formData.set("operator_role", role);

      const { createOperatorAction } = await import("./actions");

      await expect(createOperatorAction(null, formData)).rejects.toThrow(
        "NEXT_REDIRECT:/operators"
      );
      expect(mockCreatePlatformOperator).toHaveBeenCalledExactlyOnceWith({
        email: "new.operator@example.com",
        locale: "en",
        name: "Jordan Lee",
        role,
      });
    }
  );

  it.each([
    {
      field: "operator_role",
      message: "Name, email, and role are all required.",
      submitted: "a role the platform does not have",
      value: "tenant_admin",
    },
    {
      field: "operator_role",
      message: "Name, email, and role are all required.",
      submitted: "an empty role",
      value: "",
    },
    {
      field: "operator_name",
      message: "Name, email, and role are all required.",
      submitted: "no name",
      value: null,
    },
    {
      field: "operator_email",
      message: "Enter your email address.",
      submitted: "no email",
      value: null,
    },
  ])(
    "refuses a form with $submitted without calling the API",
    async ({ field, message, value }) => {
      const formData = operatorFormData();

      if (value === null) {
        formData.delete(field);
      } else {
        formData.set(field, value);
      }

      const { createOperatorAction } = await import("./actions");

      await expect(createOperatorAction(null, formData)).resolves.toEqual({
        message,
        ok: false,
      });
      expect(mockCreatePlatformOperator).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("clears nothing and stays on the form when the creation fails", async () => {
    mockCreatePlatformOperator.mockResolvedValueOnce({
      message: "Could not create the operator.",
      ok: false,
    });

    const { createOperatorAction } = await import("./actions");

    await expect(
      createOperatorAction(null, operatorFormData())
    ).resolves.toEqual({
      message: "Could not create the operator.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before creating the operator", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { createOperatorAction } = await import("./actions");

    await expect(
      createOperatorAction(null, operatorFormData())
    ).rejects.toThrow("forbidden");
    expect(mockCreatePlatformOperator).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
