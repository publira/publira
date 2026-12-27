import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getSeriesFreeAfterSettings } from "#lib/series-free-after";

import { updateSeriesFreeAfterSettingsAction } from "../../_lib/actions";
import { SeriesFreeAfterForm } from "./series-free-after-form";
import * as SeriesFreeRule from "./series-free-rule";

const SeriesFreeAfterData = async ({
  seriesId,
  seriesPublicId,
  tenantId,
}: SeriesFreeRule.Target) => {
  const result = await getSeriesFreeAfterSettings({ seriesId });

  if (!result.ok) {
    return (
      <SeriesFreeRule.LoadError>
        <SectionError.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.series.free_after.load_error" />
          </Suspense>
        </SectionError.Title>
        <SectionError.Description>{result.message}</SectionError.Description>
      </SeriesFreeRule.LoadError>
    );
  }

  const { settings } = result;

  return (
    <SeriesFreeAfterForm
      action={updateSeriesFreeAfterSettingsAction}
      initialSettings={settings}
      key={`${seriesPublicId}:${String(settings.enabled)}:${settings.daysAfterPublication}:${settings.excludedLatestCount}`}
      seriesId={seriesId}
      seriesPublicId={seriesPublicId}
      tenantId={tenantId}
    />
  );
};

export const SeriesFreeAfterSection = ({
  seriesId,
  seriesPublicId,
  tenantId,
}: SeriesFreeRule.Target) => (
  <SeriesFreeRule.Section
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="admin.series.free_after.load_error" />
      </Suspense>
    }
  >
    <SeriesFreeAfterData
      seriesId={seriesId}
      seriesPublicId={seriesPublicId}
      tenantId={tenantId}
    />
  </SeriesFreeRule.Section>
);
