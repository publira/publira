"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

/**
 * `stored` as a key: equal values give equal keys, and a read that failed
 * gives one that no stored value gives.
 */
const storedKey = <Stored,>(stored: Stored | undefined): string =>
  stored === undefined ? "" : `=${JSON.stringify(stored)}`;

/**
 * The fields of a settings card, mounted afresh whenever what is stored
 * changes and after each save of the card's own form.
 *
 * A field takes its starting value once — `defaultValue`, `defaultChecked`, a
 * `useState` seeded from a prop — so a field left mounted keeps the value it
 * was first given. The screen renders again on every save, any card's, and a
 * card whose read failed then gets the stored values it could not show before,
 * which also opens its fields: kept mounted on the empty values of the failed
 * read, the fields would save those over the stored ones. A save of the card's
 * own remounts them even when the stored value did not change, because the
 * server may have stored what was typed differently, trimmed or deduplicated,
 * and the fields then show what it kept.
 */
export const StoredFields = <Stored,>({
  children,
  stored,
}: {
  children: ReactNode;
  /**
   * What the card read, `undefined` when the read failed or was not made.
   * Plain data that `JSON.stringify` writes out whole: no `bigint`, `Map`, or
   * `Set` anywhere inside it.
   */
  stored: Stored | undefined;
}) => {
  const [savedCount, setSavedCount] = useState(0);

  ActionForm.useSettled((settled) => {
    if (!settled?.ok) {
      return;
    }

    setSavedCount((count) => count + 1);
  });

  return (
    <Fragment key={`${savedCount}\n${storedKey(stored)}`}>{children}</Fragment>
  );
};
