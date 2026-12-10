"use client";

import * as Combobox from "@publira/ui-components/combobox";
import { listSupportedTimeZones } from "@publira/utils";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useClientMessages } from "#components/client-message";

/**
 * The zone the form saves, chosen by searching the runtime's list. `children`
 * is the popup, written where the form is composed.
 */
export const TenantTimezoneCombobox = ({
  children,
  disabled,
  initialTimezone,
}: {
  children: ReactNode;
  disabled: boolean;
  /** The saved zone, absent when the read failed: the field then starts empty. */
  initialTimezone?: string;
}) => {
  const t = useClientMessages();
  const [timezone, setTimezone] = useState(initialTimezone ?? "");

  const items = useMemo<Combobox.Item[]>(() => {
    const zones = listSupportedTimeZones();

    // A stored alias (`Asia/Calcutta`) is valid but is not always enumerated by
    // the runtime's ICU build, so keep it selectable instead of dropping it.
    const values =
      !initialTimezone || zones.includes(initialTimezone)
        ? zones
        : [initialTimezone, ...zones];

    return values.map((zone) => ({ label: zone, value: zone }));
  }, [initialTimezone]);

  return (
    <>
      <input name="timezone" type="hidden" value={timezone} />
      <Combobox.Root
        disabled={disabled}
        items={items}
        onValueChange={setTimezone}
        value={timezone}
      >
        <Combobox.Input
          placeholder={t("admin.settings.timezone.placeholder")}
        />
        {children}
      </Combobox.Root>
    </>
  );
};
