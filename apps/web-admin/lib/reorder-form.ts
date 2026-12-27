import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { jsonRecordIdArrayFormSchema } from "./form-schemas";

export interface ReorderInput {
  expectedIds: string[];
  ids: string[];
}

export type ReorderFormResult =
  | { ok: true; value: ReorderInput }
  | { ok: false; message: string };

/** What an Action answers a `ReorderList` it wrote the order of. */
export type ReorderResult = { ok: true } | { ok: false; message: string };

/**
 * What `ReorderList` posts when a row is dropped: the new order beside the one
 * it replaces, each a JSON array of record IDs. `failedMessage` words an order
 * that cannot be read, or that lost or gained a row.
 */
export const parseReorderForm = (
  formData: FormData,
  failedMessage: string
): ReorderFormResult => {
  const parsed = z
    .object({
      expectedIds: jsonRecordIdArrayFormSchema,
      ids: jsonRecordIdArrayFormSchema,
    })
    .safeParse(
      toFormDataInput(formData, {
        expectedIds: { kind: "value", name: "expected_ids" },
        ids: "value",
      })
    );

  if (!parsed.success) {
    // A malformed ID carries zod's own English message, so it is not passed on.
    return { message: failedMessage, ok: false };
  }

  const { expectedIds, ids } = parsed.data;

  if (ids.length === 0 || ids.length !== expectedIds.length) {
    return { message: failedMessage, ok: false };
  }

  return { ok: true, value: parsed.data };
};
