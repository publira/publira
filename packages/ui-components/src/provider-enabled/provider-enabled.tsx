"use client";

import { createContext, use, useMemo, useState } from "react";
import type { JSX, ReactNode } from "react";

import { Checkbox } from "../checkbox/checkbox";
import { FieldLabel } from "../field/field";
import { Input } from "../input/input";
import type { InputProps } from "../input/input";

interface ProviderEnabledContextValue {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

const ProviderEnabledContext =
  createContext<ProviderEnabledContextValue | null>(null);

export const useProviderEnabledState = (): ProviderEnabledContextValue => {
  const context = use(ProviderEnabledContext);

  if (!context) {
    throw new Error(
      "ProviderEnabled slots must be rendered inside ProviderEnabled."
    );
  }

  return context;
};

/**
 * Whether the provider is turned on, which decides whether an unstored
 * required credential has to be entered. Seeded once per mount; the form keys
 * it by the saved settings.
 */
export const ProviderEnabled = ({
  children,
  initialEnabled,
}: {
  children: ReactNode;
  initialEnabled: boolean;
}): JSX.Element => {
  const [enabled, setEnabled] = useState(initialEnabled);
  const context = useMemo(() => ({ enabled, setEnabled }), [enabled]);

  return (
    <ProviderEnabledContext value={context}>{children}</ProviderEnabledContext>
  );
};

/** The checkbox the form posts as `name`, with `children` beside it. */
export const ProviderEnabledCheckbox = ({
  children,
  name = "enabled",
}: {
  children: ReactNode;
  /** Set where one form turns several providers on. */
  name?: string;
}): JSX.Element => {
  const { enabled, setEnabled } = useProviderEnabledState();

  return (
    <label className="inline-flex items-center gap-2 text-sm text-foreground">
      <Checkbox checked={enabled} name={name} onCheckedChange={setEnabled} />
      {children}
    </label>
  );
};

/** A setting's label, marked required while the provider is on. */
export const ProviderEnabledRequiredLabel = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <FieldLabel required={useProviderEnabledState().enabled}>
    {children}
  </FieldLabel>
);

/** A setting the provider needs once it is on, required from then. */
export const ProviderEnabledRequiredInput = (
  props: Omit<InputProps, "required">
): JSX.Element => (
  <Input {...props} required={useProviderEnabledState().enabled} />
);
