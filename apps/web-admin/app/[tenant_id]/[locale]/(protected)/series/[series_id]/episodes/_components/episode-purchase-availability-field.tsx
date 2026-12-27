"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { useCallback, useState } from "react";

import { ClientMessage } from "#components/client-message";
import { isPurchaseAvailabilityOverride } from "#lib/purchase-availability";
import type { PurchaseAvailabilityOverride } from "#lib/purchase-availability";
import type { SurfaceAvailabilityValue } from "#lib/surface-availability";

import { EpisodeSurfaceSelect } from "./episode-surface-select";

/** The empty value is the episode following its series. */
export const EpisodePurchaseAvailabilityField = ({
  initialValue,
  seriesPurchaseAvailability,
}: {
  initialValue: PurchaseAvailabilityOverride;
  /**
   * Where the series sells, resolved through the tenant's default, for the
   * option that follows it. Absent when either read failed, and the option
   * then says only that it follows the series.
   */
  seriesPurchaseAvailability?: SurfaceAvailabilityValue;
}) => {
  const [value, setValue] = useState(() => initialValue);

  const handleValueChange = useCallback((next: string) => {
    if (isPurchaseAvailabilityOverride(next)) {
      setValue(next);
    }
  }, []);

  return (
    <Field.Root>
      <Field.Label>
        <ClientMessage message="admin.series.episodes.purchase_availability.label" />
      </Field.Label>
      <Field.Content>
        <EpisodeSurfaceSelect
          onValueChange={handleValueChange}
          seriesValue={seriesPurchaseAvailability}
          value={value}
        />
        <ActionForm.FieldError name="purchase_availability" />
        <input name="purchase_availability" type="hidden" value={value} />
        <Field.Description>
          <ClientMessage message="admin.series.episodes.purchase_availability.field_description" />
        </Field.Description>
      </Field.Content>
    </Field.Root>
  );
};
