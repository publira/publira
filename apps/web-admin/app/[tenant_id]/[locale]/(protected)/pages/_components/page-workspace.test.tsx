// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  act,
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { PageVersionItem } from "#lib/page";

import type {
  PageFormState,
  PageListItem,
  PageVersionListItem,
  ReadPageVersionAction,
  ReadPageVersionState,
} from "../page-types";
import { PageWorkspace } from "./page-workspace";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const noopFormAction = () => Promise.resolve(null);
const noopSaveAction = () => Promise.resolve(null);

const page: PageListItem = {
  createdAt: "2030-01-01T00:00:00Z",
  displayInFooter: false,
  id: "PAGE001",
  locale: "en",
  publishedVersionId: "VERSION001",
  slug: "/privacy",
  title: "Privacy policy",
  updatedAt: "2030-01-01T00:00:00Z",
};

const version: PageVersionItem = {
  agreementRequiredAt: "",
  authorUserId: "USER001",
  contentMarkdown: "# Privacy policy\n\nSaved body.",
  createdAt: "2030-01-01T00:00:00Z",
  id: "VERSION001",
  pageId: page.id,
  publishAt: "",
  publishedAt: "2030-01-01T00:00:00Z",
  status: "published",
  versionNumber: 1,
};

const draft: PageVersionItem = {
  ...version,
  contentMarkdown: "# Privacy policy\n\nRevised body.",
  id: "VERSION002",
  publishedAt: "",
  status: "draft",
  versionNumber: 2,
};

/** Answers with the body of `version` or `draft`, as the API stores them. */
const readStoredVersion: ReadPageVersionAction = ({ versionId }) => {
  const stored = [version, draft].find((entry) => entry.id === versionId);

  return Promise.resolve(
    stored
      ? { contentMarkdown: stored.contentMarkdown, ok: true }
      : { message: "The page or version could not be found.", ok: false }
  );
};

const workspace = (
  saveAction: () => Promise<PageFormState>,
  initialPage: PageListItem,
  {
    asksReadersToAgree = false,
    latestVersion = version,
    nextHref,
    previousHref,
    publishAction = noopFormAction,
    readVersionAction = readStoredVersion,
    rollbackAction = noopFormAction,
    unpublishAction = noopFormAction,
    versions = [version],
  }: {
    asksReadersToAgree?: boolean;
    latestVersion?: PageVersionItem | null;
    nextHref?: string;
    previousHref?: string;
    publishAction?: () => Promise<PageFormState>;
    readVersionAction?: ReadPageVersionAction;
    rollbackAction?: () => Promise<PageFormState>;
    unpublishAction?: () => Promise<PageFormState>;
    versions?: PageVersionListItem[];
  } = {}
) => (
  <AdminLocaleTestProvider locale="en">
    <PageWorkspace
      asksReadersToAgree={asksReadersToAgree}
      initialPage={initialPage}
      latestVersion={latestVersion}
      locale="en"
      nextHref={nextHref}
      pageSize={20}
      previousHref={previousHref}
      publishAction={publishAction}
      readVersionAction={readVersionAction}
      rollbackAction={rollbackAction}
      saveAction={saveAction}
      tenantId="TENANT001"
      timeZone="UTC"
      unpublishAction={unpublishAction}
      versions={versions}
      versionsPaginationLabel="Version list pagination"
    />
  </AdminLocaleTestProvider>
);

const renderWorkspace = async (
  saveAction: () => Promise<PageFormState> = noopSaveAction,
  initialPage: PageListItem = page,
  options?: Parameters<typeof workspace>[2]
) => {
  const rendered = await act(() =>
    renderBase(workspace(saveAction, initialPage, options))
  );

  // The editor is built once the screen has mounted.
  await screen.findByRole("textbox", { name: "Content" });

  return rendered;
};

/** The editor behind the body's textbox, to write into it as a writer would. */
const bodyEditor = (): Editor => {
  // SAFETY: Tiptap sets `editor` on the element it mounts the editor in, and
  // the check below refuses a textbox without one.
  const { editor } = screen.getByRole("textbox", {
    name: "Content",
  }) as HTMLElement & { editor?: Editor };

  if (!editor) {
    throw new Error("The body's textbox is not an editor.");
  }

  return editor;
};

