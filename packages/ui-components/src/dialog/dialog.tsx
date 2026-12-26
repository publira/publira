import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { cn } from "@publira/utils";
import type { ComponentPropsWithoutRef, JSX } from "react";

import { FLOATING_FADE, FLOATING_TRANSITION } from "../motion";

type DivProps = ComponentPropsWithoutRef<"div">;

/**
 * The dialog itself. Most dialogs hold a form, and closing one discards what
 * was typed into it, so a press on the backdrop does not close the dialog:
 * `disablePointerDismissal` defaults to `true` rather than Base UI's `false`.
 * Escape and {@link DialogClose} close it.
 */
export const Dialog = <Payload,>({
  disablePointerDismissal = true,
  ...props
}: BaseDialog.Root.Props<Payload>): JSX.Element => (
  <BaseDialog.Root
    {...props}
    disablePointerDismissal={disablePointerDismissal}
  />
);

export const DialogTrigger: typeof BaseDialog.Trigger = BaseDialog.Trigger;
export const DialogPortal: typeof BaseDialog.Portal = BaseDialog.Portal;
export const DialogClose: typeof BaseDialog.Close = BaseDialog.Close;
export const DialogTitle: typeof BaseDialog.Title = BaseDialog.Title;

export const DialogDescription: typeof BaseDialog.Description =
  BaseDialog.Description;

export const DialogViewport: typeof BaseDialog.Viewport = BaseDialog.Viewport;

export const DialogBackdrop = ({
  className,
  ...props
}: BaseDialog.Backdrop.Props): JSX.Element => (
  // A layout wraps its screens in the drawer its navigation opens in on a
  // phone, so at any width Base UI takes a dialog opened from one for a nested
  // dialog and skips its backdrop unless told to render it.
  <BaseDialog.Backdrop
    forceRender
    {...props}
    className={cn(
      "fixed inset-0 z-40 bg-foreground/20 backdrop-blur-xs",
      FLOATING_FADE,
      className
    )}
  />
);

export const DialogPopup = ({
  className,
  ...props
}: BaseDialog.Popup.Props): JSX.Element => (
  <BaseDialog.Popup
    {...props}
    className={cn(
      "fixed top-1/2 left-1/2 z-50 w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded-surface border border-border bg-card p-5 text-card-foreground shadow-floating",
      FLOATING_TRANSITION,
      className
    )}
  />
);

export const DialogHeader = ({
  className,
  ...props
}: DivProps): JSX.Element => (
  <div {...props} className={cn("grid gap-1.5", className)} />
);

export const DialogFooter = ({
  className,
  ...props
}: DivProps): JSX.Element => (
  <div
    {...props}
    className={cn(
      "mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
      className
    )}
  />
);
