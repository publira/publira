"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import type { ButtonProps } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { cn } from "@publira/utils";
import { createContext, use, useId } from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { SettledToast } from "#components/settled-toast";

/** The id of the form the dialog confirms, which its popup is portaled out of. */
const FormIdContext = createContext<string | null>(null);

const useFormId = (caller: string) => {
  const formId = use(FormIdContext);

  if (formId === null) {
    throw new Error(`${caller} must be rendered inside a ConfirmButton.`);
  }

  return formId;
};

/**
 * A button that asks before it submits a form the caller already has, for one
 * that holds more than what the button sends, such as a settings form whose
 * stored value the button deletes. `ConfirmButton.Root` is the form and the
 * dialog together.
 *
 * The button, and every field and control in the dialog, is closed while the
 * form is submitting. Enter in a field submits without closing the dialog.
 */
const ConfirmButtonDialog = ({
  children,
  form,
}: {
  children: ReactNode;
  /** The id of the form the dialog submits. */
  form: string;
}) => (
  <FormIdContext value={form}>
    <ActionForm.Fieldset className="contents">
      <ConfirmDialog.Root>{children}</ConfirmDialog.Root>
    </ActionForm.Fieldset>
  </FormIdContext>
);

/**
 * A button that asks before it submits its Action, and the form it submits,
 * whose hidden fields the caller writes. A refusal is shown under the button;
 * a success is a toast, since it usually takes the button away with what it
 * acted on, unless the Action redirects.
 *
 * The form wraps the dialog rather than sitting in its popup, so confirming
 * submits a form that is still mounted while the popup is being torn down. A
 * field in the dialog joins it through `form`, given the root's `id`.
 *
 * ```tsx
 * <ConfirmButton.Root action={deleteGenreAction}>
 *   <input name="genre_id" type="hidden" value={id} />
 *   <ConfirmButton.Trigger size="sm">
 *     <ActionForm.Idle>Delete</ActionForm.Idle>
 *     <ActionForm.Pending>Deleting…</ActionForm.Pending>
 *   </ConfirmButton.Trigger>
 *   <ConfirmButton.Content>
 *     <ConfirmButton.Header>
 *       <ConfirmButton.Title>Delete this genre?</ConfirmButton.Title>
 *       <ConfirmButton.Description>…</ConfirmButton.Description>
 *     </ConfirmButton.Header>
 *     <ConfirmButton.Footer>
 *       <ConfirmButton.Action>Delete</ConfirmButton.Action>
 *     </ConfirmButton.Footer>
 *   </ConfirmButton.Content>
 * </ConfirmButton.Root>
 * ```
 */
const ConfirmButton = <State extends ActionForm.Result>({
  action,
  children,
  className,
  id,
}: Pick<ActionForm.RootProps<State>, "action"> & {
  children: ReactNode;
  className?: string;
  /** The form's id, for a field inside the dialog to join it with `form`. */
  id?: string;
}) => {
  const generatedId = useId();
  const formId = id ?? generatedId;

  return (
    <ActionForm.Root
      action={action}
      className={cn("grid gap-1", className)}
      id={formId}
      showSuccess={false}
    >
      <SettledToast />
      <ConfirmButtonDialog form={formId}>{children}</ConfirmButtonDialog>
    </ActionForm.Root>
  );
};

/**
 * The button that opens the dialog. It is `destructive` as the button that
 * confirms is `destructiveFilled`; a confirmation of something else says so on
 * both.
 */
const ConfirmButtonTrigger = ({
  "aria-label": ariaLabel,
  children,
  disabled = false,
  size,
  variant = "destructive",
}: Pick<ButtonProps, "aria-label" | "disabled" | "size" | "variant"> & {
  children: ReactNode;
}) => (
  <ConfirmDialog.Trigger
    disabled={disabled}
    render={
      <Button
        aria-label={ariaLabel}
        size={size}
        type="button"
        variant={variant}
      />
    }
  >
    {children}
  </ConfirmDialog.Trigger>
);

/** The way out of the dialog, beside the confirming button the caller writes. */
const ConfirmButtonFooter = ({ children }: { children: ReactNode }) => (
  <ConfirmDialog.Footer>
    <ConfirmDialog.Cancel>
      <ClientMessage message="admin.common.cancel" />
    </ConfirmDialog.Cancel>
    {children}
  </ConfirmDialog.Footer>
);

/** The confirming button, which submits the form with its `name` and `value`. */
const ConfirmButtonAction = ({
  children,
  disabled = false,
  name,
  value,
  variant,
}: {
  children: ReactNode;
  disabled?: boolean;
  name?: string;
  value?: string;
  variant?: NonNullable<ButtonProps["variant"]>;
}) => {
  const formId = useFormId("ConfirmButtonAction");

  return (
    <ConfirmDialog.Action
      disabled={disabled}
      form={formId}
      name={name}
      value={value}
      variant={variant}
    >
      {children}
    </ConfirmDialog.Action>
  );
};

export {
  Content,
  Description,
  Header,
  Title,
} from "@publira/ui-components/confirm-dialog";

export {
  ConfirmButton as Root,
  ConfirmButtonAction as Action,
  ConfirmButtonDialog as Dialog,
  ConfirmButtonFooter as Footer,
  ConfirmButtonTrigger as Trigger,
};
