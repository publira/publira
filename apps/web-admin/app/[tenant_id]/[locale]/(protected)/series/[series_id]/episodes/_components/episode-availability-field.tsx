"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { useCallback, useState } from "react";

import { ClientMessage } from "#components/client-message";
import {
  episodeShownOn,
  isEpisodeAvailabilityOverride,
} from "#lib/surface-availability";
import type {
  EpisodeAvailabilityOverride,
  SurfaceAvailabilityValue,
} from "#lib/surface-availability";

import { EpisodeSurfaceSelect } from "./episode-surface-select";

/** The empty value is the episode following its series. */
export const EpisodeAvailabilityField = ({
  initialValue,
  seriesAvailability,
}: {
  initialValue: EpisodeAvailabilityOverride;
  /**
   * What the series is shown on, for the option that follows it. Absent when
   * that read failed, and the option then says only that it follows the
   * series.
   */
  seriesAvailability?: SurfaceAvailabilityValue;
}) => {
  const [value, setValue] = useState(() => initialValue);

  const handleValueChange = useCallback((next: string) => {
    if (isEpisodeAvailabilityOverride(next)) {
      setValue(next);
    }
  }, []);

  const shownNowhere =
    seriesAvailability !== undefined &&
    episodeShownOn(seriesAvailability, value) === "none";

  return (
    <Field.Root>
      <Field.Label>
        <ClientMessage message="admin.series.episodes.availability.label" />
      </Field.Label>
      <Field.Content>
        <EpisodeSurfaceSelect
          onValueChange={handleValueChange}
          seriesValue={seriesAvailability}
          value={value}
        />
        <ActionForm.FieldError name="availability" />
        <input name="availability" type="hidden" value={value} />
        <Field.Description>
          <ClientMessage message="admin.series.episodes.availability.field_description" />
        </Field.Description>
        {shownNowhere ? (
          <FormMessage variant="warning">
            <ClientMessage message="admin.series.episodes.availability.shown_nowhere" />
          </FormMessage>
        ) : null}
      </Field.Content>
    </Field.Root>
  );
};
