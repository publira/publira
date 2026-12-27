import { Textarea } from "@publira/ui-components/textarea";

import { COMMENT_REASON_MAX_LENGTH } from "#lib/comment-shared";
import { getMessages } from "#lib/get-messages";

interface CommentReasonInputProps {
  formId: string;
  required?: boolean;
}

/**
 * The reason field, which joins the form through `form=` from the dialog's
 * portal. A `placeholder` cannot be a node, so this one control resolves the
 * catalog itself and is the only thing the caller's `<Suspense>` covers.
 *
 * `required` and `maxLength` let the browser refuse a reason the Action would
 * before anything is submitted, while the dialog is still open on what was
 * typed.
 */
export const CommentReasonInput = async ({
  formId,
  required,
}: CommentReasonInputProps) => {
  const t = await getMessages();

  return (
    <Textarea
      form={formId}
      maxLength={COMMENT_REASON_MAX_LENGTH}
      name="reason"
      placeholder={t("admin.comments.reason_placeholder")}
      required={required}
    />
  );
};
