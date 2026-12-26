import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateCreatorRole,
  mockDeleteCreatorRole,
  mockGetAccessToken,
  mockReorderCreatorRoles,
  mockUpdateCreatorRole,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateCreatorRole: vi.fn(),
  mockDeleteCreatorRole: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockReorderCreatorRoles: vi.fn(),
  mockUpdateCreatorRole: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/messages", async () => {
  const { bindMessages } = await import("@publira/i18n");
  const { sharedCatalog } = await import("@publira/i18n/catalog");

  return {
    getMessagesFor: () =>
      Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  };
});

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/creator-roles", () => ({
  createCreatorRole: mockCreateCreatorRole,
  creatorRolesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:console-creator-roles`,
  deleteCreatorRole: mockDeleteCreatorRole,
  reorderCreatorRoles: mockReorderCreatorRoles,
  updateCreatorRole: mockUpdateCreatorRole,
}));

const roleId = "018f0e6a-8000-7000-8000-000000000001";
const otherRoleId = "018f0e6a-8000-7000-8000-000000000002";

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

const reorderFormData = (
  ids: readonly string[],
  expectedIds: readonly string[]
): FormData =>
  formData({
    creator_role_ids: JSON.stringify(ids),
    expected_creator_role_ids: JSON.stringify(expectedIds),
  });

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createCreatorRoleAction", () => {
  it("creates the role under its trimmed name and clears the role list", async () => {
    mockCreateCreatorRole.mockResolvedValueOnce({ ok: true });
    const { createCreatorRoleAction } = await import("./actions");

    const result = await createCreatorRoleAction(
      null,
      formData({ name: "  Colorist  " })
    );

    expect(result).toEqual({ message: "Role created.", ok: true });
    expect(mockCreateCreatorRole).toHaveBeenCalledWith(
      { name: "Colorist", tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creator-roles`
    );
  });

  it.each([
    ["no name", "   ", "Role name is required."],
    [
      "a name over 50 characters",
      "a".repeat(51),
      "Role name must be 50 characters or fewer.",
    ],
  ])("refuses %s before anything is sent", async (_label, name, message) => {
    const { createCreatorRoleAction } = await import("./actions");

    const result = await createCreatorRoleAction(null, formData({ name }));

    expect(result).toEqual({ message, ok: false });
    expect(mockCreateCreatorRole).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and clears nothing", async () => {
    mockCreateCreatorRole.mockResolvedValueOnce({
      message: "A role with this name already exists.",
      ok: false,
    });
    const { createCreatorRoleAction } = await import("./actions");

    const result = await createCreatorRoleAction(
      null,
      formData({ name: "Colorist" })
    );

    expect(result).toEqual({
      message: "A role with this name already exists.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("renameCreatorRoleAction", () => {
  it("renames the role the row names and clears the role list", async () => {
    mockUpdateCreatorRole.mockResolvedValueOnce({ ok: true });
    const { renameCreatorRoleAction } = await import("./actions");

    const result = await renameCreatorRoleAction(
      null,
      formData({ creator_role_id: roleId, name: "Letterer" })
    );

    expect(result).toEqual({ message: "Role updated.", ok: true });
    expect(mockUpdateCreatorRole).toHaveBeenCalledWith(
      { id: roleId, name: "Letterer", tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creator-roles`
    );
  });

  it("refuses a rename that names no role before anything is sent", async () => {
    const { renameCreatorRoleAction } = await import("./actions");

    const result = await renameCreatorRoleAction(
      null,
      formData({ creator_role_id: "", name: "Letterer" })
    );

    expect(result).toEqual({
      message: "The role ID to update is missing.",
      ok: false,
    });
    expect(mockUpdateCreatorRole).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and clears nothing", async () => {
    mockUpdateCreatorRole.mockResolvedValueOnce({
      message: "The role no longer exists.",
      ok: false,
    });
    const { renameCreatorRoleAction } = await import("./actions");

    const result = await renameCreatorRoleAction(
      null,
      formData({ creator_role_id: roleId, name: "Letterer" })
    );

    expect(result).toEqual({
      message: "The role no longer exists.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteCreatorRoleAction", () => {
  it("deletes the role the row names and clears the role list", async () => {
    mockDeleteCreatorRole.mockResolvedValueOnce({ ok: true });
    const { deleteCreatorRoleAction } = await import("./actions");

    const result = await deleteCreatorRoleAction(
      null,
      formData({ creator_role_id: roleId })
    );

    expect(result).toEqual({ message: "Role deleted.", ok: true });
    expect(mockDeleteCreatorRole).toHaveBeenCalledWith(
      { id: roleId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creator-roles`
    );
  });

  it("refuses a role ID that is not one before anything is sent", async () => {
    const { deleteCreatorRoleAction } = await import("./actions");

    const result = await deleteCreatorRoleAction(
      null,
      formData({ creator_role_id: "not-an-id" })
    );

    expect(result).toEqual({
      message: "The role ID to update is missing.",
      ok: false,
    });
    expect(mockDeleteCreatorRole).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and clears nothing", async () => {
    mockDeleteCreatorRole.mockResolvedValueOnce({
      message: "The role is still credited on an episode.",
      ok: false,
    });
    const { deleteCreatorRoleAction } = await import("./actions");

    const result = await deleteCreatorRoleAction(
      null,
      formData({ creator_role_id: roleId })
    );

    expect(result).toEqual({
      message: "The role is still credited on an episode.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("reorderCreatorRolesAction", () => {
  it("sends the new order with the order it replaces and clears the role list", async () => {
    mockReorderCreatorRoles.mockResolvedValueOnce({ ok: true });
    const { reorderCreatorRolesAction } = await import("./actions");

    const result = await reorderCreatorRolesAction(
      reorderFormData([otherRoleId, roleId], [roleId, otherRoleId])
    );

    expect(result).toEqual({ ok: true });
    expect(mockReorderCreatorRoles).toHaveBeenCalledWith(
      {
        expectedIds: [roleId, otherRoleId],
        ids: [otherRoleId, roleId],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creator-roles`
    );
  });

  it.each([
    [
      "a count that does not match the list it was made from",
      [otherRoleId, roleId],
      [roleId],
    ],
    ["no role at all", [], []],
  ])("refuses %s before anything is sent", async (_label, ids, expectedIds) => {
    const { reorderCreatorRolesAction } = await import("./actions");

    const result = await reorderCreatorRolesAction(
      reorderFormData(ids, expectedIds)
    );

    expect(result).toEqual({
      message: "Could not change the role priority. Please try again later.",
      ok: false,
    });
    expect(mockReorderCreatorRoles).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and clears nothing", async () => {
    mockReorderCreatorRoles.mockResolvedValueOnce({
      message: "The roles changed while you were sorting them.",
      ok: false,
    });
    const { reorderCreatorRolesAction } = await import("./actions");

    const result = await reorderCreatorRolesAction(
      reorderFormData([otherRoleId, roleId], [roleId, otherRoleId])
    );

    expect(result).toEqual({
      message: "The roles changed while you were sorting them.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockCreateCreatorRole).not.toHaveBeenCalled();
  expect(mockUpdateCreatorRole).not.toHaveBeenCalled();
  expect(mockDeleteCreatorRole).not.toHaveBeenCalled();
  expect(mockReorderCreatorRoles).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "createCreatorRoleAction",
      async (actions: typeof import("./actions")) =>
        await actions.createCreatorRoleAction(
          null,
          formData({ name: "Colorist" })
        ),
    ],
    [
      "renameCreatorRoleAction",
      async (actions: typeof import("./actions")) =>
        await actions.renameCreatorRoleAction(
          null,
          formData({ creator_role_id: roleId, name: "Letterer" })
        ),
    ],
    [
      "deleteCreatorRoleAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteCreatorRoleAction(
          null,
          formData({ creator_role_id: roleId })
        ),
    ],
    [
      "reorderCreatorRolesAction",
      async (actions: typeof import("./actions")) =>
        await actions.reorderCreatorRolesAction(
          reorderFormData([otherRoleId, roleId], [roleId, otherRoleId])
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
