import type { BadgeTone } from "@publira/ui-components/badge";

import { Message } from "#components/message";
import type { AccessTicketStatus } from "#lib/access-ticket-shared";

/** The ticket's status. */
export const TicketStatusLabel = ({
  status,
}: {
  status: AccessTicketStatus;
}) => {
  switch (status) {
    case "active": {
      return <Message message="admin.access_tickets.status_active" />;
    }

    case "expired": {
      return <Message message="admin.access_tickets.status_expired" />;
    }

    default: {
      return <Message message="admin.access_tickets.status_revoked" />;
    }
  }
};

export const ticketStatusTone = (status: AccessTicketStatus): BadgeTone => {
  switch (status) {
    case "active": {
      return "success";
    }

    case "expired": {
      return "warning";
    }

    default: {
      return "muted";
    }
  }
};
