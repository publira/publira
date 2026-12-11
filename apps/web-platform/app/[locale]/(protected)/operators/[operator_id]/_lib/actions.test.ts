import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockDeactivatePlatformOperator,
  mockGetPlatformCurrentOperator,
  mockGetPlatformLocale,
  mockRedirect,
  mockRedirectToLoginIfSessionRejected,
  mockSuspendPlatformOperator,
  mockUnsuspendPlatformOperator,
  mockUpdatePlatformOperatorRole,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeactivatePlatformOperator: vi.fn(),
  mockGetPlatformCurrentOperator: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRedirectToLoginIfSessionRejected: vi.fn(
    (...results: { ok: boolean; requiresSignIn?: boolean }[]): Promise<void> =>
      results.some((result) => result.requiresSignIn)
        ? Promise.reject(new Error("NEXT_REDIRECT:/login"))
        : Promise.resolve()
  ),
  mockSuspendPlatformOperator: vi.fn(),
  mockUnsuspendPlatformOperator: vi.fn(),
  mockUpdatePlatformOperatorRole: vi.fn(),
  mockUpdateTag: vi.fn<(tag: string) => void>(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth", () => ({
  getPlatformCurrentOperator: mockGetPlatformCurrentOperator,
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: mockRedirectToLoginIfSessionRejected,
  withPlatformSessionReauth: <T>(operation: () => Promise<T>) => operation(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: mockGetPlatformLocale };
});

vi.mock("#lib/operators", () => ({
  deactivatePlatformOperator: mockDeactivatePlatformOperator,
  platformOperatorsCacheTag: "platform:operators",
  suspendPlatformOperator: mockSuspendPlatformOperator,
  unsuspendPlatformOperator: mockUnsuspendPlatformOperator,
  updatePlatformOperatorRole: mockUpdatePlatformOperatorRole,
}));

