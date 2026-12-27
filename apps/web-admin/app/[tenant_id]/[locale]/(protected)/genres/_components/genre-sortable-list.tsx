"use client";

import { useClientMessages } from "#components/client-message";
import { ReorderList } from "#components/reorder-list";
import type * as Sortable from "#components/sortable-list";

import { reorderGenresAction } from "../_lib/actions";

interface GenreSortableListProps {
  /** One row per genre, composed on the server, in the tenant's order. */
  rows: Sortable.Row[];
  tenantId: string;
}

/** The order of the genre rows, and the write that changes it. */
export const GenreSortableList = ({
  rows,
  tenantId,
}: GenreSortableListProps) => {
  const t = useClientMessages();

  return (
    <ReorderList
      action={reorderGenresAction}
      aria-label={t("admin.genres.list_title")}
      rows={rows}
      tenantId={tenantId}
    />
  );
};
