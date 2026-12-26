"use client";

import { CheckIcon } from "@publira/icons/check-icon";
import { CopyIcon } from "@publira/icons/copy-icon";
import { cn } from "@publira/utils";
import type { ComponentPropsWithoutRef, JSX, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";

import { buttonVariants } from "../button/button";

/** Long enough to be noticed, short enough not to outlast the glance. */
const COPIED_FEEDBACK_MS = 1500;

/**
 * A public id, a ticket code, or any other value an operator reads off a
 * detail screen and pastes somewhere else.
 *
 * ```tsx
 * <Identifier.Root>
 *   <Identifier.Value>{user.publicId}</Identifier.Value>
 *   <Identifier.Copy aria-label="Copy the public ID" value={user.publicId} />
 * </Identifier.Root>
 * ```
 */
export const Identifier = ({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">): JSX.Element => (
  <div {...props} className={cn("flex items-center gap-1.5", className)} />
);

export const IdentifierValue = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <span className="min-w-0 text-sm wrap-break-word text-foreground tabular-nums">
    {children}
  </span>
);

export interface IdentifierCopyProps {
  /** Names what is being copied, since the control is an icon on its own. */
  "aria-label": string;
  /** The exact text the clipboard receives. */
  value: string;
}

/**
 * Copies the identifier beside it.
 *
 * The confirmation is the icon turning into a check for a moment rather than a
 * message: nothing else on the screen changed, and a person who clicks a copy
 * control is already looking at it.
 *
 * A browser that refuses the clipboard — an insecure origin, a denied
 * permission — leaves the icon as it was, which is the honest answer: the
 * value is still selectable in the text next to it.
 */
export const IdentifierCopy = ({
  "aria-label": ariaLabel,
  value,
}: IdentifierCopyProps): JSX.Element => {
  // One symbol per copy, so that a second copy is a change of its own and
  // restarts the timer instead of leaving the first one's running.
  const [copied, setCopied] = useState<symbol | null>(null);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timer = setTimeout(() => {
      setCopied((current) => (current === copied ? null : current));
    }, COPIED_FEEDBACK_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const handleClick = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setCopied(null);

      return;
    }

    setCopied(Symbol("copied"));
  }, [value]);

  return (
    <button
      aria-label={ariaLabel}
      className={cn(
        buttonVariants({ size: "icon", variant: "ghost" }),
        "size-7"
      )}
      onClick={handleClick}
      type="button"
    >
      {copied ? (
        <CheckIcon aria-hidden className="size-4" />
      ) : (
        <CopyIcon aria-hidden className="size-4" />
      )}
    </button>
  );
};
