"use client";

import { Checkbox } from "@publira/ui-components/checkbox";
import type { CheckboxProps } from "@publira/ui-components/checkbox";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

/** What saving does to the review requirement. */
type EpisodeReviewChange = "none" | "turnOff" | "turnOn";

interface EpisodeReviewSwitchContextValue {
  change: EpisodeReviewChange;
  required: boolean;
  setRequired: (required: boolean) => void;
}

const EpisodeReviewSwitchContext =
  createContext<EpisodeReviewSwitchContextValue | null>(null);

const useEpisodeReviewSwitch = () => {
  const context = use(EpisodeReviewSwitchContext);

  if (!context) {
    throw new Error("Rendered outside an EpisodeReviewSwitch.");
  }

  return context;
};

const reviewChange = (
  saved: boolean,
  required: boolean
): EpisodeReviewChange => {
  if (saved === required) {
    return "none";
  }

  return required ? "turnOn" : "turnOff";
};

/**
 * Holds whether the box is ticked, so that a save that moves every scheduled
 * episode into or out of review asks first, and one that changes nothing does
 * not. The caller mounts this afresh when the stored choice changes, which
 * drops the operator's own.
 */
const EpisodeReviewSwitch = ({
  children,
  saved,
}: {
  children: ReactNode;
  saved: boolean;
}) => {
  const [choice, setChoice] = useState<boolean>();
  const required = choice ?? saved;

  const context = useMemo(
    () => ({
      required,
      change: reviewChange(saved, required),
      setRequired: setChoice,
    }),
    [required, saved]
  );

  return (
    <EpisodeReviewSwitchContext value={context}>
      {children}
    </EpisodeReviewSwitchContext>
  );
};

/** The card's checkbox, reporting each change to the switch above it. */
const EpisodeReviewSwitchCheckbox = (
  props: Omit<CheckboxProps, "checked" | "defaultChecked" | "onCheckedChange">
) => {
  const { required, setRequired } = useEpisodeReviewSwitch();

  return (
    <Checkbox {...props} checked={required} onCheckedChange={setRequired} />
  );
};

/** Renders its children only while saving would make `change`. */
const EpisodeReviewSwitchWhenChanging = ({
  change,
  children,
}: {
  change: EpisodeReviewChange;
  children: ReactNode;
}) => (useEpisodeReviewSwitch().change === change ? children : null);

export {
  EpisodeReviewSwitch as Root,
  EpisodeReviewSwitchCheckbox as Checkbox,
  EpisodeReviewSwitchWhenChanging as WhenChanging,
};
