"use client";

import { Select } from "@publira/ui-components/select";
import type { SelectProps } from "@publira/ui-components/select";

import { useClientMessages } from "#components/client-message";
import type { SurfaceAvailabilityValue } from "#lib/surface-availability";

/**
 * The surfaces an episode can name, after the empty value that follows its
 * series.
 */
export const EpisodeSurfaceSelect = ({
  seriesValue,
  ...props
}: Omit<SelectProps, "items"> & {
  /**
   * What the series resolves to, named in the option that follows it. Absent
   * when that read failed, and the option then says only that it follows the
   * series.
   */
  seriesValue?: SurfaceAvailabilityValue;
}) => {
  const t = useClientMessages();

  const surfaces = {
    all: t("admin.series.availability.all"),
    app: t("admin.series.availability.app"),
    web: t("admin.series.availability.web"),
  };

  const followSeries = seriesValue
    ? t("admin.series.episodes.surface_select.follow_series_value", {
        availability: surfaces[seriesValue],
      })
    : t("admin.series.episodes.surface_select.follow_series");

  return (
    <Select
      {...props}
      items={[
        { label: followSeries, value: "" },
        { label: surfaces.all, value: "all" },
        { label: surfaces.web, value: "web" },
        { label: surfaces.app, value: "app" },
      ]}
    />
  );
};
