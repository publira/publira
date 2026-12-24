// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { getMessagesFor } from "#lib/messages";
import type { PlatformMessageAccessor } from "#lib/messages";
import type {
  PlatformTenantAdminInvitation,
  PlatformTenantMemberSummary,
} from "#lib/tenants";

import { TenantMembersManager } from "./tenant-members-manager";

/** The catalog the mocked `<Message>` renders from, once a test resolves it. */
interface CatalogState {
  t?: PlatformMessageAccessor;
}

const state = vi.hoisted((): CatalogState => ({}));

// `<Message>` is an async Server Component that only the Next.js compiler can
// render. The catalog is the real one, resolved ahead so the tree renders
// without suspending.
vi.mock("#components/message", () => ({
  Message: ({ message, values }: MessageProps) => state.t?.(message, values),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const actions = vi.hoisted(() => ({
  addTenantMemberAction: vi.fn(),
  cancelTenantAdminInvitationAction: vi.fn(),
  createTenantAdminInvitationAction: vi.fn(),
  removeTenantMemberAction: vi.fn(),
  resendTenantAdminInvitationAction: vi.fn(),
  updateTenantMemberRoleAction: vi.fn(),
}));

vi.mock("../../_lib/actions", () => actions);

const tenantId = "01a0deb5-0000-7000-8000-00000000000a";

const member: PlatformTenantMemberSummary = {
  createdAt: "2026-06-01T00:00:00Z",
  email: "editor@tenant.example",
  name: "Avery Editor",
  role: "tenant_editor",
  status: "active",
  userId: "01a0deb5-0000-7000-8000-00000000000b",
};

const invitation = (
  status: string,
  email: string,
  role = "tenant_admin"
): PlatformTenantAdminInvitation => ({
  acceptedAt: "",
  canceledAt: "",
  createdAt: "2026-06-01T00:00:00Z",
  expiresAt: "2026-06-08T00:00:00Z",
  id: `invitation-${status}`,
  email,
  role,
  status,
});

const renderManager = async (
  invitations: PlatformTenantAdminInvitation[] = [],
  { canWrite = true, members = [member] } = {}
) =>
  render(
    await TenantMembersManager({
      canWrite,
      invitations,
      members,
      tenantId,
      consoleOrigin: "https://admin.tenant.example",
      locale: "en",
      timeZone: "UTC",
    })
  );

beforeEach(async () => {
  state.t = await getMessagesFor("en");
});

afterEach(() => {
  cleanup();

  for (const action of Object.values(actions)) {
    action.mockReset();
  }
});

const membersRow = () => screen.getByRole("row", { name: /Avery Editor/u });

const invitationButtons = (email: string) => {
  const row = screen.getByRole("row", { name: new RegExp(email, "u") });

  return {
    cancel: within(row).getByRole("button", { name: "Cancel" }),
    resend: within(row).getByRole("button", { name: "Resend" }),
  };
};

const isDisabled = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true";

describe("TenantMembersManager", () => {
  it("shows an auditor the members and the invitations without a control that changes them", async () => {
    await renderManager([invitation("pending", "pending@tenant.example")], {
      canWrite: false,
    });

    expect(membersRow()).toBeTruthy();
    expect(
      screen.getByRole("row", { name: /pending@tenant\.example/u })
    ).toBeTruthy();
    // What is left turns the pages of the two lists.
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((name) => name !== "Previous" && name !== "Next")
    ).toEqual([]);
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });

  it("does not ask an auditor to add a member to an empty list", async () => {
    await renderManager([], { canWrite: false, members: [] });

    expect(screen.getByText("No members yet.")).toBeTruthy();
  });

  it("links to the tenant's console beside the invitation form", async () => {
    await renderManager();

    const link = screen.getByRole("link", {
      name: "https://admin.tenant.example",
    });

    expect(link.getAttribute("href")).toBe("https://admin.tenant.example");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("closes the role dialog once the role is saved", async () => {
    actions.updateTenantMemberRoleAction.mockResolvedValue({
      message: "Role updated.",
      ok: true,
    });
    await renderManager();

    fireEvent.click(
      within(membersRow()).getByRole("button", { name: "Change role" })
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "Tenant admin" })
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Change role" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    const formData: FormData =
      actions.updateTenantMemberRoleAction.mock.calls[0]?.[1];

    expect(formData.get("member_role")).toBe("tenant_admin");
    expect(formData.get("member_user_id")).toBe(member.userId);
    expect(formData.get("tenant_id")).toBe(tenantId);
  });

  it("keeps the role dialog open with the reason when the save is refused", async () => {
    actions.updateTenantMemberRoleAction.mockResolvedValue({
      message: "Could not update the role.",
      ok: false,
    });
    await renderManager();

    fireEvent.click(
      within(membersRow()).getByRole("button", { name: "Change role" })
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Change role" })
    );

    expect(
      await within(dialog).findByText("Could not update the role.")
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("reports a removal above the list rather than on the row it removes", async () => {
    actions.removeTenantMemberAction.mockResolvedValue({
      message: "Member removed.",
      ok: true,
    });
    await renderManager();

    fireEvent.click(
      within(membersRow()).getByRole("button", { name: "Remove" })
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    const message = await screen.findByText("Member removed.");
    expect(membersRow().contains(message)).toBe(false);

    const formData: FormData =
      actions.removeTenantMemberAction.mock.calls[0]?.[1];

    expect(formData.get("member_user_id")).toBe(member.userId);
    expect(formData.get("tenant_id")).toBe(tenantId);
  });

  it("keeps a refused removal on its own row", async () => {
    actions.removeTenantMemberAction.mockResolvedValue({
      message: "Could not remove the member.",
      ok: false,
    });
    await renderManager();

    fireEvent.click(
      within(membersRow()).getByRole("button", { name: "Remove" })
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(
      await within(membersRow()).findByText("Could not remove the member.")
    ).toBeTruthy();
  });

  it("names the role each invitation grants, in a list not titled for admins", async () => {
    await renderManager([
      invitation("pending", "new-editor@tenant.example", "tenant_editor"),
      invitation("expired", "new-auditor@tenant.example", "tenant_auditor"),
    ]);

    const editorRow = screen.getByRole("row", {
      name: /new-editor@tenant\.example/u,
    });

    const auditorRow = screen.getByRole("row", {
      name: /new-auditor@tenant\.example/u,
    });

    expect(
      within(editorRow).getByRole("cell", { name: "Editor" })
    ).toBeTruthy();
    expect(
      within(auditorRow).getByRole("cell", { name: "Auditor" })
    ).toBeTruthy();
    expect(screen.getByText("Invitations")).toBeTruthy();
    expect(screen.queryByText(/admin invitation/iu)).toBeNull();
  });

  it("resends a pending or an expired invitation, and cancels only a pending one", async () => {
    await renderManager([
      invitation("pending", "pending@tenant.example"),
      invitation("expired", "expired@tenant.example"),
      invitation("accepted", "accepted@tenant.example"),
      invitation("canceled", "canceled@tenant.example"),
    ]);

    expect(isDisabled(invitationButtons("pending@tenant.example").resend)).toBe(
      false
    );
    expect(isDisabled(invitationButtons("pending@tenant.example").cancel)).toBe(
      false
    );
    expect(isDisabled(invitationButtons("expired@tenant.example").resend)).toBe(
      false
    );
    expect(isDisabled(invitationButtons("expired@tenant.example").cancel)).toBe(
      true
    );
    expect(
      isDisabled(invitationButtons("accepted@tenant.example").resend)
    ).toBe(true);
    expect(
      isDisabled(invitationButtons("accepted@tenant.example").cancel)
    ).toBe(true);
    expect(
      isDisabled(invitationButtons("canceled@tenant.example").resend)
    ).toBe(true);
    expect(
      isDisabled(invitationButtons("canceled@tenant.example").cancel)
    ).toBe(true);
  });
});