const editForm = (): HTMLFormElement => {
  const form = screen.getByRole("textbox", { name: /Title/u }).closest("form");

  if (!form) {
    throw new Error("The title field is not inside a form.");
  }

  return form;
};

afterEach(() => {
  cleanup();
});

const submittedControls = () => [
  screen.getByRole<HTMLInputElement>("textbox", { name: /Title/u }),
  screen.getByRole<HTMLButtonElement>("button", { name: "Load content" }),
];

/** Whether the body's editor takes input; ProseMirror says so on the element. */
const bodyIsEditable = () =>
  screen
    .getByRole("textbox", { name: "Content" })
    .getAttribute("contenteditable") === "true";

/**
 * Chooses a version in `combobox` the way a pointer does: Base UI takes a
 * click without a press only on the highlighted option, which is the chosen
 * one once the select has a value. The popup of a select chosen in before
 * stays in the document, so the option is the last one of its name.
 */
const chooseVersion = async (combobox: HTMLElement, name: RegExp) => {
  await act(async () => {
    fireEvent.click(combobox);
    await Promise.resolve();
  });

  const options = await screen.findAllByRole("option", { name });
  const option = options.at(-1);

  if (!option) {
    throw new Error(`no option named ${name}`);
  }

  await act(async () => {
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await Promise.resolve();
  });
};

