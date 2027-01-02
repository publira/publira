import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { MAX_INT32 } from "#lib/int32";
import {
  maxPriceInputValue,
  priceInputStep,
  toPriceInputValue,
} from "#lib/price";
import type { SurfaceAvailabilityValue } from "#lib/surface-availability";

import { AFTER_CREATE_ANOTHER } from "../episode-types";
import { EpisodeAvailabilityField } from "./episode-availability-field";
import * as EpisodePrice from "./episode-price-fields";
import { EpisodePurchaseAvailabilityField } from "./episode-purchase-availability-field";
import { EpisodeRentalFields } from "./episode-rental-fields";
import { PublishAtInput } from "./publish-at-input";

interface EpisodeFormProps {
  /** ISO 4217 code of the currency the price is entered in, the tenant's. */
  currency: string;
  /** Whether saving a time puts the episode in review rather than scheduling it. */
  reviewRequired?: boolean;
  seriesId: string;
  seriesPublicId: string;
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  /**
   * What the series is shown on, for the option that follows it. Absent when
   * that read failed.
   */
  seriesAvailability?: SurfaceAvailabilityValue;
  /**
   * Where the series sells, resolved through the tenant's default, for the
   * option that follows it. Absent when that could not be read.
   */
  seriesPurchaseAvailability?: SurfaceAvailabilityValue;
  /**
   * The series' reading period, which the episode's field starts at. The
   * episode stores the value it is created with, so changing the series later
   * leaves it alone.
   */
  seriesReadingPeriodHours: number;
  /** The series' rental period, which the episode's field starts at. */
  seriesRentalPeriodHours: number;
  tenantId: string;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

/** Awaits the catalog for the title's placeholder, which is an attribute rather than a node. */
export const EpisodeForm = async ({
  currency,
  reviewRequired = false,
  seriesId,
  seriesPublicId,
  action,
  seriesAvailability,
  seriesPurchaseAvailability,
  seriesReadingPeriodHours,
  seriesRentalPeriodHours,
  tenantId,
  timeZone,
}: EpisodeFormProps) => {
  const t = await getMessages();

  return (
    <ActionForm.Root action={action} className="grid gap-4">
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="series_id" type="hidden" value={seriesId} />
      <input name="series_public_id" type="hidden" value={seriesPublicId} />

      <ActionForm.Fieldset className="grid gap-4">
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.series.episodes.form.title" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              name="title"
              placeholder={t("admin.series.episodes.form.title_placeholder")}
              required
              type="text"
            />
            <ActionForm.FieldError name="title" />
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.series.episodes.form.title_description" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>

        <EpisodePrice.Root initialPrice={0}>
          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                <Message message="admin.series.episodes.form.price" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <EpisodePrice.Input
                defaultValue={toPriceInputValue(0, currency)}
                max={maxPriceInputValue(currency)}
                min={0}
                name="price"
                required
                step={priceInputStep(currency)}
                type="number"
              />
              <ActionForm.FieldError name="price" />
              <input name="price_currency" type="hidden" value={currency} />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message
                    message="admin.series.episodes.form.price_description"
                    values={{ currency }}
                  />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.series.episodes.form.reading_period" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={seriesReadingPeriodHours}
                max={MAX_INT32}
                min={0}
                name="reading_period_hours"
                required
                type="number"
              />
              <ActionForm.FieldError name="reading_period_hours" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.series.episodes.form.reading_period_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>

          <EpisodeRentalFields
            currency={currency}
            initialRentalPeriodHours={seriesRentalPeriodHours}
            initialRentalPrice={0}
          />

          {/* A new episode has no pages yet: every page of a preview is to come. */}
          <EpisodePrice.PreviewPagesField
            initialPreviewPageCount={0}
            pageCount={0}
          />
        </EpisodePrice.Root>

        <PublishAtInput timeZone={timeZone}>
          {timeZone ? (
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <Message
                message="admin.series.episodes.form.publish_at_description"
                values={{ time_zone: timeZone }}
              />
            </Suspense>
          ) : null}
          {reviewRequired ? (
            <span className="mt-1 block">
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.series.episodes.review.schedule_note" />
              </Suspense>
            </span>
          ) : null}
        </PublishAtInput>

        <EpisodeAvailabilityField
          initialValue=""
          seriesAvailability={seriesAvailability}
        />

        <EpisodePurchaseAvailabilityField
          initialValue=""
          seriesPurchaseAvailability={seriesPurchaseAvailability}
        />
      </ActionForm.Fieldset>

      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              <Message message="admin.series.episodes.form.create" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.series.episodes.form.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <ActionForm.Submit
            name="after_create"
            value={AFTER_CREATE_ANOTHER}
            variant="outline"
          >
            <Message message="admin.series.episodes.form.create_and_add_another" />
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  );
};
