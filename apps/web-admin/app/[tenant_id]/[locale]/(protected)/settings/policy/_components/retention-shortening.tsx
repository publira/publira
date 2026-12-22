"use client";

import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { Input } from "@publira/ui-components/input";
import type { InputProps } from "@publira/ui-components/input";
import { createContext, use, useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type {
  TenantRetentionOverrides,
  TenantRetentionPeriods,
} from "#lib/tenant-retention-settings";

import * as PolicyOverride from "./policy-override-group";

type RetentionPeriodName = keyof TenantRetentionPeriods;

const RETENTION_PERIOD_NAMES = [
  "withdrawnCommentDays",
  "contentEventDays",
  "dailyRankingSnapshotDays",
  "weeklyRankingSnapshotDays",
] as const satisfies readonly RetentionPeriodName[];

/** What the operator has changed on one period; absent parts are as stored. */
interface RetentionPeriodEdit {
  days?: string;
  useDefault?: boolean;
}

interface RetentionShorteningContextValue {
  edit: (name: RetentionPeriodName, change: RetentionPeriodEdit) => void;
  overrides: TenantRetentionOverrides;
  platformDefaults: TenantRetentionPeriods;
  shortened: ReadonlySet<RetentionPeriodName>;
}

const RetentionShorteningContext =
  createContext<RetentionShorteningContextValue | null>(null);

const useRetentionShortening = () => {
  const context = use(RetentionShorteningContext);

  if (!context) {
    throw new Error("Rendered outside a RetentionShortening.");
  }

  return context;
};

const isShortened = (
  edit: RetentionPeriodEdit | undefined,
  override: number | undefined,
  platformDefault: number
): boolean => {
  const inEffect = override ?? platformDefault;
  const useDefault = edit?.useDefault ?? override === undefined;
  const days = edit?.days ?? String(inEffect);

  // An emptied entry is saved as no override, so it follows the default too.
  const submitted =
    useDefault || days.trim() === "" ? platformDefault : Number(days);

  return submitted < inEffect;
};

/**
 * Compares the periods the form holds with those in effect, so that a save
 * after which the next purge deletes more asks first, and any other does not.
 *
 * The caller mounts this afresh along with the fields it follows, which drops
 * the edits once they are saved.
 */
const RetentionShortening = ({
  children,
  overrides,
  platformDefaults,
}: {
  children: ReactNode;
  overrides: TenantRetentionOverrides;
  platformDefaults: TenantRetentionPeriods;
}) => {
  const [edits, setEdits] = useState<
    Partial<Record<RetentionPeriodName, RetentionPeriodEdit>>
  >({});

  const edit = useCallback(
    (name: RetentionPeriodName, change: RetentionPeriodEdit) => {
      setEdits((current) => ({
        ...current,
        [name]: { ...current[name], ...change },
      }));
    },
    []
  );

  const context = useMemo(
    () => ({
      edit,
      overrides,
      platformDefaults,
      shortened: new Set(
        RETENTION_PERIOD_NAMES.filter((name) =>
          isShortened(edits[name], overrides[name], platformDefaults[name])
        )
      ),
    }),
    [edit, edits, overrides, platformDefaults]
  );

  return (
    <RetentionShorteningContext value={context}>
      {children}
    </RetentionShorteningContext>
  );
};

/** The override group of one period, reporting whether it follows the default. */
const RetentionShorteningPeriod = ({
  children,
  period,
}: {
  children: ReactNode;
  period: RetentionPeriodName;
}) => {
  const { edit, overrides } = useRetentionShortening();

  return (
    <PolicyOverride.Root
      initialUseDefault={overrides[period] === undefined}
      onUseDefaultChange={(useDefault) => {
        edit(period, { useDefault });
      }}
    >
      {children}
    </PolicyOverride.Root>
  );
};

/** The days of one period, starting from those in effect. */
const RetentionShorteningDaysInput = ({
  period,
  ...props
}: Omit<InputProps, "defaultValue" | "onValueChange" | "type" | "value"> & {
  period: RetentionPeriodName;
}) => {
  const { edit, overrides, platformDefaults } = useRetentionShortening();

  return (
    <Input
      {...props}
      defaultValue={overrides[period] ?? platformDefaults[period]}
      onValueChange={(days) => {
        edit(period, { days });
      }}
      type="number"
    />
  );
};

/** Renders its children only while a save would shorten no period. */
const RetentionShorteningWhenNone = ({ children }: { children: ReactNode }) =>
  useRetentionShortening().shortened.size === 0 ? children : null;

/**
 * Renders its children only while a save would shorten `period`, or any period
 * when none is named.
 */
const RetentionShorteningWhenShortened = ({
  children,
  period,
}: {
  children: ReactNode;
  period?: RetentionPeriodName;
}) => {
  const { shortened } = useRetentionShortening();
  const matches = period ? shortened.has(period) : shortened.size > 0;

  return matches ? children : null;
};

/**
 * Opens the confirmation. An entry the browser refuses is reported here: once
 * the dialog is confirmed, its message would come too late to be a question
 * about a save that can happen.
 */
const RetentionShorteningConfirmTrigger = ({
  children,
  disabled,
}: {
  children: ReactNode;
  disabled?: boolean;
}) => (
  <ConfirmDialog.Trigger
    disabled={disabled}
    onClick={(event) => {
      if (event.currentTarget.closest("form")?.reportValidity() === false) {
        event.preventBaseUIHandler();
      }
    }}
    render={<Button type="button" />}
  >
    {children}
  </ConfirmDialog.Trigger>
);

export {
  RetentionShortening as Root,
  RetentionShorteningConfirmTrigger as ConfirmTrigger,
  RetentionShorteningDaysInput as DaysInput,
  RetentionShorteningPeriod as Period,
  RetentionShorteningWhenNone as WhenNone,
  RetentionShorteningWhenShortened as WhenShortened,
};
