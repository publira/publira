"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { Fieldset } from "@publira/ui-components/fieldset";
import { Input } from "@publira/ui-components/input";
import type { InputProps } from "@publira/ui-components/input";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { MIN_POLICY_VALUE } from "#lib/tenant-policy-shared";

interface PolicyLimitContextValue {
  setUseDefault: (useDefault: boolean) => void;
  useDefault: boolean;
}

const PolicyLimitContext = createContext<PolicyLimitContextValue | null>(null);

const usePolicyLimit = () => {
  const context = use(PolicyLimitContext);

  if (!context) {
    throw new Error("Rendered outside a PolicyLimit.");
  }

  return context;
};

/**
 * One limit a tenant either follows the platform on or answers for itself,
 * holding which of the two is ticked for the slots inside it.
 *
 * ```tsx
 * <PolicyLimit.Root initialUseDefault={override === undefined}>
 *   <PolicyLimit.Heading>Posting comments</PolicyLimit.Heading>
 *   <PolicyLimit.PlatformValue>Platform: 5 a minute</PolicyLimit.PlatformValue>
 *   <PolicyLimit.Values>
 *     <PolicyLimit.Value defaultValue={5} name="comment_post_per_minute">
 *       Per minute
 *     </PolicyLimit.Value>
 *   </PolicyLimit.Values>
 * </PolicyLimit.Root>
 * ```
 */
const PolicyLimit = ({
  children,
  initialUseDefault,
  onUseDefaultChange,
}: {
  children: ReactNode;
  initialUseDefault: boolean;
  onUseDefaultChange?: (useDefault: boolean) => void;
}) => {
  const [useDefault, setUseDefault] = useState(initialUseDefault);

  const context = useMemo(
    () => ({
      setUseDefault: (next: boolean) => {
        setUseDefault(next);
        onUseDefaultChange?.(next);
      },
      useDefault,
    }),
    [onUseDefaultChange, useDefault]
  );

  return (
    <PolicyLimitContext value={context}>
      <fieldset className="grid gap-3 rounded-control border border-border p-4">
        {children}
      </fieldset>
    </PolicyLimitContext>
  );
};

/** The limit's name, and the box that hands the limit back to the platform. */
const PolicyLimitHeading = ({ children }: { children: ReactNode }) => {
  const { setUseDefault, useDefault } = usePolicyLimit();

  return (
    <>
      <legend className="px-1 text-sm font-medium text-foreground">
        {children}
      </legend>
      <Field.Root className="flex items-center gap-2">
        <Checkbox checked={useDefault} onCheckedChange={setUseDefault} />
        <Field.Label>
          <ClientMessage message="admin.settings.policy.use_platform_default" />
        </Field.Label>
      </Field.Root>
    </>
  );
};

/** The platform value the limit falls back to, and is bounded by. */
const PolicyLimitPlatformValue = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);

/**
 * The controls holding the tenant's own values. Ticked, they are disabled — and
 * a disabled control submits nothing, which is how the save clears the tenant's
 * own value.
 */
const PolicyLimitValues = ({ children }: { children: ReactNode }) => {
  const { useDefault } = usePolicyLimit();

  return (
    <Fieldset className="grid gap-4 sm:grid-cols-2" disabled={useDefault}>
      {children}
    </Fieldset>
  );
};

interface PolicyLimitValueProps extends Pick<
  InputProps,
  "max" | "min" | "onValueChange"
> {
  children: ReactNode;
  defaultValue: number;
  name: string;
}

/** One number of the limit; `children` is its label. */
const PolicyLimitValue = ({
  children,
  min = MIN_POLICY_VALUE,
  name,
  ...props
}: PolicyLimitValueProps) => (
  <Field.Root>
    <Field.Label>{children}</Field.Label>
    <Field.Content>
      <Input
        {...props}
        inputMode="numeric"
        min={min}
        name={name}
        step={1}
        type="number"
      />
      <ActionForm.FieldError name={name} />
    </Field.Content>
  </Field.Root>
);

/** What the limit means, where the labels alone do not say it. */
const PolicyLimitDescription = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);

export {
  PolicyLimit as Root,
  PolicyLimitDescription as Description,
  PolicyLimitHeading as Heading,
  PolicyLimitPlatformValue as PlatformValue,
  PolicyLimitValue as Value,
  PolicyLimitValues as Values,
};

export type { PolicyLimitValueProps as ValueProps };
