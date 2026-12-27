"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Dialog from "@publira/ui-components/dialog";
import type { ReactNode } from "react";
import { useState } from "react";

import type { CommentModerationState } from "#lib/comment-shared";

/**
 * The reason dialog's root, open until the Action answers in a way that ends
 * it: the comment was moderated, or another moderator moved it first and the
 * route re-renders the row anyway. Any other refusal leaves the dialog open on
 * the reason that was written, to be corrected and sent again.
 */
export const CommentReasonDialogRoot = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);

  ActionForm.useSettled<CommentModerationState>((state) => {
    if (state?.ok === true || state?.moved === true) {
      setOpen(false);
    }
  });

  return (
    <Dialog.Root onOpenChange={setOpen} open={open}>
      {children}
    </Dialog.Root>
  );
};
