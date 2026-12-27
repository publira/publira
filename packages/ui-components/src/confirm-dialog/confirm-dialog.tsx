"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { cn } from "@publira/utils";
import type { JSX } from "react";

import { buttonVariants } from "../button/button";
import type { ButtonProps } from "../button/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "../dialog/dialog";
import { useFieldsetDisabled } from "../fieldset/fieldset";

export {
  DialogFooter as ConfirmDialogFooter,
  DialogHeader as ConfirmDialogHeader,
} from "../dialog/dialog";

/**
 * A confirmation flow: a trigger, and a modal that asks before the destructive
 * thing happens.
 *
 * ```tsx
 * <ConfirmDialog.Root>
 *   <ConfirmDialog.Trigger
 *     render={<Button variant="destructive">Delete</Button>}
 *   />
 *   <ConfirmDialog.Content>
 *     <ConfirmDialog.Header>
 *       <ConfirmDialog.Title>Delete this item?</ConfirmDialog.Title>
 *       <ConfirmDialog.Description>
 *         This cannot be undone.
 *       </ConfirmDialog.Description>
 *     </ConfirmDialog.Header>
 *     <ConfirmDialog.Footer>
 *       <ConfirmDialog.Cancel>Cancel</ConfirmDialog.Cancel>
 *       <ConfirmDialog.Action onClick={remove}>Delete</ConfirmDialog.Action>
 *     </ConfirmDialog.Footer>
 *   </ConfirmDialog.Content>
 * </ConfirmDialog.Root>
 * ```
 */
export const ConfirmDialog: typeof AlertDialog.Root = AlertDialog.Root;

export const ConfirmDialogTrigger: typeof AlertDialog.Trigger =
  AlertDialog.Trigger;

/**
 * The popup, over its backdrop. The props are the popup's.
 *
 * The backdrop shares the layer of a dialog's popup and of a drawer, so a
 * confirmation opened from inside either, whose portal comes later in the
 * document, covers it.
 */
export const ConfirmDialogContent = (
  props: AlertDialog.Popup.Props
): JSX.Element => (
  <DialogPortal>
    <DialogBackdrop className="z-50" />
    <DialogViewport>
      <DialogPopup {...props} />
    </DialogViewport>
  </DialogPortal>
);

export const ConfirmDialogTitle = ({
  className,
  ...props
}: AlertDialog.Title.Props): JSX.Element => (
  <DialogTitle {...props} className={cn("text-lg font-semibold", className)} />
);

export const ConfirmDialogDescription = ({
  className,
  ...props
}: AlertDialog.Description.Props): JSX.Element => (
  <DialogDescription
    {...props}
    className={cn("text-sm text-muted-foreground", className)}
  />
);

/** Dismisses the dialog and does nothing else. */
export const ConfirmDialogCancel = ({
  className,
  ...props
}: AlertDialog.Close.Props): JSX.Element => (
  <AlertDialog.Close
    {...props}
    className={cn(buttonVariants({ variant: "outline" }), className)}
  />
);

/**
 * Dismisses the dialog and runs the thing it asked about: `onClick`, or the
 * submission of the form whose id `form` names. The popup is portaled out of
 * any surrounding form, so `form` is how it reaches one, and an enclosing
 * `Fieldset` reaches it only through context.
 */
export const ConfirmDialogAction = ({
  className,
  disabled,
  form,
  variant = "destructiveFilled",
  ...props
}: AlertDialog.Close.Props & {
  variant?: NonNullable<ButtonProps["variant"]>;
}): JSX.Element => {
  const fieldsetDisabled = useFieldsetDisabled();

  return (
    <AlertDialog.Close
      type={form ? "submit" : "button"}
      {...props}
      className={cn(buttonVariants({ variant }), className)}
      disabled={disabled || fieldsetDisabled}
      form={form}
    />
  );
};
