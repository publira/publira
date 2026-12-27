import type { BadgeTone } from "@publira/ui-components/badge";

import { Message } from "#components/message";
import type {
  CommentReportReason,
  CommentReportStatus,
} from "#lib/comment-shared";

/**
 * The name one stored report state goes by, rendered as its own catalog
 * string.
 */
export const CommentReportStatusMessage = ({
  status,
}: {
  status: CommentReportStatus;
}) => {
  switch (status) {
    case "open": {
      return <Message message="admin.comments.reports.status_open" />;
    }

    case "resolved": {
      return <Message message="admin.comments.reports.status_resolved" />;
    }

    default: {
      return <Message message="admin.comments.reports.status_rejected" />;
    }
  }
};

export const commentReportStatusTone = (
  status: CommentReportStatus
): BadgeTone => {
  switch (status) {
    case "open": {
      return "warning";
    }

    case "resolved": {
      return "info";
    }

    default: {
      return "muted";
    }
  }
};

/**
 * What the reporter picked, in the wording the reader was offered it in.
 *
 * A reason this build does not know reads as "Something else", which is the
 * option the four are meant to fall back to.
 */
export const CommentReportReasonMessage = ({
  reason,
}: {
  reason: CommentReportReason;
}) => {
  switch (reason) {
    case "spam": {
      return <Message message="admin.comments.reports.reason_spam" />;
    }

    case "abuse": {
      return <Message message="admin.comments.reports.reason_abuse" />;
    }

    case "spoiler": {
      return <Message message="admin.comments.reports.reason_spoiler" />;
    }

    default: {
      return <Message message="admin.comments.reports.reason_other" />;
    }
  }
};
