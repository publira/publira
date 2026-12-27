"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessageRegion } from "@publira/ui-components/form-message";

import type { CommentModerationState } from "#lib/comment-shared";

/**
 * The refusal that kept the reason dialog open, shown in the dialog: the
 * form's own message sits under the row, behind the dialog's backdrop.
 */
export const CommentReasonRefusal = () => {
  const state = ActionForm.useState<CommentModerationState>();

  return (
    <FormMessageRegion className="mt-4" variant="destructive">
      {state && !state.ok && state.moved !== true ? state.message : null}
    </FormMessageRegion>
  );
};