vi.mock("#lib/dashboard", () => ({
  platformDashboardCacheTag: "platform:dashboard",
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

const clearedTags = (): string[] =>
  mockUpdateTag.mock.calls.map(([tag]) => tag);

const otherOperator = {
  id: "0199a3c0-0000-7000-8000-000000000002",
  publicId: "OPERATOR002",
};

const targetForm = (target: { id: string; publicId: string }): FormData => {
  const formData = new FormData();
  formData.set("operator_id", target.id);
  formData.set("operator_public_id", target.publicId);

  return formData;
};

const self = {
  id: "0199a3c0-0000-7000-8000-000000000001",
  publicId: "OPERATOR001",
};

const roleForm = (target: { id: string; publicId: string }): FormData => {
  const formData = targetForm(target);
  formData.set("operator_role", "platform_auditor");

  return formData;
};

type Actions = typeof import("./actions");

/** Each Action, submitted against another operator. */
const actionRuns = [
  {
    action: "updateOperatorRoleAction",
    run: async (actions: Actions) =>
      await actions.updateOperatorRoleAction(null, roleForm(otherOperator)),
  },
  {
    action: "suspendOperatorAction",
    run: async (actions: Actions) =>
      await actions.suspendOperatorAction(null, targetForm(otherOperator)),
  },
  {
    action: "unsuspendOperatorAction",
    run: async (actions: Actions) =>
      await actions.unsuspendOperatorAction(null, targetForm(otherOperator)),
  },
  {
    action: "deactivateOperatorAction",
    run: async (actions: Actions) =>
      await actions.deactivateOperatorAction(null, targetForm(otherOperator)),
  },
];

/** `GetMe` answers that name no super admin. */
const callersWithoutSuperAdmin = [
  {
    caller: "a platform operator",
    me: {
      ok: true,
      operator: {
        name: "Morgan Diaz",
        publicId: "OPERATOR003",
        role: "platform_operator",
      },
    },
  },
  {
    caller: "a platform auditor",
    me: {
      ok: true,
      operator: {
        name: "Jordan Lee",
        publicId: "OPERATOR004",
        role: "platform_auditor",
      },
    },
  },
  { caller: "a failed GetMe", me: { ok: false, requiresSignIn: false } },
];

const expectNoOperatorChange = () => {
  expect(mockUpdatePlatformOperatorRole).not.toHaveBeenCalled();
  expect(mockSuspendPlatformOperator).not.toHaveBeenCalled();
  expect(mockUnsuspendPlatformOperator).not.toHaveBeenCalled();
  expect(mockDeactivatePlatformOperator).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
  expect(mockRedirect).not.toHaveBeenCalled();
};

describe("operator detail actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetPlatformLocale.mockResolvedValue("en");
    mockGetPlatformCurrentOperator.mockResolvedValue({
      ok: true,
      operator: {
        name: "Taylor Reed",
        publicId: "OPERATOR001",
        role: "platform_super_admin",
      },
    });
  });

  it("changing a role clears the operators, the dashboard's role grants, and the audit log", async () => {
    mockUpdatePlatformOperatorRole.mockResolvedValueOnce({ ok: true });

    const { updateOperatorRoleAction } = await import("./actions");

    await updateOperatorRoleAction(null, roleForm(otherOperator));

    expect(mockUpdatePlatformOperatorRole).toHaveBeenCalledWith({
      locale: "en",
      operatorId: "0199a3c0-0000-7000-8000-000000000002",
      role: "platform_auditor",
    });

    expect(clearedTags()).toEqual([
      "platform:operators",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it("suspending or unsuspending an operator clears the operators and the audit log", async () => {
    mockSuspendPlatformOperator.mockResolvedValueOnce({ ok: true });
    mockUnsuspendPlatformOperator.mockResolvedValueOnce({ ok: true });

    const { suspendOperatorAction, unsuspendOperatorAction } =
      await import("./actions");

    await expect(
      suspendOperatorAction(null, targetForm(otherOperator))
    ).resolves.toEqual({ message: "", ok: true });
    await expect(
      unsuspendOperatorAction(null, targetForm(otherOperator))
    ).resolves.toEqual({ message: "", ok: true });

    expect(mockSuspendPlatformOperator).toHaveBeenCalledWith(
      otherOperator.id,
      "en"
    );
    expect(mockUnsuspendPlatformOperator).toHaveBeenCalledWith(
      otherOperator.id,
      "en"
    );

    const expected = ["platform:operators", "platform:audit-logs"];
    expect(clearedTags()).toEqual([...expected, ...expected]);
  });

  it("deactivating an operator clears the operators, the dashboard, and the audit log before redirecting", async () => {
    mockDeactivatePlatformOperator.mockResolvedValueOnce({ ok: true });

    const { deactivateOperatorAction } = await import("./actions");

    await expect(
      deactivateOperatorAction(null, targetForm(otherOperator))
    ).rejects.toThrow("NEXT_REDIRECT:/operators");

    expect(clearedTags()).toEqual([
      "platform:operators",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it.each([
    ["suspendOperatorAction", mockSuspendPlatformOperator],
    ["unsuspendOperatorAction", mockUnsuspendPlatformOperator],
    ["deactivateOperatorAction", mockDeactivatePlatformOperator],
  ] as const)(
    "%s answers with the refusal the API met, clears nothing, and stays on the page",
    async (name, mockChange) => {
      mockChange.mockResolvedValueOnce({
        message: "The account is not in a status this change starts from.",
        ok: false,
      });

      const actions = await import("./actions");

      await expect(
        actions[name](null, targetForm(otherOperator))
      ).resolves.toEqual({
        message: "The account is not in a status this change starts from.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(
    actionRuns.flatMap((run) =>
      callersWithoutSuperAdmin.map((caller) => ({ ...run, ...caller }))
    )
  )("$action refuses $caller and changes nothing", async ({ me, run }) => {
    mockGetPlatformCurrentOperator.mockResolvedValue(me);

    await expect(run(await import("./actions"))).resolves.toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
    expectNoOperatorChange();
  });

  it.each(actionRuns)(
    "$action sends a rejected session to login before changing anything",
    async ({ run }) => {
      const me = { ok: false, requiresSignIn: true };
      mockGetPlatformCurrentOperator.mockResolvedValue(me);

      await expect(run(await import("./actions"))).rejects.toThrow(
        "NEXT_REDIRECT:/login"
      );
      expect(mockRedirectToLoginIfSessionRejected).toHaveBeenCalledWith(me);
      expectNoOperatorChange();
    }
  );

  it.each([
    {
      action: "updateOperatorRoleAction",
      message: "You cannot change your own role.",
      run: async (actions: Actions) =>
        await actions.updateOperatorRoleAction(null, roleForm(self)),
    },
    {
      action: "suspendOperatorAction",
      message: "You cannot suspend your own account.",
      run: async (actions: Actions) =>
        await actions.suspendOperatorAction(null, targetForm(self)),
    },
    {
      action: "deactivateOperatorAction",
      message: "You cannot deactivate your own account.",
      run: async (actions: Actions) =>
        await actions.deactivateOperatorAction(null, targetForm(self)),
    },
  ])(
    "$action refuses a super admin acting on their own account",
    async ({ message, run }) => {
      await expect(run(await import("./actions"))).resolves.toEqual({
        message,
        ok: false,
      });
      expectNoOperatorChange();
    }
  );

  it("sends no request for an operator ID that is not a UUID", async () => {
    const { suspendOperatorAction } = await import("./actions");

    const result = await suspendOperatorAction(
      null,
      targetForm({ id: "OPERATOR002", publicId: "OPERATOR002" })
    );

    expect(result?.ok).toBe(false);
    expect(mockSuspendPlatformOperator).not.toHaveBeenCalled();
  });

  it.each(actionRuns)(
    "$action refuses a cross-origin submission before changing the operator",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expectNoOperatorChange();
    }
  );
});
