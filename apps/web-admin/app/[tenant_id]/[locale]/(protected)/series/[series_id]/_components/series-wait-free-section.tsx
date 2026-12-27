import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getSeriesWaitFreeSettings } from "#lib/series-wait-free";

import { updateSeriesWaitFreeSettingsAction } from "../../_lib/actions";
import * as SeriesFreeRule from "./series-free-rule";
import { SeriesWaitFreeForm } from "./series-wait-free-form";

const SeriesWaitFreeData = async ({
  seriesId,
  seriesPublicId,
  tenantId,
}: SeriesFreeRule.Target) => {
  const result = await getSeriesWaitFreeSettings({ seriesId });

  if (!result.ok) {
    return (
      <SeriesFreeRule.LoadError>
        <SectionError.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.series.wait_free.load_error" />
          </Suspense>
        </SectionError.Title>
        <SectionError.Description>{result.message}</SectionError.Description>
      </SeriesFreeRule.LoadError>
    );
  }

  const { settings } = result;

  return (
    <SeriesWaitFreeForm
      action={updateSeriesWaitFreeSettingsAction}
      initialSettings={settings}
      key={`${seriesPublicId}:${String(settings.enabled)}:${settings.rechargeHours}:${settings.accessHours}:${settings.excludedLatestCount}`}
      seriesId={seriesId}
      seriesPublicId={seriesPublicId}
      tenantId={tenantId}
    />
  );
};

export const SeriesWaitFreeSection = ({
  seriesId,
  seriesPublicId,
  tenantId,
}: SeriesFreeRule.Target) => (
  <SeriesFreeRule.Section
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="admin.series.wait_free.load_error" />
      </Suspense>
    }
  >
    <SeriesWaitFreeData
      seriesId={seriesId}
      seriesPublicId={seriesPublicId}
      tenantId={tenantId}
    />
  </SeriesFreeRule.Section>
);
