import { cn } from "@publira/utils";
import type { ComponentPropsWithoutRef, JSX } from "react";

import { BUTTON_BOX } from "../button/button-box";
import type { ButtonSize } from "../button/button-box";

type DivProps = ComponentPropsWithoutRef<"div">;

export const Skeleton = ({ className, ...props }: DivProps): JSX.Element => (
  <div
    {...props}
    aria-hidden
    className={cn(
      "rounded-control bg-muted motion-safe:animate-pulse",
      className
    )}
  />
);

export type SkeletonLineProps = ComponentPropsWithoutRef<"span">;

/**
 * The skeleton for a placeholder that sits in an inline flow — inside a
 * heading, or among a row of buttons.
 *
 * {@link Skeleton} is a `<div>`, so dropping it into such a place breaks the
 * line it lands in. This one is a `<span>` and does not.
 */
export const SkeletonLine = ({
  className,
  ...props
}: SkeletonLineProps): JSX.Element => (
  <span
    {...props}
    aria-hidden
    className={cn(
      "inline-block rounded-control bg-muted align-middle motion-safe:animate-pulse",
      className
    )}
  />
);

export type SkeletonButtonProps = ComponentPropsWithoutRef<"span"> & {
  size?: ButtonSize | null;
};

/**
 * The skeleton for a whole button or a link drawn as one, while its label
 * loads.
 *
 * A button whose label has not arrived can still be pressed, by someone who
 * cannot tell what it does, so the `<Suspense>` boundary goes around the
 * button and this stands in for all of it. It takes the button's height at
 * every pointer type and its corner radius; its width is the caller's, such
 * as `w-full` for a full-width button.
 */
export const SkeletonButton = ({
  className,
  size,
  ...props
}: SkeletonButtonProps): JSX.Element => (
  <span
    {...props}
    aria-hidden
    className={cn(
      "inline-block shrink-0 rounded-control bg-muted align-middle motion-safe:animate-pulse",
      BUTTON_BOX[size ?? "md"],
      className
    )}
  />
);

export type SkeletonTextProps = DivProps & {
  lines?: number;
};

export const SkeletonText = ({
  className,
  lines = 3,
  ...props
}: SkeletonTextProps): JSX.Element => (
  <div {...props} className={cn("grid gap-2", className)}>
    {Array.from({ length: lines }, (_, index) => (
      <Skeleton
        key={index}
        className={cn("h-4", index === lines - 1 ? "w-2/3" : "w-full")}
      />
    ))}
  </div>
);

export type SkeletonCardProps = ComponentPropsWithoutRef<"div">;

export const SkeletonCard = ({
  className,
  ...props
}: SkeletonCardProps): JSX.Element => (
  <div {...props} className={cn("border border-border bg-card p-5", className)}>
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
      </div>

      <SkeletonText lines={3} />

      <div className="grid gap-2 sm:grid-cols-2">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  </div>
);
