"use client";

import { useCallback } from "react";

import { useClientMessages } from "#components/client-message";
import { ReorderList } from "#components/reorder-list";
import type * as Sortable from "#components/sortable-list";

import { reorderVolumesAction } from "../_lib/actions";

interface VolumeSortableListProps {
  /** One row per volume, composed on the server, in the series' order. */
  rows: Sortable.Row[];
  seriesId: string;
  tenantId: string;
}

/** The order of the volume rows, and the write that changes it. */
export const VolumeSortableList = ({
  rows,
  seriesId,
  tenantId,
}: VolumeSortableListProps) => {
  const t = useClientMessages();

  const reorderAction = useCallback(
    (formData: FormData) => {
      formData.set("series_id", seriesId);

      return reorderVolumesAction(formData);
    },
    [seriesId]
  );

  return (
    <ReorderList
      action={reorderAction}
      aria-label={t("admin.series.volumes.list_title")}
      rows={rows}
      tenantId={tenantId}
    />
  );
};
