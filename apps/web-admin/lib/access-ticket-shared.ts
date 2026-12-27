/** A series or an episode the ticket form offers. */
export interface TicketTargetOption {
  id: string;
  publicId: string;
  title: string;
}

export type ListTicketEpisodeOptionsResult =
  | { episodes: TicketTargetOption[]; ok: true }
  | { episodes: TicketTargetOption[]; message: string; ok: false };

/**
 * The three states a ticket can be in, as
 * `proto/publira/admin/v1/access_ticket.proto` names them.
 */
export const ACCESS_TICKET_STATUSES = ["active", "expired", "revoked"] as const;

export type AccessTicketStatus = (typeof ACCESS_TICKET_STATUSES)[number];

export interface AccessTicketItem {
  createdAt: string;
  episodePublicId: string;
  episodeTitle: string;
  expiresAt: string;
  /** The internal ID RevokeAccessTicket addresses the ticket by. */
  id: string;
  note: string;
  publicId: string;
  revokedAt: string;
  seriesPublicId: string;
  seriesTitle: string;
  status: AccessTicketStatus;
  userEmail: string;
  userName: string;
  userPublicId: string;
}
