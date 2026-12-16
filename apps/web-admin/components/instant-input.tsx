"use client";

import { Input } from "@publira/ui-components/input";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "@publira/utils";
import { useState } from "react";

interface InstantInputProps {
  /** The stored instant, empty while there is none. */
  initialValue?: string;
  /** The field the Action reads the instant from; the wall clock is `<name>_local`. */
  name: string;
  /** Called with the wall clock as typed, empty once it is cleared. */
  onValueChange?: (localValue: string) => void;
  /** Whether the wall clock has to be filled in before the form submits. */
  required?: boolean;
  step?: number;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

const ClosedInstantInput = ({
  initialValue,
  name,
  step,
}: Pick<InstantInputProps, "name" | "step"> & { initialValue: string }) => (
  <>
    <input name={name} type="hidden" value={initialValue} />
    <Input
      disabled
      name={`${name}_local`}
      step={step}
      type="datetime-local"
      value=""
    />
  </>
);

const OpenInstantInput = ({
  initialValue,
  name,
  onValueChange,
  required,
  step,
  timeZone,
}: Omit<InstantInputProps, "initialValue" | "timeZone"> & {
  initialValue: string;
  timeZone: string;
}) => {
  const initialLocalValue = toDateTimeLocalValue(initialValue, timeZone);
  const [localValue, setLocalValue] = useState(initialLocalValue);

  return (
    <>
      <input
        name={name}
        type="hidden"
        value={
          localValue === initialLocalValue
            ? initialValue
            : fromDateTimeLocalValue(localValue, timeZone)
        }
      />
      <Input
        name={`${name}_local`}
        onChange={(event) => {
          setLocalValue(event.currentTarget.value);
          onValueChange?.(event.currentTarget.value);
        }}
        required={required}
        step={step}
        type="datetime-local"
        value={localValue}
      />
    </>
  );
};

/**
 * A wall clock in the zone the form was rendered in, and the instant it names
 * in the `name` field the Action reads. The instant is resolved here rather
 * than by the Action, so it cannot reinterpret the same wall clock after the
 * tenant zone changes in another tab.
 *
 * A wall clock left as it opened posts the stored instant itself rather than
 * the one the wall clock names: `datetime-local` holds minutes, so resolving
 * an untouched field again would drop the seconds of an instant the API wrote
 * and move a value the operator never edited.
 *
 * Without the tenant's zone the wall clock stays empty and closed, and the
 * stored instant is posted as it was: a wall clock read in a stand-in zone
 * would save a different instant than the one the operator typed. The open
 * and the closed field are two components, so a zone that arrives in a later
 * render mounts the open one afresh, starting from the stored instant rather
 * than from the empty wall clock the closed one showed.
 *
 * The open field is keyed by the stored instant and the zone for the same
 * reason: a render that brings either one anew, such as a refresh after
 * another tab changed the tenant zone, starts the wall clock over from it. A
 * wall clock kept from the earlier render would no longer match the one the
 * new props name, and would be posted as if typed in the new zone, moving a
 * time nobody touched.
 */
export const InstantInput = ({
  initialValue = "",
  timeZone,
  ...props
}: InstantInputProps) =>
  timeZone ? (
    <OpenInstantInput
      {...props}
      initialValue={initialValue}
      key={`${timeZone}:${initialValue}`}
      timeZone={timeZone}
    />
  ) : (
    <ClosedInstantInput
      initialValue={initialValue}
      name={props.name}
      step={props.step}
    />
  );