describe("PageWorkspace", () => {
  it("keeps every form on the translation it shows", async () => {
    await renderWorkspace();

    const forms = [...document.querySelectorAll("form")];

    // Save, unpublish, and the version row's publish and roll back.
    expect(forms).toHaveLength(4);

    for (const form of forms) {
      expect(new FormData(form).get("translation_locale")).toBe("en");
    }
  });

  it("saves the title and the body through one control", async () => {
    await renderWorkspace();

    const form = editForm();

    expect(
      form.contains(screen.getByRole("textbox", { name: "Content" }))
    ).toBe(true);
    expect(new FormData(form).get("content_markdown")).toBe(
      version.contentMarkdown
    );
    expect(form.querySelectorAll("button[type='submit']")).toHaveLength(1);
    expect(
      await screen.findByRole("button", { name: "Save page" })
    ).toBeDefined();
  });

  it.each([true, false])(
    "shows Show in footer as stored (%s) and saves it with the page",
    async (displayInFooter) => {
      await renderWorkspace(noopSaveAction, { ...page, displayInFooter });

      const form = editForm();
      const checkbox = screen.getByRole("checkbox", { name: "Show in footer" });

      expect(checkbox.getAttribute("aria-checked")).toBe(
        String(displayInFooter)
      );
      expect(new FormData(form).get("initial_display_in_footer")).toBe(
        String(displayInFooter)
      );

      fireEvent.click(checkbox);

      expect(new FormData(form).get("display_in_footer")).toBe(
        String(!displayInFooter)
      );
    }
  );

  // A save re-renders the screen with what the server stored, and the box has
  // to start from that rather than from the value it first mounted with.
  it("follows a stored Show in footer that changed under it", async () => {
    const { rerender } = await renderWorkspace(noopSaveAction, page);

    await act(() => {
      rerender(workspace(noopSaveAction, { ...page, displayInFooter: true }));
    });

    expect(
      screen
        .getByRole("checkbox", { name: "Show in footer" })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(new FormData(editForm()).get("initial_display_in_footer")).toBe(
      "true"
    );
  });

  it("saves the body as it was edited, in Markdown", async () => {
    await renderWorkspace();

    await act(() => {
      bodyEditor().commands.setContent("# Privacy policy\n\nUnsaved body.", {
        contentType: "markdown",
      });
    });

    expect(new FormData(editForm()).get("content_markdown")).toBe(
      "# Privacy policy\n\nUnsaved body."
    );
  });

  // The Action carries the title and the body the form held when it was
  // submitted, so an edit made while it is in flight — typed, or loaded from a
  // version — would sit in the editor unsaved.
  it("closes the title, the body, and loading a version while the save is in flight", async () => {
    const save = Promise.withResolvers<PageFormState>();
    await renderWorkspace(() => save.promise);

    for (const control of submittedControls()) {
      expect(control.matches(":disabled")).toBe(false);
    }

    expect(bodyIsEditable()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save page" }));

    await waitFor(() => {
      for (const control of submittedControls()) {
        expect(control.matches(":disabled")).toBe(true);
      }

      expect(bodyIsEditable()).toBe(false);
    });

    // A submission left in flight would hold back the next test's transitions.
    await act(async () => {
      save.resolve(null);
      await save.promise;
    });
  });
  it("puts a version's body back in the editor", async () => {
    await renderWorkspace();

    await act(() => {
      bodyEditor().commands.setContent("Unsaved body.", {
        contentType: "markdown",
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Load content" }));

    // The editor starts over from the version, so it is a new one.
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Content" }).textContent).toBe(
        "Privacy policySaved body."
      );
    });
    expect(new FormData(editForm()).get("content_markdown")).toBe(
      version.contentMarkdown
    );
  });

  it("opens loading a version again once a refused save returns", async () => {
    const save = Promise.withResolvers<PageFormState>();
    await renderWorkspace(() => save.promise);

    fireEvent.click(screen.getByRole("button", { name: "Save page" }));

    const load = screen.getByRole<HTMLButtonElement>("button", {
      name: "Load content",
    });

    await waitFor(() => {
      expect(load.disabled).toBe(true);
    });

    await act(async () => {
      save.resolve({ message: "Could not save.", ok: false });
      await save.promise;
    });

    expect(await screen.findByText("Could not save.")).toBeDefined();
    expect(load.disabled).toBe(false);
  });

  it("publishes at once on a page readers do not agree to", async () => {
    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
    });

    const [publish] = screen.getAllByRole("button", { name: "Publish" });

    expect(publish).toHaveProperty("type", "submit");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks whether readers agree again before publishing the terms", async () => {
    await renderWorkspace(noopSaveAction, page, {
      asksReadersToAgree: true,
      latestVersion: draft,
      versions: [draft, version],
    });

    const [publish] = screen.getAllByRole("button", { name: "Publish" });
    expect(publish).toHaveProperty("type", "button");
    await act(() => {
      fireEvent.click(publish);
    });

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Publish v2");

    const ask = screen.getByRole<HTMLButtonElement>("button", {
      name: "Publish and ask readers to agree",
    });

    const correction = screen.getByRole<HTMLButtonElement>("button", {
      name: "Publish without asking",
    });

    for (const [button, value] of [
      [ask, "true"],
      [correction, "false"],
    ] as const) {
      expect(button.type).toBe("submit");
      expect(button.getAttribute("form")).toBe(
        "publish-page-version-VERSION002"
      );
      expect(button.name).toBe("require_agreement");
      expect(button.value).toBe(value);
    }
  });

  it("shows why publishing a version was refused beside its button", async () => {
    const publishAction = vi.fn(() =>
      Promise.resolve<PageFormState>({
        message: "The version no longer exists.",
        ok: false,
      })
    );

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      publishAction,
    });

    const [publish] = screen.getAllByRole("button", { name: "Publish" });
    await act(() => {
      fireEvent.click(publish);
    });

    const message = await screen.findByText("The version no longer exists.");
    expect(publishAction).toHaveBeenCalledOnce();
    expect(message.closest("form")?.id).toBe("publish-page-version-VERSION002");
    expect(screen.getByRole("textbox", { name: /Title/u })).toBeTruthy();
  });

  it("shows why publishing the terms was refused once the dialog is answered", async () => {
    const publishAction = vi.fn(() =>
      Promise.resolve<PageFormState>({
        message: "The version no longer exists.",
        ok: false,
      })
    );

    await renderWorkspace(noopSaveAction, page, {
      asksReadersToAgree: true,
      latestVersion: draft,
      versions: [draft, version],
      publishAction,
    });

    const [publish] = screen.getAllByRole("button", { name: "Publish" });
    await act(() => {
      fireEvent.click(publish);
    });
    await screen.findByRole("alertdialog");
    await act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Publish without asking" })
      );
    });

    const message = await screen.findByText("The version no longer exists.");
    expect(publishAction).toHaveBeenCalledOnce();
    expect(message.closest("form")?.id).toBe("publish-page-version-VERSION002");
  });

  it("shows why unpublishing was refused beside its button", async () => {
    const unpublishAction = vi.fn(() =>
      Promise.resolve<PageFormState>({
        message: "The page has been deleted.",
        ok: false,
      })
    );

    await renderWorkspace(noopSaveAction, page, { unpublishAction });

    await act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
    });

    const message = await screen.findByText("The page has been deleted.");
    expect(unpublishAction).toHaveBeenCalledOnce();
    expect(
      message
        .closest("form")
        ?.contains(screen.getByRole("button", { name: "Unpublish" }))
    ).toBe(true);
  });

  it("shows why rolling back was refused on the version's row", async () => {
    const rollbackAction = vi.fn(() =>
      Promise.resolve<PageFormState>({
        message: "The version no longer exists.",
        ok: false,
      })
    );

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      rollbackAction,
    });

    const [rollback] = screen.getAllByRole("button", {
      name: "Roll back to this version",
    });

    await act(() => {
      fireEvent.click(rollback);
    });

    const message = await screen.findByText("The version no longer exists.");
    expect(rollbackAction).toHaveBeenCalledOnce();
    expect(
      new FormData(message.closest("form") ?? undefined).get("version_id")
    ).toBe("VERSION002");
  });

  it("starts the editor from the newest version without reading another body", async () => {
    const readVersionAction = vi.fn(readStoredVersion);

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      readVersionAction,
    });

    const form = editForm();

    expect(new FormData(form).get("content_markdown")).toBe(
      draft.contentMarkdown
    );
    expect(new FormData(form).get("initial_content_markdown")).toBe(
      draft.contentMarkdown
    );
    expect(readVersionAction).not.toHaveBeenCalled();
  });

  // A rollback redirects to this screen, which re-renders it with the version
  // the rollback added. An editor left on the body from before would save that
  // body back on the next save, even one that only renames the page.
  it("starts the editor over from the version a rollback adds", async () => {
    const options = { latestVersion: draft, versions: [draft, version] };
    const { rerender } = await renderWorkspace(noopSaveAction, page, options);

    await act(() => {
      bodyEditor().commands.setContent("Unsaved body.", {
        contentType: "markdown",
      });
    });

    const rolledBack: PageVersionItem = {
      ...version,
      id: "VERSION003",
      publishedAt: "",
      status: "draft",
      versionNumber: 3,
    };

    await act(() => {
      rerender(
        workspace(noopSaveAction, page, {
          ...options,
          latestVersion: rolledBack,
          versions: [rolledBack, ...options.versions],
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Content" }).textContent).toBe(
        "Privacy policySaved body."
      );
    });

    const form = new FormData(editForm());

    expect(form.get("content_markdown")).toBe(version.contentMarkdown);
    expect(form.get("initial_content_markdown")).toBe(version.contentMarkdown);
  });

  it("reads an older version's body when it is loaded, and only once", async () => {
    const readVersionAction = vi.fn(readStoredVersion);

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      readVersionAction,
    });

    const [, loadOlder] = screen.getAllByRole("button", {
      name: "Load content",
    });

    await act(async () => {
      fireEvent.click(loadOlder);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(new FormData(editForm()).get("content_markdown")).toBe(
        version.contentMarkdown
      );
    });
    expect(readVersionAction).toHaveBeenCalledExactlyOnceWith({
      pageId: page.id,
      tenantId: "TENANT001",
      translationLocale: "en",
      versionId: version.id,
    });

    await act(async () => {
      fireEvent.click(loadOlder);
      await Promise.resolve();
    });

    expect(readVersionAction).toHaveBeenCalledOnce();
  });

  it("keeps the editor as it was when a version's body cannot be read", async () => {
    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      readVersionAction: () =>
        Promise.resolve({
          message: "Could not load the content of this version.",
          ok: false,
        }),
      versions: [draft, version],
    });

    const [, loadOlder] = screen.getAllByRole("button", {
      name: "Load content",
    });

    await act(async () => {
      fireEvent.click(loadOlder);
      await Promise.resolve();
    });

    expect(
      await screen.findByText("Could not load the content of this version.")
    ).toBeDefined();
    expect(new FormData(editForm()).get("content_markdown")).toBe(
      draft.contentMarkdown
    );
  });

  it("compares the newest version with an older one once it is chosen", async () => {
    const readVersionAction = vi.fn(readStoredVersion);

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      readVersionAction,
    });

    expect(screen.getByText("Choose a version")).toBeDefined();
    expect(screen.queryByText(/^Added /u)).toBeNull();

    const [, compareTo] = screen.getAllByRole("combobox");

    await act(async () => {
      fireEvent.click(compareTo);
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("option", { name: /^v1 /u }));
    });

    expect(await screen.findByText("Added 1")).toBeDefined();
    expect(screen.getByText("Removed 1")).toBeDefined();
    expect(readVersionAction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ versionId: version.id })
    );
  });

  it("shows a side of the comparison that failed to read once the other side is chosen", async () => {
    const older = { ...version, id: "VERSION000", versionNumber: 0 };
    const fromRead = Promise.withResolvers<ReadPageVersionState>();

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version, older],
      // v1's read, under Compare from, stays in flight until v0 is chosen.
      readVersionAction: (input) =>
        input.versionId === version.id
          ? fromRead.promise
          : readStoredVersion(input),
    });

    const [compareFrom, compareTo] = screen.getAllByRole("combobox");

    await chooseVersion(compareFrom, /^v1 /u);
    await chooseVersion(compareTo, /^v0 /u);
    await act(async () => {
      fromRead.resolve({ message: "Could not read v1.", ok: false });
      await fromRead.promise;
    });

    expect(screen.getByText("Could not read v1.")).toBeDefined();
  });

  it("does not show the failure of a read the operator has since replaced", async () => {
    const olderRead = Promise.withResolvers<ReadPageVersionState>();

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      // v1's read stays in flight until v2 has been loaded instead.
      readVersionAction: () => olderRead.promise,
    });

    const [loadNewest, loadOlder] = screen.getAllByRole("button", {
      name: "Load content",
    });

    await act(async () => {
      fireEvent.click(loadOlder);
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(loadNewest);
      await Promise.resolve();
    });
    await act(async () => {
      olderRead.resolve({ message: "Could not read v1.", ok: false });
      await olderRead.promise;
    });

    expect(screen.queryByText("Could not read v1.")).toBeNull();
    expect(new FormData(editForm()).get("content_markdown")).toBe(
      draft.contentMarkdown
    );
  });

  it("clears a failure under Compare from once another version is loaded", async () => {
    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version],
      readVersionAction: () =>
        Promise.resolve({ message: "Could not read v1.", ok: false }),
    });

    const [compareFrom] = screen.getAllByRole("combobox");

    await chooseVersion(compareFrom, /^v1 /u);

    expect(screen.getByText("Could not read v1.")).toBeDefined();

    const [loadNewest] = screen.getAllByRole("button", {
      name: "Load content",
    });

    await act(async () => {
      fireEvent.click(loadNewest);
      await Promise.resolve();
    });

    expect(screen.queryByText("Could not read v1.")).toBeNull();
  });

  it("keeps a Compare to chosen while a load of the version it replaced is on its way", async () => {
    const older = { ...version, id: "VERSION000", versionNumber: 0 };
    const loadRead = Promise.withResolvers<ReadPageVersionState>();

    // v1's first read, under Compare to, never answers, so Load content reads
    // it again; that second read stays in flight until v0 is chosen.
    const v1Reads = [
      Promise.withResolvers<ReadPageVersionState>().promise,
      loadRead.promise,
    ];

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      versions: [draft, version, older],
      readVersionAction: ({ versionId }) =>
        versionId === version.id
          ? (v1Reads.shift() ?? loadRead.promise)
          : Promise.resolve({ contentMarkdown: "# v0\n", ok: true }),
    });

    const [, compareTo] = screen.getAllByRole("combobox");

    await chooseVersion(compareTo, /^v1 /u);

    const [, loadV1] = screen.getAllByRole("button", { name: "Load content" });

    await act(async () => {
      fireEvent.click(loadV1);
      await Promise.resolve();
    });
    await chooseVersion(compareTo, /^v0 /u);
    await act(async () => {
      loadRead.resolve({ contentMarkdown: version.contentMarkdown, ok: true });
      await loadRead.promise;
    });

    expect(screen.getAllByRole("combobox")[1]?.textContent).toContain("v0");
  });

  it("keeps the content being saved when a load answers during the save", async () => {
    const save = Promise.withResolvers<PageFormState>();
    const olderRead = Promise.withResolvers<ReadPageVersionState>();

    await renderWorkspace(() => save.promise, page, {
      latestVersion: draft,
      versions: [draft, version],
      readVersionAction: () => olderRead.promise,
    });

    const [, loadOlder] = screen.getAllByRole("button", {
      name: "Load content",
    });

    await act(async () => {
      fireEvent.click(loadOlder);
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "Save page" }));
    await act(async () => {
      olderRead.resolve({ contentMarkdown: "# Older\n", ok: true });
      await olderRead.promise;
    });
    await act(async () => {
      save.resolve(null);
      await save.promise;
    });

    expect(new FormData(editForm()).get("content_markdown")).toBe(
      draft.contentMarkdown
    );
  });

  it("offers the newest version for comparison from an older page of the history", async () => {
    const older = { ...version, id: "VERSION000", versionNumber: 0 };

    await renderWorkspace(noopSaveAction, page, {
      latestVersion: draft,
      previousHref: "?locale=en&token=first#page-versions",
      versions: [older],
    });

    const [compareFrom] = screen.getAllByRole("combobox");

    expect(compareFrom.textContent).toContain("v2");
    // The history rows are the older page's alone.
    expect(
      screen.queryAllByRole("button", { name: "Load content" })
    ).toHaveLength(1);
  });

  it("still names a version chosen on another page of the history", async () => {
    const options = {
      latestVersion: draft,
      nextHref: "?locale=en&token=older#page-versions",
      versions: [draft, version],
    };

    const { rerender } = await renderWorkspace(noopSaveAction, page, options);

    const [, compareTo] = screen.getAllByRole("combobox");

    await act(async () => {
      fireEvent.click(compareTo);
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("option", { name: /^v1 /u }));
    });
    expect(await screen.findByText("Added 1")).toBeDefined();

    // The history moves to a page without v1; the comparison keeps it.
    await act(() => {
      rerender(
        workspace(noopSaveAction, page, {
          ...options,
          nextHref: undefined,
          previousHref: "?locale=en&token=newer#page-versions",
          versions: [{ ...version, id: "VERSION000", versionNumber: 0 }],
        })
      );
    });

    expect(screen.getAllByRole("combobox")[1]?.textContent).toContain("v1");
    expect(screen.getByText("Added 1")).toBeDefined();
  });

  it("links the pages of the history around the one shown", async () => {
    await renderWorkspace(noopSaveAction, page, {
      nextHref: "?locale=en&token=older#page-versions",
    });

    const pager = screen.getByRole("navigation", {
      name: "Version list pagination",
    });

    expect(
      within(pager).getByRole("link", { name: "Next" }).getAttribute("href")
    ).toBe("?locale=en&token=older#page-versions");
    expect(
      within(pager)
        .getByRole<HTMLButtonElement>("button", { name: "Previous" })
        .matches(":disabled")
    ).toBe(true);
  });

  it("marks a version whose publication asked readers to agree", async () => {
    await renderWorkspace(noopSaveAction, page, {
      versions: [{ ...version, agreementRequiredAt: "2030-01-02T00:00:00Z" }],
    });

    expect(screen.getByText("Readers asked to agree")).toBeTruthy();
  });
});
