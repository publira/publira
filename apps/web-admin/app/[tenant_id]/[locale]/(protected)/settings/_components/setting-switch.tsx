"use client";

import { Checkbox } from "@publira/ui-components/checkbox";
import type { CheckboxProps } from "@publira/ui-components/checkbox";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

/** What saving does to the setting. */
type SettingChange = "none" | "turnOff" | "turnOn";

interface SettingSwitchContextValue {
  change: SettingChange;
  on: boolean;
  setOn: (on: boolean) => void;
}

const SettingSwitchContext = createContext<SettingSwitchContextValue | null>(
  null
);

const useSettingSwitch = () => {
  const context = use(SettingSwitchContext);

  if (!context) {
    throw new Error("Rendered outside a SettingSwitch.");
  }

  return context;
};

const settingChange = (saved: boolean, on: boolean): SettingChange => {
  if (saved === on) {
    return "none";
  }

  return on ? "turnOn" : "turnOff";
};

/**
 * Holds whether the box of a setting that is on or off is ticked, so that its
 * card can ask before a save that changes it and not before one that does not.
 * The caller mounts this afresh when the stored choice changes, which drops the
 * operator's own.
 */
const SettingSwitch = ({
  children,
  saved,
}: {
  children: ReactNode;
  saved: boolean;
}) => {
  const [choice, setChoice] = useState<boolean>();
  const on = choice ?? saved;

  const context = useMemo(
    () => ({
      on,
      change: settingChange(saved, on),
      setOn: setChoice,
    }),
    [on, saved]
  );

  return (
    <SettingSwitchContext value={context}>{children}</SettingSwitchContext>
  );
};

/** The card's checkbox, reporting each change to the switch above it. */
const SettingSwitchCheckbox = (
  props: Omit<CheckboxProps, "checked" | "defaultChecked" | "onCheckedChange">
) => {
  const { on, setOn } = useSettingSwitch();

  return <Checkbox {...props} checked={on} onCheckedChange={setOn} />;
};

/** Renders its children only while saving would make `change`. */
const SettingSwitchWhenChanging = ({
  change,
  children,
}: {
  change: SettingChange;
  children: ReactNode;
}) => (useSettingSwitch().change === change ? children : null);

export {
  SettingSwitch as Root,
  SettingSwitchCheckbox as Checkbox,
  SettingSwitchWhenChanging as WhenChanging,
};
