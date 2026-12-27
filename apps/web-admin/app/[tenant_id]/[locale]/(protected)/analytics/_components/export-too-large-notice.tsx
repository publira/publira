import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { SearchParamValue } from "@publira/utils/search-params";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  EXPORT_TOO_LARGE_PARAM,
  parseExportTooLarge,
} from "#lib/export-too-large";

interface ExportTooLargeNoticeProps {
  /** The screen's query, which a download refused as too large came back with. */
  searchParams: Record<string, SearchParamValue>;
}

/**
 * Says why **Download CSV** brought the operator back to the report instead
 * of saving it, beside the table it would have saved. Narrowing the period
 * submits the period form, whose query leaves the notice behind.
 */
export const ExportTooLargeNotice = ({
  searchParams,
}: ExportTooLargeNoticeProps) => {
  const maxRows = parseExportTooLarge(searchParams[EXPORT_TOO_LARGE_PARAM]);

  if (!maxRows) {
    return null;
  }

  return (
    <FormMessage variant="destructive">
      <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
        <Message
          message="admin.analytics.export.errors.too_large"
          values={{ max_rows: maxRows }}
        />
      </Suspense>
    </FormMessage>
  );
};
