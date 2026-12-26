import { searchParamDate } from "@publira/utils/search-params";
import type { NextResponse } from "next/server";
import { z } from "zod";

import { exportStats, statsReportHref } from "#lib/engagement";
import type { StatsExportReport, StatsPeriodRequest } from "#lib/engagement";

import { csvDownloadResponse } from "../../_lib/csv-download";

/**
 * The query every analytics download takes. Both dates are required: the
 * screen's link always spells out the period it showed, and a default resolved
 * here could fall on other days than the screen's did.
 */
export const statsCsvQuerySchema = z.object({
  from: searchParamDate(),
  to: searchParamDate(),
});

const statsFileName = (
  tenantPublicId: string,
  report: StatsExportReport,
  period: StatsPeriodRequest
): string => {
  // `--` separates the two ends of an ISO 8601 interval where `/` cannot go.
  const days = `${period.start}--${period.end}`;

  if (report.kind === "drop_off") {
    return `drop-off-${tenantPublicId}-${report.episodePublicId}-${days}.csv`;
  }

  return `${report.kind}-by-${report.group}-${tenantPublicId}-${days}.csv`;
};

/** A report as a CSV attachment, downloaded from the screen that shows it. */
export const statsCsvResponse = (
  tenantId: string,
  report: StatsExportReport,
  period: StatsPeriodRequest
): Promise<NextResponse> =>
  csvDownloadResponse({
    file: exportStats(tenantId, report, period),
    fileName: (tenantPublicId) => statsFileName(tenantPublicId, report, period),
    returnHref: statsReportHref(report, period),
    tenantId,
  });
