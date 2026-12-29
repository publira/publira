import type * as ActionForm from "@publira/ui-components/action-form";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, onTestFinished } from "vitest";

import { AdminPageTestProvider } from "./admin-page-test-provider";

/** The Action a control sends once it is confirmed, for a test to stand in for. */
export type ConfirmedAction = (
  previousState: ActionForm.State,
  formData: FormData
) => Promise<ActionForm.State>;

/** The part of a mocked Action the assertion drives, whatever state it answers. */
interface MockedAction {
  mock: { calls: [previousState: unknown, formData: FormData][] };
  mockReturnValue: (answer: Promise<{ message: string; ok: false }>) => void;
}

interface ConfirmedControl {
  action: MockedAction;
  /** The name of the button in the dialog that confirms. */
  confirm: string;
  /** Everything the control sends, and nothing it does not. */
  sends: Record<string, string>;
  title: string;
  /** The name of the button that opens the dialog. */
  trigger: string;
  ui: ReactNode;
}

const openConfirmation = async (trigger: HTMLElement, title: string) => {
  fireEvent.click(trigger);

  return within(await screen.findByRole("alertdialog", { name: title }));
};

/**
 * Renders a control that asks before it submits and follows it to the end: opening
 * and canceling the dialog sends nothing, confirming sends the control's own
 * fields to its Action once, and a refusal is shown beside the button.
 */
export const expectConfirmedSubmission = async ({
  action,
  confirm,
  sends,
  title,
  trigger: name,
  ui,
}: ConfirmedControl) => {
  const { promise, resolve } = Promise.withResolvers<{
    message: string;
    ok: false;
  }>();

  action.mockReturnValue(promise);
  // A submission left in flight would hold back the next test's transitions.
  onTestFinished(() => {
    resolve({ message: "", ok: false });
  });

  render(ui, { wrapper: AdminPageTestProvider });
  const trigger = await screen.findByRole("button", { name });

  const canceled = await openConfirmation(trigger, title);
  fireEvent.click(canceled.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  expect(action).not.toHaveBeenCalled();

  const dialog = await openConfirmation(trigger, title);
  expect(action).not.toHaveBeenCalled();
  const confirming = dialog.getByRole("button", { name: confirm });
  fireEvent.click(confirming);

  await waitFor(() => {
    expect(trigger.matches(":disabled")).toBe(true);
  });
  fireEvent.click(trigger);
  fireEvent.click(confirming);
  expect(action).toHaveBeenCalledOnce();
  expect(Object.fromEntries(action.mock.calls[0]?.[1] ?? [])).toEqual(sends);

  await act(() => {
    resolve({ message: "The server refused it.", ok: false });
  });
  expect(trigger.closest("form")?.textContent).toContain(
    "The server refused it."
  );
  expect(trigger.matches(":disabled")).toBe(false);
};
