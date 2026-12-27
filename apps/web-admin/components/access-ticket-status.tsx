import type { BadgeTone } from "@publira/ui-components/badge";

import { Message } from "#components/message";

/** The ticket's status. */
export const TicketStatusLabel = ({ status }: { status: string }) => {
  switch (status) {
    case "active": {
      return <Message message="admin.access_tickets.status_active" />;
    }

    case "expired": {
      return <Message message="admin.access_tickets.status_expired" />;
    }

    case "revoked": {
      return <Message message="admin.access_tickets.status_revoked" />;
    }

    default: {
      return status;
    }
  }
};

export const ticketStatusTone = (status: string): BadgeTone => {
  switch (status) {
    case "active": {
      return "success";
    }

    case "expired": {
      return "warning";
    }

    case "revoked": {
      return "muted";
    }

    default: {
      return "info";
    }
  }
};
