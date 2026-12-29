"use client";

import { Combobox as BaseCombobox } from "@base-ui/react/combobox";
import { CloseIcon } from "@publira/icons/close-icon";
import { cn } from "@publira/utils";
import { useCallback, useContext, useMemo } from "react";
import type { JSX, ReactNode } from "react";

import { ComboboxIdContext } from "../combobox/combobox";

export interface MultiComboboxItem {
  label: string;
  value: string;
}

export interface MultiComboboxProps {
  children: ReactNode;
  disabled?: boolean;
  id?: string;
  /**
   * The options offered. A selected value missing from them stays selected,
   * as a chip labelled by the value itself, so a caller that wants it named
   * keeps its item here.
   */
  items: readonly MultiComboboxItem[];
  /**
   * Called with the text the user types, for a caller that fetches `items`
   * matching it, and with an empty string when selecting an item clears that
   * text. The caller's items are then shown as they are rather than narrowed
   * to the typed text again, because what the caller's search matches need not
   * be in a label.
   */
  onSearch?: (query: string) => void;
  onValueChange: (nextValue: string[]) => void;
  value: readonly string[];
}

/**
 * A searchable multi-select whose selection is shown as removable chips,
 * implemented on top of
 * [Base UI Combobox](https://base-ui.com/react/components/combobox).
 *
 * The chips are a render function because each one is built from a selected
 * item.
 *
 * ```tsx
 * <MultiCombobox.Root items={items} onValueChange={setCreators} value={creators}>
 *   <MultiCombobox.InputGroup>
 *     <MultiCombobox.Chips>
 *       {(selected) => (
 *         <>
 *           {selected.map((item) => (
 *             <MultiCombobox.Chip item={item} key={item.value}>
 *               {item.label}
 *               <MultiCombobox.ChipRemove aria-label="Remove" />
 *             </MultiCombobox.Chip>
 *           ))}
 *           <MultiCombobox.Input
 *             placeholder={selected.length > 0 ? "" : "Search authors"}
 *           />
 *         </>
 *       )}
 *     </MultiCombobox.Chips>
 *   </MultiCombobox.InputGroup>
 *   <MultiCombobox.Popup>
 *     <MultiCombobox.Empty>No matching items.</MultiCombobox.Empty>
 *     <MultiCombobox.Items />
 *   </MultiCombobox.Popup>
 * </MultiCombobox.Root>
 * ```
 */
export const MultiCombobox = ({
  children,
  disabled,
  id,
  items,
  onSearch,
  onValueChange,
  value,
}: MultiComboboxProps): JSX.Element => {
  const itemToStringLabel = useCallback(
    (item: MultiComboboxItem) => item.label,
    []
  );

  const itemMap = useMemo(
    () => new Map(items.map((item) => [item.value, item])),
    [items]
  );

  // A value missing from `items` — one a search did not return, or one whose
  // list could not be read in full — is kept as a chip named by the value
  // itself. Base UI reports only the items it holds, so dropping it here
  // would remove it from the selection on the next change the user makes.
  const selectedItems = useMemo(
    () =>
      value.map(
        (valueItem) =>
          itemMap.get(valueItem) ?? { label: valueItem, value: valueItem }
      ),
    [itemMap, value]
  );

  const handleValueChange = useCallback(
    (nextValue: MultiComboboxItem[] | MultiComboboxItem | null) => {
      let nextItems: MultiComboboxItem[] = [];

      if (Array.isArray(nextValue)) {
        nextItems = nextValue;
      } else if (nextValue) {
        nextItems = [nextValue];
      }

      onValueChange(nextItems.map((item) => item.value));
    },
    [onValueChange]
  );

  const handleInputValueChange = useCallback(
    (
      inputValue: string,
      eventDetails: BaseCombobox.Root.ChangeEventDetails
    ) => {
      if (
        eventDetails.reason === "input-change" ||
        eventDetails.reason === "input-clear"
      ) {
        onSearch?.(inputValue);
      }
    },
    [onSearch]
  );

  return (
    <BaseCombobox.Root
      disabled={disabled}
      filter={onSearch ? null : undefined}
      id={id}
      items={items}
      itemToStringLabel={itemToStringLabel}
      multiple
      onInputValueChange={onSearch ? handleInputValueChange : undefined}
      onValueChange={handleValueChange}
      value={selectedItems}
    >
      <ComboboxIdContext value={id}>{children}</ComboboxIdContext>
    </BaseCombobox.Root>
  );
};

/** The bordered box that holds the chips and the search input. */
export const MultiComboboxInputGroup = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element => (
  <BaseCombobox.InputGroup
    className={cn(
      "relative flex min-h-10 w-full flex-wrap items-center gap-1 rounded-control border border-input bg-card px-1.5 py-1 focus-within:ring-2 focus-within:ring-ring focus-within:outline-none",
      className
    )}
  >
    {children}
  </BaseCombobox.InputGroup>
);

/**
 * The selected items, as a render function: each call gets the current
 * selection so the caller can build one chip per item and word the input's
 * placeholder for an empty selection.
 */
export const MultiComboboxChips = ({
  children,
}: {
  children: (selected: MultiComboboxItem[]) => ReactNode;
}): JSX.Element => (
  <BaseCombobox.Chips className="flex w-full flex-wrap items-center gap-1">
    <BaseCombobox.Value>{children}</BaseCombobox.Value>
  </BaseCombobox.Chips>
);

export const MultiComboboxChip = ({
  children,
  item,
}: {
  children: ReactNode;
  item: MultiComboboxItem;
}): JSX.Element => (
  <BaseCombobox.Chip
    aria-label={item.label}
    className="inline-flex items-center gap-1 rounded-control bg-muted px-2 py-1 text-xs"
  >
    {children}
  </BaseCombobox.Chip>
);

export const MultiComboboxChipRemove = ({
  "aria-label": ariaLabel,
}: {
  "aria-label": string;
}): JSX.Element => (
  <BaseCombobox.ChipRemove
    aria-label={ariaLabel}
    className="rounded-control p-0.5 transition-colors duration-state ease-state hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
  >
    <CloseIcon className="h-3 w-3" />
  </BaseCombobox.ChipRemove>
);

export const MultiComboboxInput = ({
  "aria-label": ariaLabel,
  placeholder,
}: {
  /** Names the control where no `FieldLabel` points at it. */
  "aria-label"?: string;
  placeholder?: string;
}): JSX.Element => {
  const id = useContext(ComboboxIdContext);

  return (
    <BaseCombobox.Input
      aria-label={ariaLabel}
      className="h-8 min-w-24 flex-1 border-0 bg-transparent px-2 text-sm outline-none"
      id={id}
      placeholder={placeholder}
    />
  );
};
