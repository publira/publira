"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Toast from "@publira/ui-components/toast";

import type { CommentModerationState } from "#lib/comment-shared";

/**
 * Raises a refusal as a toast when another moderator moved the comment or
 * decided the report first. The Action re-renders the route on that refusal,
 * and the row comes back without the form the message would sit under, so a
 * message left there would vanish before anyone read it.
 */
export const CommentMovedToast = () => {
  const { add } = Toast.useManager();
  ActionForm.useSettled<CommentModerationState>((state) => {
    if (state && !state.ok && state.moved === true) {
      add({ title: state.message, type: "destructive" });
    }
  });

  return null;
};
