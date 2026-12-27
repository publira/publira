import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Field from "@publira/ui-components/field";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MAX_INT32 } from "#lib/int32";
import { MAX_WAIT_FREE_HOURS } from "#lib/series-wait-free-shared";
import type { SeriesWaitFreeSettings } from "#lib/series-wait-free-shared";

import * as SeriesFreeRule from "./series-free-rule";

interface SeriesWaitFreeFormProps extends Omit<
  SeriesFreeRule.FormProps,
  "children"
> {
  /**
   * The rule as stored, or the API's defaults for a series nobody configured.
   * Seeded once per mount: the section keys this form by it, so a saved change
   * remounts it.
   */
  initialSettings: SeriesWaitFreeSettings;
}

/**
 * The series' wait-for-free rule, saved on its own: the API stores it apart
 * from the series, so the series form's save neither carries nor waits on it.
 * Turning the rule off keeps the numbers for the next time it is turned on.
 */
export const SeriesWaitFreeForm = ({
  initialSettings,
  ...formProps
}: SeriesWaitFreeFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.series.wait_free.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.series.wait_free.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SeriesFreeRule.Form {...formProps}>
      <SeriesFreeRule.Fields>
        <SeriesFreeRule.EnabledField defaultChecked={initialSettings.enabled}>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.series.wait_free.enabled" />
            </Suspense>
          </Field.Label>
          <Field.Description className="col-start-2">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.series.wait_free.enabled_description" />
            </Suspense>
          </Field.Description>
        </SeriesFreeRule.EnabledField>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.series.wait_free.recharge_hours" />
            </Suspense>
          </Field.Label>
          <SeriesFreeRule.NumberControl
            defaultValue={initialSettings.rechargeHours}
            fieldErrorName="rechargeHours"
            max={MAX_WAIT_FREE_HOURS}
            min={1}
            name="recharge_hours"
          >
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
                <Message
                  message="admin.series.wait_free.recharge_hours_description"
                  values={{ max: MAX_WAIT_FREE_HOURS }}
                />
              </Suspense>
            </Field.Description>
          </SeriesFreeRule.NumberControl>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.series.wait_free.access_hours" />
            </Suspense>
          </Field.Label>
          <SeriesFreeRule.NumberControl
            defaultValue={initialSettings.accessHours}
            fieldErrorName="accessHours"
            max={MAX_WAIT_FREE_HOURS}
            min={1}
            name="access_hours"
          >
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
                <Message
                  message="admin.series.wait_free.access_hours_description"
                  values={{ max: MAX_WAIT_FREE_HOURS }}
                />
              </Suspense>
            </Field.Description>
          </SeriesFreeRule.NumberControl>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.series.wait_free.excluded_latest_count" />
            </Suspense>
          </Field.Label>
          <SeriesFreeRule.NumberControl
            defaultValue={initialSettings.excludedLatestCount}
            fieldErrorName="excludedLatestCount"
            max={MAX_INT32}
            min={0}
            name="excluded_latest_count"
          >
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
                <Message message="admin.series.wait_free.excluded_latest_count_description" />
              </Suspense>
            </Field.Description>
          </SeriesFreeRule.NumberControl>
        </Field.Root>
      </SeriesFreeRule.Fields>

      <SeriesFreeRule.Submit>
        <Message message="admin.series.wait_free.submit" />
      </SeriesFreeRule.Submit>
    </SeriesFreeRule.Form>
  </ConsoleSection.Root>
);
