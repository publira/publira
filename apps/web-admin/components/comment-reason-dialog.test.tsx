// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import * as Toast from "@publira/ui-components/toast";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { COMMENT_REASON_MAX_LENGTH } from "#lib/comment-shared";
import type { CommentModerationState } from "#lib/comment-shared";

import { CommentReasonDialog } from "./comment-reason-dialog";

type ModerationAction = (
  previousState: CommentModerationState | null,
  formData: FormData
) => Promise<CommentModerationState>;

const hide = vi.fn<ModerationAction>();
const purge = vi.fn<ModerationAction>();

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("#lib/comment-actions", () => ({
  hideCommentAction: (
    previousState: CommentModerationState | null,
    formData: FormData
  ) => hide(previousState, formData),
  purgeCommentAction: (
    previousState: CommentModerationState | null,
    formData: FormData
  ) => purge(previousState, formData),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

// The field resolves its placeholder on the server; here it only has to join
// the form and hold the constraints the real one does, which
// `comment-reason-input.test.tsx` checks on the real one.
vi.mock("./comment-reason-input", async () => {
  const { Textarea } = await import("@publira/ui-components/textarea");

  return {
    CommentReasonInput: ({
      formId,
      required,
    }: {
      formId: string;
      required?: boolean;
    }) => (
      <Textarea
        form={formId}
        maxLength={COMMENT_REASON_MAX_LENGTH}
        name="reason"
        required={required}
      />
    ),
  };
});

/**
 * Two rows, since every row submits to the same Action and the answer belongs
 * under the one that was pressed. The comments screen can show the same
 * comment twice, in the report queue and in the list.
 */
const renderRows = (secondCommentId = "COMMENT002") =>
  render(
    <Toast.Provider>
      <ul>
        <li data-testid="first">
          <CommentReasonDialog
            action="hide"
            commentId="COMMENT001"
            tenantId="TENANT001"
          />
        </li>
        <li data-testid="second">
          <CommentReasonDialog
            action="hide"
            commentId={secondCommentId}
            tenantId="TENANT001"
          />
        </li>
      </ul>
      <Toast.Viewport />
      <Toast.Stack aria-label="Action results">
        <Toast.Close aria-label="Close" />
      </Toast.Stack>
    </Toast.Provider>
  );

/** Opens the dialog of the row `rowId` names, writes `reason`, and confirms it. */
const removeWithReason = async (rowId: string, reason: string) => {
  fireEvent.click(
    within(screen.getByTestId(rowId)).getByRole("button", { name: "Remove" })
  );
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(
    await dialog.findByRole("textbox", { name: "Reason (optional)" }),
    { target: { value: reason } }
  );
  fireEvent.click(dialog.getByRole("button", { name: "Remove" }));

  await waitFor(() => {
    expect(hide).toHaveBeenCalledTimes(1);
  });
};

afterEach(() => {
  cleanup();
  hide.mockReset();
  purge.mockReset();
});

describe("CommentReasonDialog", () => {
  // The reason field sits in the dialog's portal, outside the form's DOM, and
  // joins it through `form=`.
  it("posts the reason written in the dialog with the row's comment", async () => {
    hide.mockResolvedValue({ message: "The comment was removed.", ok: true });
    renderRows();

    await removeWithReason("first", "Personal information in the text");

    const [[, formData]] = hide.mock.calls;
    expect(formData.get("comment_id")).toBe("COMMENT001");
    expect(formData.get("reason")).toBe("Personal information in the text");
    expect(formData.get("tenant_id")).toBe("TENANT001");
  });

  // The row changes state once the comment is removed, so the success is
  // announced away from it.
  it("announces a removal in a toast", async () => {
    hide.mockResolvedValue({ message: "The comment was removed.", ok: true });
    renderRows();

    await removeWithReason("first", "Spam");

    expect(await screen.findByText("The comment was removed.")).toBeDefined();
    expect(
      within(screen.getByTestId("first")).queryByText(
        "The comment was removed."
      )
    ).toBeNull();
  });

  // The row's message sits behind the dialog's backdrop while the dialog
  // stays open, so the dialog says it too.
  it("shows a refusal in the dialog and under the row that was pressed only", async () => {
    hide.mockResolvedValue({
      message: "This comment can no longer be removed.",
      ok: false,
    });
    renderRows();

    await removeWithReason("first", "Spam");

    expect(
      await within(screen.getByTestId("first")).findByText(
        "This comment can no longer be removed."
      )
    ).toBeDefined();
    expect(
      within(screen.getByRole("dialog")).getByText(
        "This comment can no longer be removed."
      )
    ).toBeDefined();
    expect(
      within(screen.getByTestId("second")).queryByText(
        "This comment can no longer be removed."
      )
    ).toBeNull();
    expect(
      screen.getAllByText("This comment can no longer be removed.")
    ).toHaveLength(2);
  });

  it("closes the dialog once the comment is removed", async () => {
    hide.mockResolvedValue({ message: "The comment was removed.", ok: true });
    renderRows();

    await removeWithReason("first", "Spam");

    // The toast is a dialog too, so the reason dialog is told by its title.
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Remove this comment?" })
      ).toBeNull();
    });
  });

  // Writing the reason again would only meet the same refusal: the row is
  // re-rendered in the state the other moderator left it in.
  it("closes the dialog when another moderator moved the comment first", async () => {
    hide.mockResolvedValue({
      message: "Another moderator already handled this comment.",
      moved: true,
      ok: false,
    });
    renderRows();

    await removeWithReason("first", "Spam");

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Remove this comment?" })
      ).toBeNull();
    });
  });

  it("keeps the dialog open on the reason the Action refused", async () => {
    const reason = "x".repeat(COMMENT_REASON_MAX_LENGTH + 1);

    hide.mockResolvedValue({
      message: "Keep the reason to 1,000 characters or fewer.",
      ok: false,
    });
    renderRows();

    await removeWithReason("first", reason);

    const dialog = within(screen.getByRole("dialog"));
    expect(
      await dialog.findByText("Keep the reason to 1,000 characters or fewer.")
    ).toBeDefined();
    expect(
      dialog.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Reason (optional)",
      }).value
    ).toBe(reason);
  });

  it("refuses an empty purge reason without submitting or closing the dialog", async () => {
    render(
      <Toast.Provider>
        <CommentReasonDialog
          action="purge"
          commentId="COMMENT001"
          tenantId="TENANT001"
        />
      </Toast.Provider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Purge" }));
    const dialog = within(await screen.findByRole("dialog"));
    const field = await dialog.findByRole<HTMLTextAreaElement>("textbox");
    fireEvent.click(dialog.getByRole("button", { name: "Purge" }));

    expect(field.validity.valueMissing).toBe(true);
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(purge).not.toHaveBeenCalled();
  });

  // The Action re-renders the route on this refusal, and the row comes back
  // without this form, so the message under it would never be read.
  it("announces a refusal in a toast when another moderator moved the comment first", async () => {
    const message =
      "Another moderator already handled this comment. The list now shows its current state.";

    hide.mockResolvedValue({ message, moved: true, ok: false });
    renderRows();

    await removeWithReason("first", "Spam");

    await waitFor(() => {
      expect(
        screen
          .getAllByText(message)
          .filter((element) => !screen.getByTestId("first").contains(element))
      ).toHaveLength(1);
    });
  });

  it("keeps the same comment in the queue and the list apart", async () => {
    hide.mockResolvedValue({
      message: "This comment can no longer be removed.",
      ok: false,
    });
    renderRows("COMMENT001");

    await removeWithReason("second", "Spam");

    const [[, formData]] = hide.mock.calls;
    expect(formData.get("reason")).toBe("Spam");
    expect(
      await within(screen.getByTestId("second")).findByText(
        "This comment can no longer be removed."
      )
    ).toBeDefined();
    expect(
      within(screen.getByTestId("first")).queryByText(
        "This comment can no longer be removed."
      )
    ).toBeNull();
  });
});
