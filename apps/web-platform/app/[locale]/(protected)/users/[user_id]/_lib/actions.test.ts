import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockDeletePlatformEndUser,
  mockGetPlatformCurrentOperator,
  mockGetPlatformLocale,
  mockRedirect,
  mockRedirectToLoginIfSessionRejected,
  mockSuspendPlatformEndUser,
  mockUnsuspendPlatformEndUser,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeletePlatformEndUser: vi.fn(),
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
  mockSuspendPlatformEndUser: vi.fn(),
  mockUnsuspendPlatformEndUser: vi.fn(),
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

vi.mock("#lib/users", () => ({
  deletePlatformEndUser: mockDeletePlatformEndUser,
  platformEndUsersCacheTag: "platform:users",
  suspendPlatformEndUser: mockSuspendPlatformEndUser,
  unsuspendPlatformEndUser: mockUnsuspendPlatformEndUser,
}));

vi.mock("#lib/dashboard", () => ({
  platformDashboardCacheTag: "platform:dashboard",
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

const endUserTags = [
  "platform:users",
  "platform:dashboard",
  "platform:audit-logs",
];

const clearedTags = (): string[] =>
  mockUpdateTag.mock.calls.map(([tag]) => tag);

const endUserId = "0199a3c0-0000-7000-8000-00000000000a";

const userForm = (userId: string): FormData => {
  const formData = new FormData();
  formData.set("user_id", userId);

  return formData;
};

type Actions = typeof import("./actions");

const actionRuns = [
  {
    action: "suspendEndUserAction",
    run: async (actions: Actions) =>
      await actions.suspendEndUserAction(null, userForm(endUserId)),
  },
  {
    action: "unsuspendEndUserAction",
    run: async (actions: Actions) =>
      await actions.unsuspendEndUserAction(null, userForm(endUserId)),
  },
  {
    action: "deleteEndUserAction",
    run: async (actions: Actions) =>
      await actions.deleteEndUserAction(null, userForm(endUserId)),
  },
];

/** `GetMe` answers that name no operator who may manage end users. */
const callersWhoMayNotManageEndUsers = [
  {
    caller: "a platform auditor",
    me: {
      ok: true,
      operator: {
        name: "Morgan Diaz",
        publicId: "OPERATOR003",
        role: "platform_auditor",
      },
    },
  },
  { caller: "a failed GetMe", me: { ok: false, requiresSignIn: false } },
];

const expectNoEndUserChange = () => {
  expect(mockSuspendPlatformEndUser).not.toHaveBeenCalled();
  expect(mockUnsuspendPlatformEndUser).not.toHaveBeenCalled();
  expect(mockDeletePlatformEndUser).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
  expect(mockRedirect).not.toHaveBeenCalled();
};

describe("end-user detail actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetPlatformLocale.mockResolvedValue("en");
    mockGetPlatformCurrentOperator.mockResolvedValue({
      ok: true,
      operator: {
        name: "Taylor Reed",
        publicId: "OPERATOR001",
        role: "platform_operator",
      },
    });
  });

  it("suspending or unsuspending clears the end users, the dashboard's pending count, and the audit log", async () => {
    mockSuspendPlatformEndUser.mockResolvedValueOnce({ ok: true });
    mockUnsuspendPlatformEndUser.mockResolvedValueOnce({ ok: true });

    const { suspendEndUserAction, unsuspendEndUserAction } =
      await import("./actions");

    await expect(
      suspendEndUserAction(null, userForm(endUserId))
    ).resolves.toEqual({ message: "", ok: true });
    await expect(
      unsuspendEndUserAction(null, userForm(endUserId))
    ).resolves.toEqual({ message: "", ok: true });

    expect(mockSuspendPlatformEndUser).toHaveBeenCalledWith(endUserId, "en");
    expect(mockUnsuspendPlatformEndUser).toHaveBeenCalledWith(endUserId, "en");
    expect(clearedTags()).toEqual([...endUserTags, ...endUserTags]);
  });

  it("deleting an end user clears the same reads before returning to the list", async () => {
    mockDeletePlatformEndUser.mockResolvedValueOnce({ ok: true });

    const { deleteEndUserAction } = await import("./actions");

    await expect(
      deleteEndUserAction(null, userForm(endUserId))
    ).rejects.toThrow("NEXT_REDIRECT:/users");
    expect(clearedTags()).toEqual(endUserTags);
  });

  it.each([
    ["suspendEndUserAction", mockSuspendPlatformEndUser],
    ["unsuspendEndUserAction", mockUnsuspendPlatformEndUser],
    ["deleteEndUserAction", mockDeletePlatformEndUser],
  ] as const)(
    "%s answers with the refusal the API met, clears nothing, and stays on the page",
    async (name, mockChange) => {
      mockChange.mockResolvedValueOnce({
        message: "The requested item could not be found.",
        ok: false,
      });

      const actions = await import("./actions");

      await expect(actions[name](null, userForm(endUserId))).resolves.toEqual({
        message: "The requested item could not be found.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(
    actionRuns.flatMap((run) =>
      callersWhoMayNotManageEndUsers.map((caller) => ({ ...run, ...caller }))
    )
  )("$action refuses $caller and changes nothing", async ({ me, run }) => {
    mockGetPlatformCurrentOperator.mockResolvedValue(me);

    await expect(run(await import("./actions"))).resolves.toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
    expectNoEndUserChange();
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
      expectNoEndUserChange();
    }
  );

  it("sends no request for a user ID that is not a UUID", async () => {
    const { suspendEndUserAction } = await import("./actions");

    const result = await suspendEndUserAction(null, userForm("SeedUSERAAA1"));

    expect(result?.ok).toBe(false);
    expect(mockSuspendPlatformEndUser).not.toHaveBeenCalled();
  });

  it.each(actionRuns)(
    "$action refuses a cross-origin submission before changing the end user",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expectNoEndUserChange();
    }
  );
});
