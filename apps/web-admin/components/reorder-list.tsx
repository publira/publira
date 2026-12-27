"use client";

import type { DragEndEvent } from "@dnd-kit/react";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import { useCallback, useOptimistic, useState, useTransition } from "react";

import * as Sortable from "#components/sortable-list";
import type { ReorderResult } from "#lib/reorder-form";

interface ReorderListProps {
  /** Writes the order; it reads the form with `parseReorderForm`. */
  action: (formData: FormData) => Promise<ReorderResult>;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** One row per record, composed on the server, in the order it is stored. */
  rows: Sortable.Row[];
  tenantId: string;
}

const identity = (id: string): string => id;

/**
 * A list of records whose order is written as soon as a row is dropped.
 *
 * A move posts the whole order beside the one the list was showing, so a list
 * someone else has changed in the meantime is refused instead of merged. Every
 * record therefore has to be on screen: a screen that pages its rows cannot
 * use this list.
 */
export const ReorderList = ({
  action,
  rows,
  tenantId,
  ...props
}: ReorderListProps) => {
  const ids = rows.map((row) => row.id);
  const [isPending, startTransition] = useTransition();

  const [optimisticIds, setOptimisticIds] = useOptimistic(
    ids,
    (_currentIds, nextIds: string[]) => nextIds
  );

  const [errorMessage, setErrorMessage] = useState("");

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const nextIds = Sortable.withItemMoved(optimisticIds, identity, event);

      if (nextIds === optimisticIds) {
        return;
      }

      startTransition(async () => {
        setOptimisticIds(nextIds);

        const formData = new FormData();
        formData.set("tenant_id", tenantId);
        formData.set("ids", JSON.stringify(nextIds));
        formData.set("expected_ids", JSON.stringify(optimisticIds));

        const result = await action(formData);
        setErrorMessage(result.ok ? "" : result.message);
      });
    },
    [action, optimisticIds, setOptimisticIds, tenantId]
  );

  return (
    <div className="grid gap-3">
      <FormMessageRegion variant="destructive">
        {errorMessage}
      </FormMessageRegion>
      <Sortable.Root
        {...props}
        className="grid gap-3"
        onDragEnd={handleDragEnd}
      >
        <Sortable.Rows disabled={isPending} order={optimisticIds} rows={rows} />
      </Sortable.Root>
    </div>
  );
};
