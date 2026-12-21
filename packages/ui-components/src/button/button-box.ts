import { cn } from "@publira/utils";

export type ButtonSize = "icon" | "lg" | "md" | "sm";

/**
 * The box of each button size without its padding, shared by `Button` and
 * `SkeletonButton` so that the skeleton a button replaces has its height and
 * nothing below it moves when the button arrives.
 *
 * Every size grows to 44px where the pointer is coarse, the smallest target a
 * fingertip lands on reliably. Only the height moves: a label already makes a
 * button wider than that, and the width a mouse sees stays the width the
 * layout was drawn at.
 */
export const BUTTON_BOX: Readonly<Record<ButtonSize, string>> = {
  icon: cn("size-9 pointer-coarse:size-11"),
  lg: cn("h-10 pointer-coarse:h-11"),
  md: cn("h-9 pointer-coarse:h-11"),
  sm: cn("h-8 pointer-coarse:h-11"),
};
