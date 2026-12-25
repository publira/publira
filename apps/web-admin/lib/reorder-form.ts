import { toFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import {
  jsonRecordIdArrayFormSchema,
  requiredTrimmedString,
} from "./form-schemas";

export interface ReorderFormOptions {
  /** The field holding the order the list was showing. */
  expectedIdsField: string;
  /** The field holding the order the list was dropped into. */
  idsField: string;
  /** Words an order that cannot be read, or that lost or gained a row. */
  failedMessage: string;
  tenantMissingMessage: string;
}

export interface ReorderInput {
  expectedIds: string[];
  ids: string[];
  tenantId: string;
}

export type ReorderFormResult =
  | { ok: true; value: ReorderInput }
  | { ok: false; message: string };

/**
 * What a sortable list of a tenant's records posts when a row is dropped: the
 * new order beside the one it replaces, each a JSON array of record IDs.
 */
export const parseReorderForm = (
  formData: FormData,
  options: ReorderFormOptions
): ReorderFormResult => {
  const parsed = z
    .object({
      expectedIds: jsonRecordIdArrayFormSchema,
      ids: jsonRecordIdArrayFormSchema,
      tenantId: requiredTrimmedString(options.tenantMissingMessage),
    })
    .safeParse(
      toFormDataInput(formData, {
        expectedIds: { kind: "value", name: options.expectedIdsField },
        ids: { kind: "value", name: options.idsField },
        tenantId: { kind: "value", name: "tenant_id" },
      })
    );

  if (!parsed.success) {
    // A malformed ID carries zod's own English message, so only the tenant's
    // message is passed on.
    return {
      message: toFieldErrors(parsed.error).tenantId ?? options.failedMessage,
      ok: false,
    };
  }

  const { expectedIds, ids } = parsed.data;

  if (ids.length === 0 || ids.length !== expectedIds.length) {
    return { message: options.failedMessage, ok: false };
  }

  return { ok: true, value: parsed.data };
};
