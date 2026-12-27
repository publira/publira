import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as SectionError from "@publira/ui-components/section-error";
import { Skeleton, SkeletonButton } from "@publira/ui-components/skeleton";
import { Switch } from "@publira/ui-components/switch";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";

/** The series a rule is read for and saved on. */
interface SeriesFreeRuleTarget {
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
}

/**
 * One of the series' free-reading rules, read on its own: a failure takes this
 * rule off the screen and leaves the rest of the series.
 */
const SeriesFreeRuleSection = ({
  children,
  title,
}: {
  children: ReactNode;
  /** Names the rule that is missing when its read throws. */
  title: ReactNode;
}) => (
  <SectionErrorBoundary title={title}>
    <Suspense fallback={<Skeleton className="h-64" />}>{children}</Suspense>
  </SectionErrorBoundary>
);

/**
 * Stands in for the form of a rule whose read failed. There is no rule to open
 * the form on, and a save from defaults would write them over the one the
 * series holds.
 */
const SeriesFreeRuleLoadError = ({
  children,
  message,
}: {
  children: ReactNode;
  message: string;
}) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>{children}</SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
  </SectionError.Root>
);

interface SeriesFreeRuleFormProps extends SeriesFreeRuleTarget {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  children: ReactNode;
}

const SeriesFreeRuleForm = ({
  action,
  children,
  seriesId,
  seriesPublicId,
  tenantId,
}: SeriesFreeRuleFormProps) => (
  <ActionForm.Root action={action} className="grid gap-4">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="series_id" type="hidden" value={seriesId} />
    <input name="series_public_id" type="hidden" value={seriesPublicId} />
    {children}
  </ActionForm.Root>
);

const SeriesFreeRuleFields = ({ children }: { children: ReactNode }) => (
  <ActionForm.Fieldset className="grid gap-4">{children}</ActionForm.Fieldset>
);

/** The switch that turns the rule on, beside its label and description. */
const SeriesFreeRuleEnabledField = ({
  children,
  defaultChecked,
}: {
  children: ReactNode;
  defaultChecked: boolean;
}) => (
  <Field.Root className="grid-cols-[auto_1fr] items-start gap-x-3">
    <Switch
      className="row-span-2 mt-0.5"
      defaultChecked={defaultChecked}
      name="enabled"
    />
    {children}
  </Field.Root>
);

/** A whole number of the rule and its refusal, above its description. */
const SeriesFreeRuleNumberControl = ({
  children,
  defaultValue,
  fieldErrorName,
  max,
  min,
  name,
}: {
  children: ReactNode;
  defaultValue: number;
  /** The key the Action reports a refused value of this field under. */
  fieldErrorName: string;
  max: number;
  min: number;
  name: string;
}) => (
  <Field.Content>
    <Input
      className="sm:max-w-40"
      defaultValue={defaultValue}
      max={max}
      min={min}
      name={name}
      required
      step={1}
      type="number"
    />
    <ActionForm.FieldError name={fieldErrorName} />
    {children}
  </Field.Content>
);

const SeriesFreeRuleSubmit = ({ children }: { children: ReactNode }) => (
  <div className="mt-2 flex justify-end gap-2">
    <Suspense fallback={<SkeletonButton className="w-40" />}>
      <ActionForm.Submit>
        <ActionForm.Idle>{children}</ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.series.form.submitting" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </Suspense>
  </div>
);

export {
  SeriesFreeRuleEnabledField as EnabledField,
  SeriesFreeRuleFields as Fields,
  SeriesFreeRuleForm as Form,
  SeriesFreeRuleLoadError as LoadError,
  SeriesFreeRuleNumberControl as NumberControl,
  SeriesFreeRuleSection as Section,
  SeriesFreeRuleSubmit as Submit,
};

export type {
  SeriesFreeRuleFormProps as FormProps,
  SeriesFreeRuleTarget as Target,
};
