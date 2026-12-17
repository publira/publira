"use client";

import { Select } from "@publira/ui-components/select";
import { useState } from "react";

/** An operator the actor filter offers. */
export interface AuditActorOption {
  /** The primary key the list is narrowed by. */
  id: string;
  label: string;
  publicId: string;
}

/**
 * The operator the audit log is narrowed to, submitted as `actor_user_id` by
 * primary key and as `actor_user_public_id` by public ID beside it, for the
 * previous release's server, which reads the filter by the public ID alone.
 */
export const ActorFilterSelect = ({
  allActorsLabel,
  defaultActorId,
  operators,
}: {
  /** The choice that drops the actor filter alone. */
  allActorsLabel: string;
  defaultActorId: string;
  operators: readonly AuditActorOption[];
}) => {
  const [actorId, setActorId] = useState(defaultActorId);
  const publicId = operators.find(({ id }) => id === actorId)?.publicId ?? "";

  return (
    <>
      <Select
        className="w-56"
        defaultValue={defaultActorId}
        items={[
          { label: allActorsLabel, value: "" },
          ...operators.map((operator) => ({
            label: operator.label,
            value: operator.id,
          })),
        ]}
        name="actor_user_id"
        onValueChange={setActorId}
      />
      {publicId ? (
        <input name="actor_user_public_id" type="hidden" value={publicId} />
      ) : null}
    </>
  );
};
