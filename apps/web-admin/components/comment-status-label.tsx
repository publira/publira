import type { Locale } from "@publira/i18n";
import type { BadgeTone } from "@publira/ui-components/badge";

import { Message } from "#components/message";
import type { CommentStatus } from "#lib/comment-shared";
import { getMessagesFor } from "#lib/messages";

/**
 * The name one stored state goes by, rendered as its own catalog string.
 */
export const CommentStatusMessage = ({ status }: { status: CommentStatus }) => {
  switch (status) {
    case "pending": {
      return <Message message="admin.comments.status_pending" />;
    }

    case "published": {
      return <Message message="admin.comments.status_published" />;
    }

    case "hidden": {
      return <Message message="admin.comments.status_hidden" />;
    }

    default: {
      return <Message message="admin.comments.status_withdrawn" />;
    }
  }
};

/**
 * The same name resolved to a string, for the one place that cannot render a
 * node: the `<option>` labels the status filter hands to its Client Component.
 *
 * Written as a `switch` over literal keys rather than as
 * `admin.comments.status_${status}`: a key assembled by interpolation is never
 * checked against the catalog, so a state renamed in the proto would render an
 * empty cell instead of failing the build.
 */
export const commentStatusLabel = async (
  status: CommentStatus,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (status) {
    case "pending": {
      return t("admin.comments.status_pending");
    }

    case "published": {
      return t("admin.comments.status_published");
    }

    case "hidden": {
      return t("admin.comments.status_hidden");
    }

    default: {
      return t("admin.comments.status_withdrawn");
    }
  }
};

export const commentStatusTone = (status: CommentStatus): BadgeTone => {
  switch (status) {
    case "pending": {
      return "warning";
    }

    case "published": {
      return "success";
    }

    case "hidden": {
      return "destructive";
    }

    default: {
      return "muted";
    }
  }
};
