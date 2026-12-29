// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import * as Toast from "@publira/ui-components/toast";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { dropOver } from "#components/sortable-list.testing";
import type { ReorderResult } from "#lib/reorder-form";

import type { CreatorRoleListItem } from "../creator-role-types";
import { CreatorRoleList } from "./creator-role-list";

const reorder = vi.fn<(formData: FormData) => Promise<ReorderResult>>();

vi.mock("@dnd-kit/react", () => import("#components/sortable-list.testing"));

vi.mock(
  "@dnd-kit/react/sortable",
  () => import("#components/sortable-list.testing")
);

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all. What the list is responsible for is the payload it
// hands them, which is why `reorder` is inspected rather than stubbed away.
vi.mock("../_lib/actions", () => ({
  deleteCreatorRoleAction: vi.fn(),
  renameCreatorRoleAction: vi.fn(),
  reorderCreatorRolesAction: (formData: FormData) => reorder(formData),
}));

// The rows are composed on the server, where each string is a `<Message>`.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const creatorRoles: CreatorRoleListItem[] = [
  { id: "ROLE001", name: "Original Author" },
  { id: "ROLE002", name: "Artist" },
  { id: "ROLE003", name: "Writer" },
];

const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">
    <Toast.Provider>{children}</Toast.Provider>
  </AdminLocaleTestProvider>
);

const renderList = async (ui: ReactNode) => {
  await act(() => {
    render(ui, { wrapper: EnglishConsole });
  });
  await screen.findByRole("button", { name: "Reorder Artist" });
};

/** The role names in the order the rows are on screen. */
const namesOnScreen = () =>
  screen.getAllByRole<HTMLInputElement>("textbox").map((input) => input.value);

const submittedOrder = (field: string): string[] => {
  const formData = reorder.mock.calls.at(0)?.at(0);

  if (!formData) {
    throw new Error("the reorder Action was never called");
  }

  // SAFETY: the list writes the field as the JSON of the ids in their order.
  return JSON.parse(String(formData.get(field))) as string[];
};

beforeEach(() => {
  reorder.mockResolvedValue({ ok: true });
});

const answer = { current: Promise.withResolvers<ReorderResult>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  answer.current.resolve({ ok: true });
  answer.current = Promise.withResolvers<ReorderResult>();
});

describe("CreatorRoleList", () => {
  it("lists the roles in priority order and states each position", async () => {
    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    expect(namesOnScreen()).toEqual(["Original Author", "Artist", "Writer"]);
    expect(
      screen.getAllByText(/^Priority /u).map((hint) => hint.textContent)
    ).toEqual(["Priority 1", "Priority 2", "Priority 3"]);
  });

  // The name box carries no visible label — the value in it is the name — so
  // the only thing that names it for a screen reader is the visually hidden
  // label `Field` ties to it.
  it("names each name box after the role it edits", async () => {
    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByRole<HTMLInputElement>("textbox", {
        name: "Name of Artist",
      }).value
    ).toBe("Artist");
  });

  // The handle is what the pointer, the touch screen and the keyboard sensor
  // all pick a row up by, so every row has to offer one.
  it("gives every row a drag handle named after the role it moves", async () => {
    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    expect(
      screen
        .getAllByRole("button", { name: /^Reorder /u })
        .map((handle) => handle.textContent)
    ).toEqual(["Reorder Original Author", "Reorder Artist", "Reorder Writer"]);
  });

  it("posts the whole order it wants beside the one it was showing", async () => {
    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    await dropOver("ROLE002", "ROLE001");

    await waitFor(() => {
      expect(reorder).toHaveBeenCalledTimes(1);
    });
    expect(submittedOrder("ids")).toEqual(["ROLE002", "ROLE001", "ROLE003"]);
    // The order the rows were rendered from. The API refuses the write when
    // this no longer matches what the tenant's roles are in.
    expect(submittedOrder("expected_ids")).toEqual([
      "ROLE001",
      "ROLE002",
      "ROLE003",
    ]);
  });

  // A drop that put the row back where it came from changes nothing, so there
  // is no order to post and no conflict to risk.
  it("writes nothing when the row is dropped where it started", async () => {
    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    await dropOver("ROLE002", "ROLE002");

    expect(reorder).not.toHaveBeenCalled();
  });

  it("moves the row as soon as the drop lands", async () => {
    reorder.mockReturnValue(answer.current.promise);

    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    await dropOver("ROLE002", "ROLE001");

    await waitFor(() => {
      expect(namesOnScreen()).toEqual(["Artist", "Original Author", "Writer"]);
    });
    expect(
      screen.getAllByText(/^Priority /u).map((hint) => hint.textContent)
    ).toEqual(["Priority 1", "Priority 2", "Priority 3"]);
  });

  it("reports a reorder the server refused", async () => {
    reorder.mockResolvedValue({
      message: "The role priority changed somewhere else.",
      ok: false,
    });

    await renderList(
      <CreatorRoleList
        canEdit
        creatorRoles={creatorRoles}
        tenantId="TENANT001"
      />
    );

    await dropOver("ROLE002", "ROLE001");

    expect(
      await screen.findByText("The role priority changed somewhere else.")
    ).toBeDefined();
  });

  it("shows a tenant auditor the roles in priority order and nothing that writes them", async () => {
    await act(() => {
      render(
        <CreatorRoleList
          canEdit={false}
          creatorRoles={creatorRoles}
          tenantId="TENANT001"
        />,
        { wrapper: EnglishConsole }
      );
    });

    expect(
      screen.getAllByRole("listitem").map((row) => row.textContent)
    ).toEqual([
      "Priority 1Original Author",
      "Priority 2Artist",
      "Priority 3Writer",
    ]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
