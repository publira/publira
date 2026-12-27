"use client";

import { ClientMessage } from "#components/client-message";
import * as Sortable from "#components/sortable-list";

/**
 * The position a row holds, stated rather than left to be counted. It follows
 * a drop before the server has taken the new order.
 */
export const CreatorRolePriority = () => {
  const position = Sortable.useRowIndex() + 1;

  return (
    <ClientMessage
      message="admin.creator_roles.priority_hint"
      values={{ position }}
    />
  );
};
